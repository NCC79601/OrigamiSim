# A UV from the wire may differ from its Float64 vertex by a few
# nanometres. This tolerance never substitutes a coarse nearest node.
const PIN_EPSILON = 5e-8

function _pin_sample(uv, values, face, at)
    i, j, k = face
    u, v, d = uv[j]-uv[i], uv[k]-uv[i], at-uv[i]
    s, t = _cross2(d, v)/_cross2(u, v), _cross2(u, d)/_cross2(u, v)
    return values[i]+s*(values[j]-values[i])+t*(values[k]-values[i])
end

# Assign unchanged edges by their material endpoints. The three new
# radial hinges inside a face have no preferred angle.
function _insert_face_pin(m, face, at)
    i, j, k=face
    uv=copy(m.rest_uv)
    n=length(uv)+1
    push!(uv, at)
    triangles=copy(m.triangles)
    triangles[something(findfirst(==(face), triangles))]=(i, j, n)
    push!(triangles, (j, k, n), (k, i, n))
    _min_altitude((; rest_uv = uv, triangles))>=ADAPT_ALTITUDE-eps(1.0) || return nothing
    hinges=_extract_hinge_edges(triangles)
    chains=Dict((a, b)=>[a, b] for (a, b, _, _) in m.hinge_edges)
    rest, kinds=_inherit_memory(m, chains, hinges)
    x=push!(copy(m.positions), _pin_sample(uv, m.positions, face, at))
    v=push!(copy(m.velocities), _pin_sample(uv, m.velocities, face, at))
    return SheetMesh(uv, x, v, triangles, hinges, rest, kinds, push!(copy(m.pinned), false))
end

# A pin just beside an unmarked diagonal can use a four-triangle fan
# if both sides are the very same affine material patch. Do not flatten
# a crease or bridge a layer boundary to avoid a sliver.
function _pin_across_edge(m, face, at, edge, t)
    i, j=edge
    e=searchsortedfirst(m.hinge_edges, (i, j, 0, 0))
    e<=length(m.hinge_edges) && m.hinge_edges[e][1:2]==edge || return nothing
    m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) || return nothing
    m.pinned[i] && m.pinned[j] && return nothing
    _, _, k, l=m.hinge_edges[e]
    p=k in face ? l : k
    uv=m.rest_uv
    for field in (m.positions, m.velocities)
        maximum(abs, _pin_sample(uv, field, face, uv[p])-field[p])<=1e-12 || return nothing
    end
    r=_adapt_edges(m, ContactData(m).edges, Dict(edge=>t); limit = DENSE_LIMIT)
    isnothing(r) && return nothing
    r.rest_uv[end]=at
    _min_altitude(r)>=ADAPT_ALTITUDE-eps(1.0) || return nothing
    r.positions[end]=_pin_sample(uv, m.positions, face, at)
    r.velocities[end]=_pin_sample(uv, m.velocities, face, at)
    return r
end

"""
    pin_mesh(b, at::PointUV) -> SheetMesh

Insert a material pickup on a private copy of the selected face, with
interpolated position and velocity. Rebind existing restraints. The caller
can then add or remove the requested point anchor on the returned mesh.
"""
function pin_mesh(b, at::PointUV)::SheetMesh
    m=b.mesh
    uv=m.rest_uv
    v=bench_node(m, at)
    sum(abs2, uv[v]-at)<=PIN_EPSILON^2 && return deepcopy(m)
    length(uv)<DENSE_LIMIT ||
        throw(ArgumentError("A new pin would exceed the mesh budget."))
    face=_hit_face(m, at)
    function candidate(q)
        i, j=minmax(face[q], face[mod1(q+1, 3)])
        axis=uv[j]-uv[i]
        fraction=clamp(sum((at-uv[i]) .* axis)/sum(abs2, axis), 0.0, 1.0)
        return (sum(abs2, at-(uv[i]+fraction*axis)), (i, j), fraction)
    end
    d, edge, t=minimum(candidate, 1:3)
    if d<=PIN_EPSILON^2
        out=_adapt_edges(m, ContactData(m).edges, Dict(edge=>t); limit = DENSE_LIMIT)
    else
        out=_insert_face_pin(m, face, at)
        if isnothing(out) && 0<t<1
            out=_pin_across_edge(m, face, at, edge, t)
        end
    end
    isnothing(out) &&
        throw(ArgumentError("Pin too close to an edge or corner. Move it slightly or onto the edge."))
    apply_anchors!(out, b.anchors)
    return out
end
