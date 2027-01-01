# A stack stroke follows a row of material samples. Project them once
# before loading. Crossing a visible layer boundary does not trace the
# (potentially long) material segment between the two hits.
_table_xy(p) = PointUV(p[1], p[2])

function _iron_path(m, op)
    bounds=PointUV(maximum(first, m.rest_uv), maximum(last, m.rest_uv))
    path=PointUV[]
    for p in op.path
        all(i->0<=p[i]<=bounds[i], 1:2) || throw(ArgumentError("Press within the sheet."))
        x=_pin_sample(m.rest_uv, m.positions, _hit_face(m, p), p)
        push!(path, _table_xy(x))
    end
    return path
end

# A held brush covers a material area. Lumping one third of each triangle
# at its corners keeps total pressure independent of local subdivision.
function _pad_load(m, w, active, rate)
    stiffness=zeros(length(active))
    for (t, tri) in pairs(m.triangles)
        share=rate*w.p.rest_tri_area[t]/3
        for v in tri
            active[v] && (stiffness[v]+=share)
        end
    end
    return stiffness
end

function _iron_work(m, b)
    w=ShellWork(m, b; gap = COMPACT_GAP)
    for e in eachindex(m.rest_angles)
        w.p.hinge_stiffness[e]*=abs(m.rest_angles[e])>0.5 ? 0.0025 : 0.005
    end
    return w
end

const SEATED_BEND_HEIGHT=0.002

function _held_iron!(m, b, active, motion)
    w=_iron_work(m, b)
    ids=findall(active)
    isempty(ids) && throw(ArgumentError("Brush over free paper or widen the stroke."))
    springs=GrabState[]
    for at in b.grips
        v=bench_node(m, at)
        p=m.positions[v]
        target=active[v] ? Offset3(p[1], p[2], 0.0005) : p
        push!(springs, GrabState(true, v, target, 22.0))
    end
    top=0.0006
    start=max(top, maximum(i->last(m.positions[i]), ids))
    stiffness=_pad_load(m, w, active, 1.5e6)
    saved=similar(m.positions)
    level=Inf
    for z in range(start, top; length = clamp(ceil(Int, (start-top)/0.003)+1, 5, 40))
        lid=CompliantPlaten(z, stiffness, active)
        _pressure_trial!(
            m, w, saved, lid, springs, motion; initial_steps = 10, min_gap = 1e-9) || break
        level=z
    end
    _check_bonds(m, w.bonds)
    level<=top || level<start ||
        throw(ArgumentError("The stack cannot move here. Shift a finger or narrow the brush."))
    return BitVector([active[i] && level<last(p)<=SEATED_BEND_HEIGHT
                      for (i, p) in pairs(m.positions)])
end

function _iron_load!(m, b, active, motion)
    w=_iron_work(m, b)
    # The grip resists lateral slip but can settle as the lid descends.
    springs=GrabState[]
    for at in b.grips
        v=bench_node(m, at)
        p=m.positions[v]
        push!(springs, GrabState(true, v, Offset3(p[1], p[2], 0.0005), 25.0))
    end
    ids=findall(active)
    isempty(ids) && throw(ArgumentError("Brush over free paper or widen the stroke."))
    for i in ids
        p=m.positions[i]
        push!(springs, GrabState(true, i, Offset3(p[1], p[2], 0.0005), 0.5))
    end
    loaded=falses(length(m.positions))
    top=0.0006
    start=max(top, maximum(i->last(m.positions[i]), ids))
    for z in range(start, top; length = 14)
        lid=CompliantPlaten(z, 1100.0, active)
        minimize!(m.positions, w, GrabState(), z==top ? 110 : 8;
            ceiling = lid, springs, motion, min_gap = 1e-9)
        for i in ids
            loaded[i] |= last(m.positions[i])>z
        end
    end
    maximum(i->last(m.positions[i]), ids)<=0.012 ||
        throw(ArgumentError("The stack is blocked. Try Keep holding and press in smaller passes."))
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    return loaded
end

function _iron_memory!(m, path, radius, loaded; seated = false)
    # Both sides of a tight bend can carry a reaction. Only transfer it
    # across the compressed stack in the actual footprint of the stroke.
    work=PointUV[_table_xy(m.positions[i]) for i in findall(loaded)]
    for (e, edge) in pairs(m.hinge_edges)
        i, j, k, l=edge
        all(v->m.pinned[v], edge) && continue
        seated && any(v->last(m.positions[v])>SEATED_BEND_HEIGHT, edge) && continue
        mid=_table_xy((m.positions[i]+m.positions[j])/2)
        under_brush(mid, path, radius) || continue
        any(v->loaded[v], edge) || any(p->sum(abs2, mid-p)<=radius^2, work) || continue
        theta=dihedral_angle(m.positions[i], m.positions[j], m.positions[k], m.positions[l])
        if abs(theta)>pi/2 && _brush_yields(m.crease_kinds[e], theta)
            m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
            m.rest_angles[e]=theta
        elseif m.crease_kinds[e]==PRESSED
            m.rest_angles[e]=theta
        end
    end
end

function advance(b::BenchState, op::Iron, motion = nothing)
    isempty(b.grips) && throw(ArgumentError("Hold a point before pressing the stack."))
    m=deepcopy(b.mesh)
    path=_iron_path(m, op)
    active=BitVector([!m.pinned[i] &&
                          under_brush(_table_xy(m.positions[i]), path, op.radius)
                      for i in eachindex(m.positions)])
    if op.keep
        loaded=_held_iron!(m, b, active, motion)
        _iron_memory!(m, path, op.radius, loaded; seated = true)
        held=bench_result(b, m, ShellWork(m, b; gap = COMPACT_GAP))
        return _gripped(held, b.grips)
    end
    loaded=_iron_load!(m, b, active, motion)
    _iron_memory!(m, path, op.radius, loaded)
    w=ShellWork(m, b; gap = COMPACT_GAP)
    minimize!(m.positions, w, GrabState(), 720; motion, min_gap = 1e-9)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    result=bench_result(b, m, w)
    result.residual<=0.001 ||
        throw(ArgumentError("The stack is still under load. Reposition a finger or ease a pin."))
    return result
end
