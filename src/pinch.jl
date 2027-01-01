# Opposing fingertips compress along the table normal. The reaction
# on both pads, not the requested spacing, determines whether to set a mark.
function advance(b::BenchState, op::Pinch, motion = nothing)
    m=deepcopy(b.mesh)
    all(p->p in b.grips, op.contacts) || throw(ArgumentError("Pick active fingers."))
    ids=[bench_node(m, p) for p in op.contacts]
    support=[bench_node(m, p) for p in b.grips if !(p in op.contacts)]
    start=copy(m.positions)
    dest=copy(start)
    pairs=collect(Iterators.partition(ids, 2))
    for (i, j) in pairs
        diff=start[i]-start[j]
        hypot(diff[1], diff[2])<=0.04 ||
            throw(ArgumentError("Bring paired fingers closer together."))
        height=diff[3]
        abs(height)>op.gap ||
            throw(ArgumentError("Open the layers farther or reduce the gap."))
        dz=(op.gap-abs(height))*sign(height)/2
        dest[i]+=Offset3(0, 0, dz)
        dest[j]-=Offset3(0, 0, dz)
    end
    w=ShellWork(m, b; gap = b.gap<=COMPACT_GAP ? b.gap : SEATED_GAP)
    for e in eachindex(m.rest_angles)
        w.p.hinge_stiffness[e]*=abs(m.rest_angles[e])>0.5 ? 0.001 : 0.005
    end
    saved=similar(start)
    k=200.0
    steps=max(4, ceil(Int, maximum(i->abs(dest[i][3]-start[i][3]), ids)/0.004))
    for n in 1:steps
        springs=[GrabState(true, i, start[i]+(n/steps)*(dest[i]-start[i]), k) for i in ids]
        append!(springs, [GrabState(true, i, start[i], k/3) for i in support])
        _pressure_trial!(m, w, saved, Inf, springs, motion; initial_steps = 10) ||
            throw(ArgumentError("Open the layers slightly before pinching."))
    end
    loaded=falses(length(start))
    for (i, j) in pairs
        s=sign(start[i][3]-start[j][3])
        if s*(m.positions[i][3]-dest[i][3])>0 && s*(m.positions[j][3]-dest[j][3])<0
            loaded[i]=loaded[j]=true
        end
    end
    any(loaded) || throw(ArgumentError("No opposing pressure. Adjust the grips."))
    shared=findall(==(PRESSED), m.crease_kinds)
    for v in findall(loaded)
        _set_pressure!(m, m.pinned, shared, loaded;
            footprint = (; path = [m.rest_uv[v]], radius = BRUSH_RADIUS))
    end
    w=ShellWork(m, b; gap = b.gap<=COMPACT_GAP ? b.gap : SEATED_GAP)
    minimize!(m.positions, w, GrabState(), 120; motion)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    return bench_result(b, m, w)
end
