# Brush footprint in the material chart. A screen-space overlap with another
# layer cannot write that layer's memory. The diameter covers one coarse cell.
const BRUSH_RADIUS = 0.021
const BRUSH_YIELD = deg2rad(18.0)

function hold_point(b, op)
    b.spread || throw(ArgumentError("Unfold the paper before aligning two points."))
    m=adapt_grip(b.mesh, op.at, op.target)
    apply_anchors!(m, b.anchors)
    w=ShellWork(m)
    point_grip!(m, w, op.at, op.target, op.progress)
    return measure_sheet(b.scores, b.anchors, m, true, w, op; back = b.back)
end

function hold_edge(b, op)
    m=deepcopy(b.mesh)
    w=ShellWork(m)
    edge_grip!(m, w, op.at, op.target, op.progress; spread = b.spread && b.moved)
    return measure_sheet(b.scores, b.anchors, m, true, w, op; back = b.back)
end

function unload_edge(b, held, motion = nothing)
    m=deepcopy(b.mesh)
    w=ShellWork(m)
    isnothing(motion) || sample_motion!(motion, m.positions)
    release! = held isa PointGrip ? release_point! : release_edge!
    release!(m, w, held.at, held.target; motion)
    apply_anchors!(m, b.anchors)
    sync_pins!(w.p, m)
    minimize!(m.positions, w, GrabState(), 100; motion)
    _check_edge_strain(m, w)
    return bench_result(b, m, w)
end

function under_brush(p, path)
    a=first(path)
    for b in path
        d=b-a
        t=clamp(sum((p-a) .* d)/max(sum(abs2, d), eps(Float64)), 0.0, 1.0)
        sum(abs2, p-a-t*d)<=BRUSH_RADIUS^2 && return true
        a=b
    end
    return false
end

function imprints(m)
    return [(; a = Tuple(m.rest_uv[i]), b = Tuple(m.rest_uv[j]),
                kind = m.rest_angles[e]>0 ? "valley" : "mountain", angle = m.rest_angles[e])
            for (e, (i, j, _, _)) in pairs(m.hinge_edges)
            if m.crease_kinds[e] in (FLAT, PRESSED) && !iszero(m.rest_angles[e])]
end

# A free bend can be reversed. A user-specified score keeps its chosen
# polarity when a neighbouring layer pushes through the opposite direction.
function _brush_yields(kind, theta)
    abs(theta)>=BRUSH_YIELD || return false
    return kind in (FLAT, PRESSED) || (kind==VALLEY && theta>0) ||
           (kind==MOUNTAIN && theta<0)
end

function sweep(b, op)
    m=deepcopy(b.mesh)
    for at in op.path
        bench_node(m, at)
    end
    w=ShellWork(m)
    x=m.positions
    # Lower the platen only over swept material. Elsewhere retain at most
    # the closing hand's load, and never turn a light grab into a full fold.
    height=maximum(last, x)
    clearance=b.held isa PointGrip ? POINT_CEILING : EDGE_CEILING
    top=isnothing(b.held) ? Inf :
        b.held.progress==1 ? clearance : max(clearance, height)
    # At the rim only one material surface meets the table. Press its
    # midsurface towards the table and retain self-contact.
    # On a tightly closed point grip the ridge may be flush with the
    # table. Preload the two equal penalty springs in series by 0.4 N.
    tip=b.held isa PointGrip
    stop=tip ? -2*0.4/TABLE_K : 0.2CONTACT_GAP
    affected=map(p->under_brush(p, op.path), m.rest_uv)
    loaded=falses(length(x))
    ceiling=fill(top, length(x))
    for step in 1:12
        z=max(stop, height+(stop-height)*(step/12))
        for i in eachindex(x)
            affected[i] && (ceiling[i]=min(top, z))
        end
        minimize!(x, w, GrabState(), 4; ceiling)
        # The brush can pass between coarse nodes or above an already flat
        # patch. Require a compressive reaction from a free material node.
        for i in eachindex(x)
            loaded[i] |= affected[i] && !m.pinned[i] && ceiling[i]<top && x[i][3]>ceiling[i]
        end
    end
    _check_edge_strain(m, w)
    any(loaded) ||
        throw(ArgumentError("No free node was pressed. Move closer to the curved rim."))
    # Retain a small elastic part when writing the measured angle.
    written=false
    for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        mid=(m.rest_uv[i]+m.rest_uv[j])/2
        under_brush(mid, op.path) || continue
        # A refined hinge can be much shorter than the brush radius.
        # Count support from the same local footprint across child edges.
        (loaded[i] || loaded[j] || loaded[k] || loaded[l] ||
         tip &&
         any(n->loaded[n] && sum(abs2, mid-m.rest_uv[n])<=BRUSH_RADIUS^2, eachindex(x))) ||
            continue
        theta=dihedral_angle(x[i], x[j], x[k], x[l])
        _brush_yields(m.crease_kinds[e], theta) || continue
        memory=theta-copysign(deg2rad(4.0), theta)
        m.rest_angles[e]=memory
        w.p.rest_angles[e]=memory
        written=true
    end
    written || throw(ArgumentError("No bend under the brush. Press along the curved rim."))
    minimize!(x, w, GrabState(), 16; ceiling = top)
    _check_edge_strain(m, w)
    return measure_sheet(b.scores, b.anchors, m, true, w, b.held; back = b.back)
end
