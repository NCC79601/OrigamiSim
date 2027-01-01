# A temporary palm load keeps a curled stack still for picking. Do not
# confuse the reaction needed to hold it down with unloaded imbalance.
function advance(b::BenchState, ::Palm, motion = nothing)
    free_sheet(b)
    isempty(b.anchors) ||
        throw(ArgumentError("Release the pins before supporting the stack."))
    b.spread && throw(ArgumentError("The paper is already open on the table."))
    m=deepcopy(b.mesh)
    x=m.positions
    shift_height!(m, 0.0, motion)
    w=ShellWork(m, b)
    top=0.001
    free=.!m.pinned
    for z in range(max(top, maximum(last, x)), stop = top, length = 12)
        minimize!(x, w, GrabState(), 12;
            ceiling = CompliantPlaten(z, 300.0, free), damping = 100.0,
            strain_uv = m.rest_uv, glide = true, motion)
    end
    for k in (300.0, 1000.0, 3500.0, 10000.0, TABLE_K)
        minimize!(x, w, GrabState(), 40; ceiling = SeatPlates(top, k),
            strain_uv = m.rest_uv, glide = true, motion)
    end
    _, count, _=shell_terms!(
        w.gradient, nothing, x, w, GrabState(), SeatPlates(top, TABLE_K), (), w.cache)
    r=sqrt(maximum(_normsq, w.gradient))
    r<=SEAT_RESIDUAL && _in_seat(x, top) ||
        throw(ArgumentError("The stack resists the palm. Open the raised bend first."))
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    return BenchState(
        b.scores, b.anchors, m, true, count, r, nothing, b.back, false, b.bonds, w.gap)
end

# The endpoint is a hand target, not a mesh index or a crease. Only a
# point pin close to it identifies a material witness for sampling.
function _packet_strip(b, v, path)
    m=b.mesh
    isempty(b.bonds) && all(a->!a.panel, b.anchors) || return m
    _in_seat(m.positions, 0.001) || return m
    endpos=m.positions[v]+only(last(path))
    distance=0.005
    target=0
    for a in b.anchors
        i=bench_node(m, a.at)
        d=norm(m.positions[i]-endpos)
        if d<distance && i!=v
            distance=d
            target=i
        end
    end
    return iszero(target) ? m : _stack_strip(m, v, target)
end
