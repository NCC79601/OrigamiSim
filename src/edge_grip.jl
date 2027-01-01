# The platen holds a loose stack while the hand can apply local pressure.
# Its height is deliberately greater than the contact gap.
const EDGE_CEILING = 0.003
const EDGE_TRAVEL = 0.8

function _grip_edges(uv, at, target)
    extent = PointUV(maximum(first, uv), maximum(last, uv))
    for axis in 1:2
        along = 3-axis
        0 < at[along] < extent[along] && 0 < target[along] < extent[along] || continue
        span = extent[axis]
        for (src, dst) in ((0.0, span), (span, 0.0))
            abs(at[axis]-src) <= 1e-12 && abs(target[axis]-dst)<=1e-12 || continue
            source = findall(p -> abs(p[axis]-src)<=1e-12, uv)
            opposite = findall(p -> abs(p[axis]-dst)<=1e-12, uv)
            sort!(opposite; by = i->uv[i][along])
            return (; source, opposite, axis, span, dst)
        end
    end
    throw(ArgumentError("Choose the interiors of two opposite edges."))
end

# Interpolate the *current* opposing boundary at equal material arclength.
# The opposing edges need not have the same subdivision.
function _opposite_target(m, edges, i)
    uv, x = m.rest_uv, m.positions
    along = 3-edges.axis
    s = uv[i][along]
    side = edges.opposite
    for h in 2:length(side)
        a, b = side[h - 1], side[h]
        sa, sb = uv[a][along], uv[b][along]
        if sa <= s <= sb
            return x[a]+((s-sa)/(sb-sa))*(x[b]-x[a])+Offset3(0, 0, CONTACT_GAP)
        end
    end
    throw(ArgumentError("The opposite edge does not span the selected boundary."))
end

function _edge_strain_ok(m, work)
    for (i, j) in work.contact.edges
        ref2 = sum(abs2, m.rest_uv[i]-m.rest_uv[j])
        len2 = sum(abs2, m.positions[i]-m.positions[j])
        0.95^2*ref2 <= len2 <= 1.05^2*ref2 || return false
    end
    return true
end
function _check_edge_strain(m, work)
    _edge_strain_ok(m, work) ||
        throw(ArgumentError("Too much edge distortion. Ease the bend or move a grip closer."))
    return nothing
end

function _restore_membrane!(work, gain)
    if gain>1
        work.p.mem_stiffness ./= gain
        work.p.mem_compliance .*= gain
    end
    return nothing
end

# A tight bend near a junction can concentrate strain in a short
# transverse edge. Retry only that hand step from its last safe pose,
# increasing the membrane penalty without changing any bending memory.
function _edge_step!(m, work, springs, saved, gain, ceiling = Inf)
    x=m.positions
    copyto!(saved, x)
    while true
        minimize!(x, work, GrabState(), 4; springs, ceiling)
        _edge_strain_ok(m, work) && return gain
        copyto!(x, saved)
        if gain>=64
            _restore_membrane!(work, gain)
            throw(ArgumentError("The paper is stretching too far. Try a shorter grip."))
        end
        gain*=4
        work.p.mem_stiffness .*= 4.0
        work.p.mem_compliance ./= 4.0
    end
end

"""
    edge_grip!(m, work, at, target, progress)

Lift one material boundary towards its opposite on a private sheet copy.
The targets describe the hand only. Interior nodes move under shell,
table and self-contact forces. Leave the grip held without writing memory.
"""
function edge_grip!(m::SheetMesh, work::ShellWork, at::PointUV, target::PointUV,
        progress::Float64; spread = false)::Nothing
    0 < progress <= 1 || throw(ArgumentError("Edge progress must be in (0, 1]."))
    edges = _grip_edges(m.rest_uv, at, target)
    source = edges.source
    any(i -> m.pinned[i], source) &&
        throw(ArgumentError("Release the selected edge first."))
    x = m.positions
    start = x[source]
    goal = [_opposite_target(m, edges, i) for i in source]
    springs = Vector{GrabState}(undef, length(source))

    # A strip under the supporting hand prevents rotation about an isolated
    # pinned line. Preserve any user restraints on the rest of the sheet.
    # Spread paper needs continued support near old soft hinges until
    # the hand has traversed them. Leave the central band free to bend.
    width = spread ? 0.475edges.span : min(0.04, edges.span/4)
    for (i, p) in pairs(m.rest_uv)
        abs(p[edges.axis]-edges.dst) <= width+1e-12 && (m.pinned[i]=true)
    end
    sync_pins!(work.p, m)

    # Follow the same fixed continuation steps on every preview and replay.
    saved = similar(x)
    gain = 1
    travel = min(1.0, progress/EDGE_TRAVEL)
    for step in 1:ceil(Int, 32travel)
        t = min(travel, step/32)
        advance = (1-cospi(t))/2
        lift = Offset3(0, 0, (spread ? 0.49 : 0.33)*edges.span*sinpi(t))
        for (j, i) in pairs(source)
            position = start[j]+advance*(goal[j]-start[j])+lift
            springs[j] = GrabState(true, i, position, 300.0)
        end
        gain=_edge_step!(m, work, springs, saved, gain)
    end
    if progress>EDGE_TRAVEL
        closing = (progress-EDGE_TRAVEL)/(1-EDGE_TRAVEL)
        height = max(maximum(last, x), EDGE_CEILING)
        for step in 1:ceil(Int, 16closing)
            ceiling = height+min(closing, step/16)*(EDGE_CEILING-height)
            gain=_edge_step!(m, work, springs, saved, gain, ceiling)
        end
    end

    # The extra resistance belongs to the hand. Restore the original
    # material before evaluating the residual or releasing the grip.
    _restore_membrane!(work, gain)
    # Freeze the realized edge, not the spring targets, while the user brushes.
    m.pinned[source] .= true
    sync_pins!(work.p, m)
    return nothing
end

"""
    release_edge!(m, work, at, target)

Unload the gripping hand first, allowing elastic recovery against the
support strip. The caller then restores the original anchor mask.
"""
function release_edge!(m::SheetMesh, work::ShellWork, at::PointUV,
        target::PointUV; motion = nothing)::Nothing
    edges = _grip_edges(m.rest_uv, at, target)
    # A source with persistent pins is rejected before pickup.
    m.pinned[edges.source] .= false
    sync_pins!(work.p, m)
    minimize!(m.positions, work, GrabState(), 160; damping = 0.03, motion)
    return nothing
end
