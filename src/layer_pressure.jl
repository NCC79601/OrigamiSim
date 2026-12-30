# A platen only supplies a unilateral force along the table normal.
# The selected UV footprint stays fixed while contact moves other layers.
function pressure_patch(b, points, m = b.mesh)
    isempty(points) && return findall(.!m.pinned)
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

include("dense_pressure.jl")

function lower_layers(b, points, motion; adaptive = false, dense = false, quality = false)
    adaptive=adaptive||dense
    # Crossing folds make an individual panel sensitive to changes in
    # its attachment stencil. Keep reversible midpoint splits under load.
    local_panel=quality && !isempty(points) && length(bench_panels(b.scores, b.mesh))>1
    quality=quality && !local_panel
    m=adaptive ? adaptive_pressure(b, points; dense, motion, quality) : deepcopy(b.mesh)
    if !isnothing(motion)
        for frame in motion.frames
            resize!(frame, length(m.positions))
        end
    end
    ids=pressure_patch(b, points, m)
    isempty(ids) &&
        throw(ArgumentError("The selection is fixed. Release a pin or choose another layer."))
    x=m.positions
    top=0.003
    height=maximum(i->last(x[i]), ids)
    isempty(points) || height>top ||
        throw(ArgumentError("This layer is already down. Select a raised layer."))
    # Use the thinner physical contact range after seating. Keep the
    # conservative CCD sweep independent of the penalty range.
    gap=dense ? min(SEATED_GAP, b.gap) : adaptive ? SEATED_GAP : b.gap
    w=ShellWork(m, b; gap)
    if dense
        _carry_flap!(m, w, ids, motion)
    else
        tip_upright!(m, w, points, motion)
    end
    height=maximum(i->last(x[i]), ids)
    lid=fill(Inf, length(x))
    saved=similar(x)
    for i in 1:24
        # Re-evaluate curvature half way through the load. Rebuild the
        # fixed-size workspace only after a topology change.
        if adaptive && i==13
            refined=pressure_pass(b, m, points; motion, dense, quality)
            if refined!==m
                m=refined
                w=ShellWork(m, b; gap)
                x=m.positions
                ids=pressure_patch(b, points, m)
                lid=fill(Inf, length(x))
                saved=similar(x)
            end
        end
        if dense
            from=height+(top-height)*(i-1)/24
            to=height+(top-height)*i/24
            _pressure_interval!(m, w, saved, lid, ids, from, to, (), motion)
            imprint!(m, w.p)
            continue
        end
        lid[ids].=height+(top-height)*i/24
        # If the platen catches a ridge, reduce its travel before writing
        # any plastic memory. Discard motion frames from rejected loads.
        adaptive && copyto!(saved, x)
        checkpoint=isnothing(motion) ? 0 : motion.used
        minimize!(x, w, GrabState(), 5; ceiling = lid, motion)
        if adaptive && !_edge_strain_ok(m, w)
            for retry in 1:4
                copyto!(x, saved)
                isnothing(motion) || (motion.used=checkpoint)
                for v in ids
                    lid[v]=(lid[v]+max(lid[v], x[v][3]))/2
                end
                minimize!(x, w, GrabState(), 12; ceiling = lid, motion)
                _edge_strain_ok(m, w) && break
            end
        end
        _check_edge_strain(m, w)
        imprint!(m, w.p)
    end
    # Remove all platen loads so the stored state includes springback.
    minimize!(x, w, GrabState(), 128; motion)
    _check_edge_strain(m, w)
    if adaptive
        compact=compact_pressure(b, m, b.mesh; motion, quality)
        if compact!==m
            m=compact
            w=ShellWork(m, b; gap)
            minimize!(m.positions, w, GrabState(), 20; motion)
            _check_edge_strain(m, w)
        end
    end
    state=bench_result(b, m, w)
    return local_panel ? _sample_seated_panel(state, points, motion) : state
end
