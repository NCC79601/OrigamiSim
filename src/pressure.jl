# Brush footprint in the material chart. A screen-space overlap with another
# layer cannot write that layer's memory. The diameter covers one coarse cell.
const BRUSH_RADIUS = 0.021
const BRUSH_YIELD = deg2rad(18.0)

function hold_point(b, op)
    b.spread || throw(ArgumentError("Unfold the paper before aligning two points."))
    m=adapt_grip(b.mesh, op.at, op.target)
    apply_anchors!(m, b.anchors)
    w=ShellWork(m, b)
    point_grip!(m, w, op.at, op.target, op.progress)
    return measure_sheet(
        b.scores, b.anchors, m, true, w, op; back = b.back, bonds = b.bonds)
end

function hold_edge(b, op)
    m=edge_mesh(b, op)
    w=ShellWork(m, b)
    edge_grip!(m, w, op.at, op.target, op.progress; spread = b.spread && b.moved)
    return measure_sheet(
        b.scores, b.anchors, m, true, w, op; back = b.back, bonds = b.bonds)
end

function unload_edge(b, held, motion = nothing)
    m=deepcopy(b.mesh)
    w=ShellWork(m, b)
    isnothing(motion) || sample_motion!(motion, m.positions)
    release! = held isa PointGrip ? release_point! : release_edge!
    release!(m, w, held.at, held.target; motion)
    apply_anchors!(m, b.anchors)
    sync_pins!(w.p, m)
    minimize!(m.positions, w, GrabState(), 100; motion)
    _check_edge_strain(m, w)
    return bench_result(b, m, w)
end

function under_brush(p, path, radius = BRUSH_RADIUS)
    a=first(path)
    for b in path
        d=b-a
        t=clamp(sum((p-a) .* d)/max(sum(abs2, d), eps(Float64)), 0.0, 1.0)
        sum(abs2, p-a-t*d)<=radius^2 && return true
        a=b
    end
    return false
end

# Follow the stroke over a neighbourhood comparable to the brush radius.
# A single short segment is too sensitive to pointer jitter at a crossing.
# Taking a chord on either side of the closest sample also handles a long
# straight stroke recorded as just its two endpoints.
function follows_stroke(a, b, path)
    mid=(a+b)/2
    nearest=argmin(i->sum(abs2, mid-path[i]), eachindex(path))
    p=path[nearest]
    lo=hi=nearest
    while lo>1 && sum(abs2, path[lo]-p)<BRUSH_RADIUS^2
        lo-=1
    end
    while hi<length(path) && sum(abs2, path[hi]-p)<BRUSH_RADIUS^2
        hi+=1
    end
    tangent=path[hi]-path[lo]
    if sum(abs2, tangent)<0.006^2
        # At a reversal use the longer leg. A dab has no preferred axis.
        u, v=path[hi]-p, p-path[lo]
        tangent=sum(abs2, u)>sum(abs2, v) ? u : v
    end
    sum(abs2, tangent)<0.006^2 && return true
    edge=b-a
    return sum(tangent .* edge)^2>=cospi(1/8)^2*sum(abs2, tangent)*sum(abs2, edge)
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

# A closed hand may span many short hinge segments. Do not mistake
# an old, weak signed bias or an imprint on the reverse side for a pass.
has_pressure(theta, rest) = sign(theta)*rest>=pi/2-deg2rad(4.0)

# The client shows the same test as auto-release, per material segment.
function ridge(b)
    segments=@NamedTuple{a::NTuple{2, Float64}, b::NTuple{2, Float64}, pressed::Bool}[]
    (isnothing(b.held) || b.held.progress<1) && return segments
    m=b.mesh
    x=m.positions
    for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        theta=dihedral_angle(x[i], x[j], x[k], x[l])
        abs(theta)>pi/2 || continue
        push!(segments,
            (; a = Tuple(m.rest_uv[i]), b = Tuple(m.rest_uv[j]),
                pressed = has_pressure(theta, m.rest_angles[e])))
    end
    return segments
end

function bend_finished(b, m)
    isnothing(b.held) && return false
    b.held.progress==1 || return false
    sharp=false
    x=b.mesh.positions
    for (e, (i, j, k, l)) in pairs(b.mesh.hinge_edges)
        theta=dihedral_angle(x[i], x[j], x[k], x[l])
        abs(theta)>pi/2 || continue
        sharp=true
        has_pressure(theta, m.rest_angles[e]) || return false
    end
    return sharp
end

# Trail starts are zero-based on the wire. Views share one sample budget.
function brush_trails(op)
    trails=typeof(view(op.path, 1:1))[]
    first=1
    for stop in op.breaks
        push!(trails, view(op.path, first:stop))
        first=stop+1
    end
    push!(trails, view(op.path, first:length(op.path)))
    return trails
end
function sweep(b, op)
    if isnothing(b.held) && (op.auto_release || !isempty(op.breaks))
        throw(ArgumentError("Hold the paper before continuing this bend."))
    end
    trails=brush_trails(op)
    m=op.refine ? refined_pressure_mesh(b, op.path) : deepcopy(b.mesh)
    for at in op.path
        bench_node(m, at)
    end
    w=ShellWork(m, b)
    x=m.positions
    # Lower the platen only over swept material. Elsewhere retain at most
    # the closing hand's load, and never turn a light grab into a full fold.
    height=maximum(last, x)
    clearance=b.held isa PointGrip ? POINT_CEILING : EDGE_CEILING
    top=isnothing(b.held) ? Inf :
        b.held.progress==1 ? clearance : max(clearance, height)
    # At the rim only one material surface meets the table. Press its
    # midsurface towards the table and retain self-contact.
    # On a tightly closed grip the ridge may be flush with the
    # table. Preload the two equal penalty springs in series by 0.4 N.
    tip=b.held isa PointGrip ||
        (op.directional && b.held isa EdgeGrip && b.held.progress==1)
    stop=tip ? -2*0.4/TABLE_K : 0.2CONTACT_GAP
    affected=map(p->any(path->under_brush(p, path), trails), m.rest_uv)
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
        any(
            path->under_brush(mid, path) &&
                  (!op.directional || follows_stroke(m.rest_uv[i], m.rest_uv[j], path)),
            trails) || continue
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
    return measure_sheet(
        b.scores, b.anchors, m, true, w, b.held; back = b.back, bonds = b.bonds)
end
