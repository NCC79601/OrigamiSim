# A platen only supplies a unilateral force along the table normal.
# The selected UV footprint stays fixed while contact moves other layers.
function pressure_patch(b, points)
    m=b.mesh
    cells=bench_panels(b.scores, m)
    mask=falses(length(m.rest_uv))
    for at in points
        panel=locate_panel(b.scores, at, stock(m); cells)
        if length(cells)==1
            # A sheet folded back on itself can still be one material cell.
            # Use the picked triangle and a local brush, never the entire cell.
            for i in _hit_face(m, at)
                mask[i]=true
            end
            for (i, uv) in pairs(m.rest_uv)
                sum(abs2, uv-at)<=0.035^2 && (mask[i]=true)
            end
        else
            for (i, uv) in pairs(m.rest_uv)
                in_panel(panel, uv) && (mask[i]=true)
            end
        end
    end
    return findall(mask .& .!m.pinned)
end

# Normal loading alone has no leverage on a perfectly upright flap.
# Tip it with a brief grip, released before the platen descends.
function tip_upright!(m, w, points, motion)
    x=m.positions
    base=findall(i->m.pinned[i] && x[i][3]<=TABLE_SUPPORT_HEIGHT, eachindex(x))
    isempty(base) && return
    centre=sum(i->x[i], base)/length(base)
    nodes=Int[]
    offsets=Offset3[]
    for at in points
        face=_hit_face(m, at)
        i, j, k=face
        normal=_cross3(x[j]-x[i], x[k]-x[i])
        abs(normal[3])<=sind(20.0)*sqrt(_normsq(normal)) || continue
        v=argmin(q->sum(abs2, m.rest_uv[q]-at), face)
        (m.pinned[v] || v in nodes) && continue
        span=centre-x[v]
        # Keep only motion across the upright face. A direct pull toward
        # the supports also twists the flap when the pick is off-centre.
        axis=Offset3(normal[1], normal[2], 0.0)
        _normsq(axis)>0 || continue
        shift=axis*(_dot3(axis, span)/_normsq(axis))
        length2=_normsq(shift)
        length2>0 || continue
        reach=min(0.025, 0.5*x[v][3])
        reach>0 || continue
        push!(nodes, v)
        push!(offsets, shift*min(1.0, reach/sqrt(length2)))
    end
    isempty(nodes) && return
    start=x[nodes]
    springs=Vector{GrabState}(undef, length(nodes))
    for t in 1:6
        for j in eachindex(nodes)
            springs[j]=GrabState(true, nodes[j], start[j]+(t/6)*offsets[j], 10.0)
        end
        minimize!(x, w, GrabState(), 5; springs, motion)
        _check_edge_strain(m, w)
    end
    return nothing
end

function lower_layers(b, points, motion)
    ids=pressure_patch(b, points)
    isempty(ids) &&
        throw(ArgumentError("The selection is fixed. Release a pin or choose another layer."))
    m=deepcopy(b.mesh)
    x=m.positions
    top=0.003
    height=maximum(i->last(x[i]), ids)
    height>top || throw(ArgumentError("This layer is already down. Select a raised layer."))
    w=ShellWork(m)
    tip_upright!(m, w, points, motion)
    height=maximum(i->last(x[i]), ids)
    lid=fill(Inf, length(x))
    for i in 1:24
        lid[ids].=height+(top-height)*i/24
        minimize!(x, w, GrabState(), 5; ceiling = lid, motion)
        _check_edge_strain(m, w)
        imprint!(m, w.p)
    end
    # Remove all platen loads so the stored state includes springback.
    minimize!(x, w, GrabState(), 128; motion)
    _check_edge_strain(m, w)
    return bench_result(b, m, w)
end
