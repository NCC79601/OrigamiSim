# Only offer the reverse stroke while the matching pickup, mesh and
# pressure pass are still consecutive. A later edit invalidates the pair.
function reopening_at(ops, states, cursor)
    cursor>=3 || return nothing
    seat=ops[cursor]
    seat isa SeatSheet && seat.rework || return nothing
    last=states[cursor]
    isempty(last.anchors) && isempty(last.bonds) || return nothing
    i=cursor-1
    ops[i] isa Unpin && (i-=1)
    i>=2 && ops[i] isa MoveHands && ops[i].packet || return nothing
    pickup=states[i - 1]
    length(pickup.grips)==1 && !isempty(pickup.anchors) &&
    all(a->!a.panel, pickup.anchors) || return nothing
    held=states[i].mesh
    held.hinge_edges==last.mesh.hinge_edges || return nothing
    any(e->_new_ridge(held, last.mesh, e), eachindex(held.hinge_edges)) || return nothing
    return i
end

function _new_ridge(before, after, e)
    after.crease_kinds[e]==PRESSED &&
        abs(after.rest_angles[e])>pi/2 && abs(before.rest_angles[e])<=pi/2
end

# The thumb lifts away from the table and returns to its previous
# contact. This is a path for one spring, never for the moving panel.
function _return_path(delta, extra = 0.0)
    half=norm(delta)/2
    half>PIN_LOCAL_ALTITUDE || throw(ArgumentError("The finger is already at its pickup."))
    u=delta/norm(delta)
    up=Offset3(0.0, 0.0, half+extra)
    via=delta/2+up
    along=_dot3(up, u)
    lift=up-along*u
    height=norm(lift)
    height>PIN_EPSILON || throw(ArgumentError("Use Hold to pull the tip sideways first."))
    v=lift/height
    # Circumcircle of the starting position, raised midpoint and target.
    centre=extra*(2half+extra)/(2height)
    radius=hypot(centre, half)
    sweep=atan(half, -centre)
    mid=atan(along, height-centre)
    # The chord of a nearly vertical return can have an arbitrarily
    # large circumradius. Bound both travel and reach as for manual moves.
    2sweep*radius<=1.2 || throw(ArgumentError("Use Hold for a shorter return stroke."))
    path=Vector{Offset3}[]
    for i in 1:10
        t=i/10
        angle=t<0.5 ? -sweep+(sweep+mid)*2t : mid+(sweep-mid)*(2t-1)
        p=i==10 ? delta :
          i==5 ? via : u*(half+radius*sin(angle))+v*(centre+radius*cos(angle))
        push!(path, [bench_delta(p)])
    end
    return path
end

function reopen(ops, states, cursor, motion)
    i=reopening_at(ops, states, cursor)
    isnothing(i) && throw(ArgumentError("Open a newly pressed fingertip fold first."))
    pickup=states[i - 1]
    point=only(pickup.grips)
    start=states[cursor]
    b=start
    for a in pickup.anchors
        b=advance(b, a)
    end
    b=advance(b, Hold(point, [zero(Offset3)], true))
    delta=pickup.mesh.positions[bench_node(pickup.mesh, point)] -
          b.mesh.positions[bench_node(b.mesh, point)]
    checkpoint=isnothing(motion) ? 0 : motion.used
    for extra in (0.0, 0.005)
        path=_return_path(delta, extra)
        try
            return _counterpress(b, path, states[i].mesh, start.mesh, motion)
        catch e
            isnothing(motion) || (motion.used=checkpoint)
            e isa ArgumentError && iszero(extra) || rethrow()
        end
    end
    error("No return path attempted")
end

function _counterpress(b, path, held, start, motion)
    lift=MoveHands(path, :firm, true, false, true, true, true, false)
    moved=advance(b, lift, motion)
    released=advance(moved, Unpin())
    # A weak crease is visible only if even short incident triangles
    # have opened under opposing load before unloading the stack.
    op=SeatSheet(:firm, 0.0004, true, true, true, true)
    opened=advance(released, op, motion)
    for e in eachindex(held.hinge_edges)
        if _new_ridge(held, start, e)
            abs(opened.mesh.rest_angles[e])<pi/2 && abs(_bend_angle(opened.mesh, e))<pi/2 ||
                throw(ArgumentError("Part of the bend stayed closed. Use Hold to open the layer farther."))
        elseif abs(held.rest_angles[e])>pi/2 && abs(start.rest_angles[e])>pi/2
            sign(start.rest_angles[e])*opened.mesh.rest_angles[e]>pi/2 ||
                throw(ArgumentError("An earlier fold opened too. Use Hold to separate the layers."))
        end
    end
    return opened
end
