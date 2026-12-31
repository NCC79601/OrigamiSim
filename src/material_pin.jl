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
function _insert_face_pin(m, face, at; min_altitude = ADAPT_ALTITUDE)
    i, j, k=face
    uv=copy(m.rest_uv)
    n=length(uv)+1
    push!(uv, at)
    triangles=copy(m.triangles)
    triangles[something(findfirst(==(face), triangles))]=(i, j, n)
    push!(triangles, (j, k, n), (k, i, n))
    _children_safe(uv, triangles, n-1; min_altitude) || return nothing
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
    _children_safe(r.rest_uv, r.triangles, length(uv)) || return nothing
    r.positions[end]=_pin_sample(uv, m.positions, face, at)
    r.velocities[end]=_pin_sample(uv, m.velocities, face, at)
    return r
end

# The strict path also serves transient hand grips on existing recordings.
# Keep previous successful insertions, including the coplanar fan, unchanged.
const PIN_LOCAL_ALTITUDE = 0.0004
const PIN_MATERIAL_RADIUS = 0.00125
const PIN_SPATIAL_RADIUS = 0.0015

function _pin_candidates(uv, face, at)
    return ntuple(3) do q
        i, j=minmax(face[q], face[mod1(q+1, 3)])
        axis=uv[j]-uv[i]
        fraction=clamp(sum((at-uv[i]) .* axis)/sum(abs2, axis), 0.0, 1.0)
        (sum(abs2, at-(uv[i]+fraction*axis)), (i, j), fraction)
    end
end

# With p=i+t(j-i), twice the child area is tA. A minimum altitude h
# requires tA >= h times each of |ip|, |ik| and |pk|. The first two
# give a feasibility test and a linear bound. Rationalise the positive
# root of the last squared inequality to avoid cancellation.
function _pin_fraction(edge, side)
    h=PIN_LOCAL_ALTITUDE+1e-12
    a=abs(_cross2(edge, side))
    b=a^2-h^2*sum(abs2, edge)
    b>0 || return Inf
    r=sum(abs2, side)
    c=h*sum(edge .* side)
    return max(h*sqrt(r)/a, h*r/(sqrt(c^2+b*r)+c))
end

function _pin_interval(m, face, i, j)
    uv=m.rest_uv
    axis=uv[j]-uv[i]
    lo, hi=0.0, 1.0
    e=searchsortedfirst(m.hinge_edges, (i, j, 0, 0))
    opposite=e<=length(m.hinge_edges) && m.hinge_edges[e][1:2]==(i, j) ?
             m.hinge_edges[e][3:4] : face
    for k in opposite
        k in (i, j) && continue
        lo=max(lo, _pin_fraction(axis, uv[k]-uv[i]))
        hi=min(hi, 1-_pin_fraction(-axis, uv[k]-uv[j]))
    end
    return lo, hi
end

# Bound displacement in both material and deformed space. Only the
# picked triangle's own edges and corners are candidates, even in a stack.
function _near_pin(m, face, at, candidates)
    uv=m.rest_uv
    position=_pin_sample(uv, m.positions, face, at)
    choices=Vector{eltype(candidates)}()
    if length(uv)<DENSE_LIMIT
        for (d, (i, j), t) in candidates
            d<=PIN_MATERIAL_RADIUS^2 || continue
            lo, hi=_pin_interval(m, face, i, j)
            lo<=hi || continue
            u=clamp(t, lo, hi)
            p=uv[i]+u*(uv[j]-uv[i])
            push!(choices, (sum(abs2, p-at), (i, j), u))
        end
    end
    for i in face
        push!(choices, (sum(abs2, at-uv[i]), (i, i), 0.0))
    end
    for (d, (i, j), t) in sort!(choices)
        d<=PIN_MATERIAL_RADIUS^2 || break
        x=m.positions[i]+t*(m.positions[j]-m.positions[i])
        sum(abs2, x-position)<=PIN_SPATIAL_RADIUS^2 || continue
        i==j && return deepcopy(m), i
        r=_adapt_edges(m, ContactData(m).edges, Dict((i, j)=>t);
            limit = DENSE_LIMIT, min_altitude = PIN_LOCAL_ALTITUDE)
        isnothing(r) || return r, length(r.rest_uv)
    end
    throw(ArgumentError("No safe pin site nearby. Select a mesh vertex or move the point."))
end

function _pin_site(b, at, nearby)
    m=b.mesh
    uv=m.rest_uv
    v=bench_node(m, at)
    sum(abs2, uv[v]-at)<=PIN_EPSILON^2 && return deepcopy(m), v
    face=_hit_face(m, at)
    candidates=_pin_candidates(uv, face, at)
    d, edge, t=minimum(candidates)
    out=nothing
    if length(uv)<DENSE_LIMIT
        if d<=PIN_EPSILON^2
            out=_adapt_edges(m, ContactData(m).edges, Dict(edge=>t); limit = DENSE_LIMIT)
        else
            out=_insert_face_pin(m, face, at)
            if isnothing(out) && 0<t<1
                out=_pin_across_edge(m, face, at, edge, t)
            end
            if isnothing(out) && nearby
                out=_insert_face_pin(m, face, at; min_altitude = PIN_LOCAL_ALTITUDE)
            end
        end
    elseif !nearby
        throw(ArgumentError("A new pin would exceed the mesh budget."))
    end
    if isnothing(out)
        nearby ||
            throw(ArgumentError("Pin too close to an edge or corner. Move it slightly or onto the edge."))
        out, v=_near_pin(m, face, at, candidates)
    else
        v=length(out.rest_uv)
    end
    apply_anchors!(out, b.anchors)
    return out, v
end

"""Sample the picked material point with the original strict hand-grip policy."""
function pin_mesh(b, at::PointUV)::SheetMesh
    return first(_pin_site(b, at, false))
end

function _point_anchor(b, at)
    m, i=_pin_site(b, at, true)
    actual=m.rest_uv[i]
    if sum(abs2, actual-at)>PIN_EPSILON^2 && any(t->!t.panel && t.at==actual, b.anchors)
        throw(ArgumentError("That point is already pinned. Select its marker to release it."))
    end
    return m, Anchor(actual, false, PointUV[], false, at)
end
