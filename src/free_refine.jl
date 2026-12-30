# Limit each gesture to a small patch. The 30 mm cutoff keeps long coarse
# edges eligible but leaves short segments of previously refined bends alone.
const FREE_EDGE = 0.030
const FREE_SPLITS = 8

function _hit_face(m, at)
    for tri in m.triangles
        in_panel(map(i->m.rest_uv[i], tri), at) && return tri
    end
    throw(ArgumentError("Point outside the paper"))
end

# Rim edges have no hinge. A second case that merits a direct sample
# is the transition from a fixed corner to a distant free one. Insert a
# midpoint on the hit triangle, subject to the regular altitude check.
function _sample_pickup(m, at, v)
    uv=m.rest_uv
    length(uv)>=_auto_limit(m) && return m
    extent=PointUV(maximum(first, uv), maximum(last, uv))
    radius=0.01
    near_rim=min(minimum(at), minimum(extent-at))<=radius
    near_rim || m.pinned[v] || return m
    tri=_hit_face(m, at)
    nearest=m.pinned[v] ?
            minimum(i->m.pinned[i] ? Inf : sum(abs2, uv[i]-at), tri) :
            sum(abs2, uv[v]-at)
    chosen=nothing
    for q in 1:3
        i, j=tri[q], tri[mod1(q+1, 3)]
        a, b=uv[i], uv[j]
        d=sum(abs2, (a+b)/2-at)
        d<nearest || continue
        rim=near_rim && d<radius^2 &&
            any(k->a[k]==b[k] && (a[k]==0.0 || a[k]==extent[k]), 1:2)
        transition=m.pinned[v] && m.pinned[i]!=m.pinned[j]
        rim || transition || continue
        sum(abs2, a-b)>(transition ? FREE_EDGE/2 : FREE_EDGE)^2 || continue
        nearest=d
        chosen=minmax(i, j)
    end
    isnothing(chosen) && return m
    return something(_adapt_edges(m, ContactData(m).edges, Dict(chosen=>0.5); limit = _auto_limit(m)), m)
end

# Point restraints are discrete, whereas clamps cover a material polygon.
# Interpolating the two endpoint flags would turn two pins into a clamp.
function _private_patch(b, m)
    m===b.mesh && return deepcopy(m)
    apply_anchors!(m, b.anchors)
    return m
end

function refined_pull_mesh(b, at, others = PointUV[]; quality = false)
    points=PointUV[at]
    append!(points, others)
    m=b.mesh
    for point in points
        m=_sample_pickup(m, point, bench_node(m, point))
    end
    # A grip on an existing fold must preserve the edge registration
    # of its two sides. Use staggered samples only away from that fold.
    if quality
        for (e, (i, j, _, _)) in pairs(m.hinge_edges)
            m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) && continue
            edge=(m.rest_uv[i], m.rest_uv[j])
            if any(p->_mesh_distance2(p, edge)<=(FREE_EDGE/2)^2, points)
                return _refine_grip(b, m, points)
            end
        end
    end
    return _refine_grip(b, m, points; quality)
end

function _refine_grip(b, m, points; quality = false)
    cap = FREE_SPLITS-(length(m.rest_uv)-length(b.mesh.rest_uv))
    function weight(i, j, k, l)
        mid = (m.rest_uv[i]+m.rest_uv[j])/2
        r2 = minimum(at->sum(abs2, mid-at), points)
        r2<0.04^2 || return 0.0
        quality && !_pressure_shape(m.rest_uv, i, j, k, l, _split_fraction(i, j, true)) &&
            return 0.0
        x = m.positions
        angle = abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        # Include flat paper near the finger. A bent hinge has priority
        # over a flat one of equal length at the same material distance.
        return (1+angle)/(1+r2/0.015^2)
    end
    quality && return _private_patch(b, _split_long_hinges(
        m, weight, 0.020, cap; quality, limit = DENSE_LIMIT))
    return _private_patch(b, _split_long_hinges(m, weight, FREE_EDGE, cap))
end

# Keep a held grip's support mask and contact footprint fixed through
# release. On free paper only the measured bend under the tool is refined.
function refined_pressure_mesh(b, path = nothing)
    m = b.mesh
    isnothing(b.held) || return deepcopy(m)
    function weight(i, j, k, l)
        x=m.positions
        angle=abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        angle>deg2rad(20.0) || return 0.0
        isnothing(path) || under_brush((m.rest_uv[i]+m.rest_uv[j])/2, path) || return 0.0
        return angle
    end
    return _private_patch(b, _split_long_hinges(m, weight, FREE_EDGE, FREE_SPLITS))
end

# The renderer supplies the first visible material hit. Never search in
# world coordinates or transfer the grasp to a different part of the stack.
function _check_pull_hit(b, at)
    m=b.mesh
    any(m.pinned) || return nothing
    # A clicked Float32 mesh vertex can be a few nanometres away from
    # its original material coordinate on the Float64 sheet.
    tol=5e-8
    for a in b.anchors
        fixed = a.panel ?
                all(i->_pattern_distance(_panel_side(a.region, i), at)>=-tol, eachindex(a.region)) :
                sum(abs2, at-a.at)<=tol^2
        fixed && throw(ArgumentError("That point is fixed. Pull a free part of the paper."))
    end
    # A patch with all corners fixed cannot be freed by inserting points.
    for tri in m.triangles
        all(i->m.pinned[i], tri) || continue
        in_panel(map(i->m.rest_uv[i], tri), at) &&
            throw(ArgumentError("This face is fixed. Release a support first."))
    end
    return nothing
end

function _pull_vertex(m, at)
    uv=m.rest_uv
    best=Inf
    vertex=0
    tri=_hit_face(m, at)
    # Only candidates on the hit face are eligible. On a shared edge
    # choose an endpoint, never the third corner of the adjacent face.
    for q in 1:3
        i=tri[q]
        m.pinned[i] && continue
        j, k=tri[mod1(q+1, 3)], tri[mod1(q+2, 3)]
        _cross2(uv[k]-uv[j], at-uv[j])>0 || continue
        d=sum(abs2, at-uv[i])
        if d<best || (d==best && i<vertex)
            best, vertex=d, i
        end
    end
    iszero(vertex) && throw(ArgumentError("This face is fixed. Pull inside a free face."))
    return vertex
end
