# A narrow rim on an adaptively refined mesh needs less clearance than a
# broad edge grip. Keep room for the contact gap between the two layers.
const POINT_CEILING = 0.0016

function _point_patch(uv, at, target)
    span = sqrt(sum(abs2, at-target))
    span > 1e-12 || throw(ArgumentError("Choose two different material points."))
    extent = PointUV(maximum(first, uv), maximum(last, uv))
    for p in (at, target)
        all(0 .<= p .<= extent) || throw(ArgumentError("Point outside the paper."))
    end
    direction = (at-target)/span
    mid = (at+target)/2
    distance = [sum((p-mid) .* direction) for p in uv]
    # The fingertips couple to a compact patch, never to the whole flap.
    # Leave the bend itself free to move and respond to the pressure brush.
    candidates = findall(>(CONTACT_GAP), distance)
    isempty(candidates) && throw(ArgumentError("Move the target farther from the pickup."))
    sort!(candidates; by = i->sum(abs2, uv[i]-at))
    resize!(candidates, min(3, length(candidates)))
    return (; source = candidates, distance, span, direction)
end

# Recover the material basis from the spread sheet. Turning the paper over
# reverses the material orientation while the hand still lifts away from the table.
function _hand_axis(m, direction)
    uv, x = m.rest_uv, m.positions
    origin = x[argmin(i->sum(uv[i]), eachindex(uv))]
    right = x[argmax(i->uv[i][1]-uv[i][2], eachindex(uv))]-origin
    up = x[argmax(i->uv[i][2]-uv[i][1], eachindex(uv))]-origin
    return direction[1]*right/sqrt(_normsq(right))+direction[2]*up/sqrt(_normsq(up))
end

"""
    point_grip!(m, work, at, target, progress)

Carry a patch around a material point towards its registration on a spread
sheet. Positional springs move only the fingertips. The rest of the flap
responds to the shell, self-contact and the closing platen. No rest angles
are changed. The caller owns the mutable mesh and work buffers.
"""
function point_grip!(m::SheetMesh, work::ShellWork, at::PointUV, target::PointUV,
        progress::Float64)::Nothing
    0 < progress <= 1 || throw(ArgumentError("Point progress must be in (0, 1]."))
    patch = _point_patch(m.rest_uv, at, target)
    source = patch.source
    any(i->m.pinned[i], source) && throw(ArgumentError("Release the pickup point first."))
    axis = _hand_axis(m, patch.direction)
    margin = min(0.01, patch.span/8)
    initial = copy(m.positions)
    pinned = copy(m.pinned)
    if !_carry_point!(m, work, patch, axis, progress, source, margin, 300.0)
        # A narrow support strip can concentrate strain beside a previous
        # bend. Only the supporting hand may retreat. Never relax a user pin.
        any(pinned) && _check_edge_strain(m, work)
        copyto!(m.positions, initial)
        copyto!(m.pinned, pinned)
        # During pickup let a single soft fingertip move a small flap.
        # Registration and closing still need a distributed rolling grip.
        lifting = progress<EDGE_TRAVEL
        if lifting
            source = source[1:1]
        end
        stiffness = lifting ? min(300.0, 4000patch.span) : 300.0
        margin = lifting ? patch.span/4 : min(0.02, patch.span/4)
        _carry_point!(m, work, patch, axis, progress, source, margin, stiffness) ||
            _check_edge_strain(m, work)
    end
    m.pinned[source] .= true
    sync_pins!(work.p, m)
    return nothing
end

function _carry_point!(m, work, patch, axis, progress, source, margin, stiffness)
    x = m.positions
    start = x[source]
    springs = Vector{GrabState}(undef, length(source))
    for (i, d) in pairs(patch.distance)
        d < -margin && (m.pinned[i]=true)
    end
    sync_pins!(work.p, m)

    # Roll the hand as it lifts. A small amount of slack allows the paper
    # to bow without requiring membrane stretch along the gripping direction.
    slack = min(0.025patch.span, minimum(patch.distance[source])/2)
    travel = min(1.0, progress/EDGE_TRAVEL)
    for step in 1:ceil(Int, 40travel)
        t = min(travel, step/40)
        lift, turn = sincospi(t)
        for (j, i) in pairs(source)
            d = patch.distance[i]
            h = (d-slack)*lift+CONTACT_GAP*(1-turn)/2
            position = start[j]-(1-turn)*d*axis+Offset3(0, 0, h)
            springs[j] = GrabState(true, i, position, stiffness)
        end
        minimize!(x, work, GrabState(), 5; springs)
        _edge_strain_ok(m, work) || return false
    end
    if progress>EDGE_TRAVEL
        close = (progress-EDGE_TRAVEL)/(1-EDGE_TRAVEL)
        top = max(maximum(last, x), POINT_CEILING)
        for step in 1:ceil(Int, 20close)
            ceiling = top+min(close, step/20)*(POINT_CEILING-top)
            minimize!(x, work, GrabState(), 5; springs, ceiling)
            _edge_strain_ok(m, work) || return false
        end
    end
    return true
end

"""
    release_point!(m, work, at, target; motion=nothing)

Release the fingertips while the passive side stays supported. The caller
then restores the user's explicit anchors and completes the unloaded solve.
"""
function release_point!(m::SheetMesh, work::ShellWork, at::PointUV, target::PointUV;
        motion = nothing)::Nothing
    patch = _point_patch(m.rest_uv, at, target)
    m.pinned[patch.source] .= false
    sync_pins!(work.p, m)
    minimize!(m.positions, work, GrabState(), 160; damping = 0.03, motion)
    return nothing
end
