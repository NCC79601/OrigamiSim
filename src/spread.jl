# A spread sheet is registered to the table. Holding it open is a distinct
# boundary condition: the surviving memory acts again on the next free solve.
function _spread_targets(m, back)
    width = maximum(first, m.rest_uv)
    return [Offset3(back ? width-u : u, v, 0.0) for (u, v) in m.rest_uv]
end

function unfold(b, motion, quality = false)
    isempty(b.bonds) || throw(ArgumentError("Split merged faces before unfolding."))
    isempty(b.anchors) || throw(ArgumentError("Remove pins before unfolding."))
    b.spread && throw(ArgumentError("The sheet is already open."))
    m=adapt_bend(b.mesh)
    x=m.positions
    if !isnothing(motion)
        for frame in motion.frames
            resize!(frame, length(x))
        end
        sample_motion!(motion, x)
    end
    goal=_spread_targets(m, b.back)
    w=ShellWork(m)
    fill!(w.p.rest_angles, 0)
    # Unload bending moments before drawing each material location to its
    # registration. Gentle initial tension lets near-contact layers separate.
    for k in (0.01, 0.2, 5.0, 100.0)
        springs=[GrabState(true, i, goal[i], k) for i in eachindex(x)]
        minimize!(x, w, GrabState(), 60; damping = 0.03, springs, motion)
    end
    maximum(i->_normsq(x[i]-goal[i]), eachindex(x)) < 0.001^2 ||
        throw(ArgumentError("The stack is caught. Pull the layers apart first."))
    copyto!(x, goal)
    # Reverse yielding leaves a signed bias. It never creates a new score.
    for e in eachindex(m.rest_angles)
        iszero(m.rest_angles[e]) && continue
        m.rest_angles[e]=clamp(m.rest_angles[e], -0.32, 0.32)
        m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
    end
    quality && (m=improve_mesh(m))
    return measure_sheet(
        b.scores, b.anchors, m, true, ShellWork(m); back = b.back, spread = true)
end

function flip_sheet(b, motion)
    isempty(b.bonds) || throw(ArgumentError("Split merged faces before turning the paper."))
    isempty(b.anchors) || throw(ArgumentError("Remove pins before turning the paper."))
    b.spread || return roll_stack(b, motion)
    m=deepcopy(b.mesh)
    x=m.positions
    centre=maximum(first, m.rest_uv)/2
    if !isnothing(motion)
        for step in 0:23
            lift, turn=sincospi(step/24)
            for (i, p) in pairs(b.mesh.positions)
                d=p[1]-centre
                x[i]=Offset3(centre+d*turn, p[2], (centre+d)*lift)
            end
            sample_motion!(motion, x)
        end
    end
    copyto!(x, _spread_targets(m, !b.back))
    return measure_sheet(
        b.scores, b.anchors, m, b.moved, ShellWork(m); back = !b.back, spread = true)
end

# Rigid rotation exchanges the exposed faces without flattening a pocket.
# Translate each display frame just enough to keep it above the table.
function roll_stack(b, motion)
    m=deepcopy(b.mesh)
    src=b.mesh.positions
    centre=sum(extrema(first, src))/2
    for j in (isnothing(motion) ? 24 : 1):24
        s, c=sincospi(j/24)
        for (i, p) in pairs(src)
            d=p[1]-centre
            m.positions[i]=Offset3(centre+c*d-s*p[3], p[2], s*d+c*p[3])
        end
        bottom=minimum(last, m.positions)
        m.positions .-= Ref(Offset3(0, 0, bottom))
        isnothing(motion) || sample_motion!(motion, m.positions)
    end
    for (i, v) in pairs(b.mesh.velocities)
        m.velocities[i]=Offset3(-v[1], v[2], -v[3])
    end
    return measure_sheet(
        b.scores, b.anchors, m, b.moved, ShellWork(m, b); back = !b.back, spread = false)
end
