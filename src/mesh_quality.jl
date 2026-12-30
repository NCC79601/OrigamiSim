# A triangle's smallest angle is opposite its shortest edge. Comparing
# its sine avoids inverse trigonometric functions and preserves angle order
# throughout the possible range [0, pi/3].
function _face_shape(uv, i, j, k)
    a, b = uv[j]-uv[i], uv[k]-uv[i]
    twice = _cross2(a, b)
    twice>0 || return (0.0, 0.0)
    u, v, w = sum(abs2, a), sum(abs2, b), sum(abs2, a-b)
    return twice/sqrt(max(u*v, v*w, w*u)), twice/sqrt(max(u, v, w))
end

function _better_diagonal(uv, i, j, k, l)
    # A positive altitude on both proposed faces also certifies convexity.
    a, h = _face_shape(uv, k, l, j)
    b, t = _face_shape(uv, l, k, i)
    min(h, t)>=ADAPT_ALTITUDE || return false
    c, u = _face_shape(uv, i, j, k)
    d, v = _face_shape(uv, j, i, l)
    # Leave equal diagonals alone, including the symmetric starter grid.
    return min(a, b)>min(c, d)+1e-12 && min(h, t)>=min(u, v)-1e-12
end

# A pass may replace either of a face's incident diagonals, never two.
# Sorted hinge order resolves competing choices independently of hash order.
function _retile_pass!(faces, hinges, m, protected)
    left = Dict{NTuple{2, Int}, Int}()
    for (f, (i, j, k)) in pairs(faces)
        left[(i, j)]=left[(j, k)]=left[(k, i)]=f
    end
    used=falses(length(faces))
    for (i, j, k, l) in hinges
        (i, j) in protected && continue
        any(v->m.pinned[v], (i, j, k, l)) && continue
        f, g=left[(i, j)], left[(j, i)]
        (used[f] || used[g]) && continue
        _better_diagonal(m.rest_uv, i, j, k, l) || continue
        faces[f]=(k, l, j)
        faces[g]=(l, k, i)
        used[f]=used[g]=true
    end
    return any(used)
end

"""
    improve_mesh(m::SheetMesh) -> SheetMesh

Improve triangle angles after registration on the table, before a new
physics workspace is built. Keep the vertices and every scored, pressed
or fixed edge. A deformed sheet or an already optimal mesh passes through.
"""
function improve_mesh(m::SheetMesh)::SheetMesh
    # Even a coplanar stack can have self-contact. Require a single
    # registered material chart, front or back up, before replacing faces.
    all(iszero, m.velocities) || return m
    width=maximum(first, m.rest_uv)
    registered(back) = all(eachindex(m.positions)) do i
        u, v=m.rest_uv[i]
        m.positions[i]==Offset3(back ? width-u : u, v, 0)
    end
    registered(false) || registered(true) || return m
    protected=Set{NTuple{2, Int}}()
    degree=zeros(Int, length(m.positions))
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) && continue
        push!(protected, (i, j))
        degree[i]+=1
        degree[j]+=1
    end
    # Removing a radial edge at a crease junction can block the next
    # independent fold, even if the replacement triangles are more regular.
    for (i, j, _, _) in m.hinge_edges
        max(degree[i], degree[j])>=3 && push!(protected, (i, j))
    end
    faces=copy(m.triangles)
    hinges=m.hinge_edges
    for _ in 1:8
        _retile_pass!(faces, hinges, m, protected) || break
        hinges=_extract_hinge_edges(faces)
    end
    hinges===m.hinge_edges && return m
    kinds=fill(FLAT, length(hinges))
    rest=zeros(length(hinges))
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        (i, j) in protected || continue
        t=searchsortedfirst(hinges, (i, j, 0, 0))
        kinds[t]=m.crease_kinds[e]
        rest[t]=m.rest_angles[e]
    end
    return SheetMesh(copy(m.rest_uv), copy(m.positions), copy(m.velocities), faces,
        hinges, rest, kinds, copy(m.pinned))
end
