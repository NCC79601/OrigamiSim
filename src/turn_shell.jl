# Subdivide a convex cell as a fan with shared edge samples. The fan
# centres can separate in the thickness direction while seams stay sewn.
function _turn_trial(l, depth)
    gap=0.1SEATED_GAP
    offset=depth/4
    uv, x=copy(l.uv), copy(l.x)
    ranks=zero(x)
    weights=zeros(Int, length(x))
    tris=NTuple{3, Int}[]
    seams=Set{Tuple{Int, Int}}()
    midpoint=Dict{Tuple{Int, Int}, Int}()
    for (k, c) in pairs(l.cells)
        shift=(k-(length(l.cells)+1)*0.5)*offset*l.normals[k]
        push!(uv, sum(uv[c])/length(c))
        push!(x, sum(x[c])/length(c))
        push!(weights, 1)
        push!(ranks, shift)
        z=length(uv)
        for r in eachindex(c)
            i, j=c[r], c[mod1(r+1, length(c))]
            h=get!(midpoint, minmax(i, j)) do
                push!(uv, (uv[i]+uv[j])/2)
                push!(x, (x[i]+x[j])/2)
                push!(weights, 0)
                push!(ranks, zero(Offset3))
                length(uv)
            end
            for p in (i, h)
                ranks[p]+=shift
                weights[p]+=1
            end
            push!(seams, minmax(i, h), minmax(h, j))
            push!(tris, (i, h, z), (h, j, z))
        end
    end
    length(x)<=DENSE_LIMIT ||
        throw(ArgumentError("The sheet is too detailed for this turn."))
    ns=[l.normals[k] for (k, c) in pairs(l.cells) for i in 1:2length(c)]
    _wrap!(x, l, midpoint, depth)
    flat=copy(x)
    x .+= ranks ./ weights
    _lift_layers!(flat, x, tris, ns; tol = 1.5offset)
    hinges=_extract_hinge_edges(tris)
    _clearance!(uv, x, tris, hinges; gap)
    x .-= Ref(Offset3(0, 0, minimum(last, x)))
    m=SheetMesh(uv, x, zero(x), tris, hinges, zeros(length(hinges)),
        fill(FLAT, length(hinges)), falses(length(x)))
    _min_altitude(m)>=0.00015 ||
        throw(ArgumentError("Turn closer to a corner or farther from the crease."))
    for (f, (i, j, k, r)) in pairs(hinges)
        (i, j) in seams || continue
        angle=dihedral_angle(x[i], x[j], x[k], x[r])
        abs(angle)<0.05 && continue
        m.crease_kinds[f]=PRESSED
        m.rest_angles[f]=clamp(angle, -pi+0.01, pi-0.01)
    end
    return m
end

function _turn_mesh(layout)
    # Local packing is nonconvex. Retry from a slightly more open or
    # tighter packet when the first initialization cannot clear a rim.
    for scale in (1.25, 1.0, 1.5, 0.75)
        m=_turn_trial(layout, scale*SEATED_GAP)
        _turn_safe(m) && return m
    end
    throw(ArgumentError("The layers cannot clear each other. Change the axis or turn a smaller flap."))
end

function _orient_sheet(b, t)
    a, axis=_turn_axis(b.layout, t)
    center=Offset3(a[1], a[2], 0)
    u=Offset3(axis[1], axis[2], 0)
    m=deepcopy(b.mesh)
    x=m.positions
    # Positions include the preceding table lift. The working layout
    # is relative to its fold plane and has not been raised.
    lift=Offset3(0, 0, -minimum(last, b.layout.x))
    x .= [center+_turn_rotate(p-center-lift, u, t.angle) for p in x]
    x .-= Ref(Offset3(0, 0, minimum(last, x)))
    return m
end

# A geometric turn specifies where to put the flap. Let membrane,
# bending, table and paper contact relax the initial bevels. Reject
# an iteration as a whole if it would trade away the requested shape
# or one of the contact guarantees for a lower energy.
function _seat_turn!(m, w)
    x=m.positions
    target=copy(x)
    saved=similar(x)
    state() = first(shell_terms!(nothing, nothing, x, w, GrabState(), Inf))
    cost=state()
    for step in 1:3
        copyto!(saved, x)
        minimize!(x, w, GrabState(), 3)
        _clearance!(
            m.rest_uv, x, m.triangles, m.hinge_edges; gap = 0.1SEATED_GAP, iters = 28)
        x .-= Ref(Offset3(0, 0, minimum(last, x)))
        trial=state()
        if !(trial<cost) || any(i->_normsq(x[i]-target[i])>0.002^2, eachindex(x)) ||
           !_turn_safe(m)
            copyto!(x, saved)
            break
        end
        cost=trial
    end
    return nothing
end

function advance(b::BenchState, t::Turn)
    layout=_turn_layout!(_layout(b), t)
    m=if t.scope==:sheet && !isnothing(b.layout)
        _orient_sheet(b, t)
    else
        _turn_mesh(layout)
    end
    w=ShellWork(m, FaceBond[], SEATED_GAP)
    t.scope==:sheet || _seat_turn!(m, w)
    _, contacts, _=shell_terms!(w.gradient, nothing, m.positions, w, GrabState(), Inf)
    return BenchState(
        Score[], Anchor[], m, true, contacts, sqrt(maximum(_normsq, w.gradient)),
        nothing, false, false, FaceBond[], SEATED_GAP, nothing, nothing, PointUV[], layout)
end
