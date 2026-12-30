# A cut has finite extent, even when its supporting line coincides with
# several consecutive mesh edges in adjacent cells.
function _within_score(s, p)
    return iszero(_pattern_distance(s, p)) && all(1:2) do k
        lo, hi = minmax(s.a[k], s.b[k])
        lo-PATTERN_ON_LINE <= p[k] <= hi+PATTERN_ON_LINE
    end
end

function _score_parameters(s, a, b)
    da, db = _pattern_distance(s, a), _pattern_distance(s, b)
    params = Float64[]
    if da*db < 0
        t = da/(da-db)
        _within_score(s, a+t*(b-a)) && push!(params, t)
    elseif iszero(da) && iszero(db)
        # Both tips may lie inside the same unmarked edge.
        u = b-a
        length_uv = sqrt(sum(abs2, u))
        for p in (s.a, s.b)
            along = sum((p-a) .* u)/length_uv
            if PATTERN_ON_LINE < along < length_uv-PATTERN_ON_LINE
                push!(params, along/length_uv)
            end
        end
        sort!(params)
    end
    return params
end

# Split each undirected edge once. The two incident triangles will traverse
# the same node chain in opposite directions, including at a T-junction.
function _score_chains!(fields, m, s)
    uv, x, v, pins = fields
    chains = Dict{Tuple{Int, Int}, Vector{Int}}()
    for (i, j) in ContactData(m).edges
        chain = [i]
        for t in _score_parameters(s, uv[i], uv[j])
            p = uv[i]+t*(uv[j]-uv[i])
            for tip in (s.a, s.b)
                maximum(abs, p-tip) <= PATTERN_ON_LINE && (p=tip)
            end
            push!(uv, p)
            push!(x, x[i]+t*(x[j]-x[i]))
            push!(v, v[i]+t*(v[j]-v[i]))
            push!(pins, pins[i] && pins[j])
            push!(chain, length(uv))
        end
        push!(chain, j)
        chains[(i, j)] = chain
    end
    return chains
end

function _score_triangle!(triangles, uv, chains, tri)
    i, j, k = tri
    sides = ((i, j, k), (j, k, i), (k, i, j))
    cuts = count(t -> length(chains[minmax(t[1], t[2])])>2, sides)
    if cuts==0
        push!(triangles, tri)
    elseif cuts==1
        # A finite tip on a shared edge also splits the triangle beyond it.
        for (a, b, c) in sides
            chain = chains[minmax(a, b)]
            length(chain)==2 && continue
            for h in 2:length(chain)
                u, v = chain[h - 1], chain[h]
                push!(triangles, a<b ? (u, v, c) : (v, u, c))
            end
        end
    else
        # Two crossed sides force the new chord p-q. Of the two diagonals
        # for the remaining quadrilateral, keep the greater minimum altitude.
        for (a, b, c) in sides
            length(chains[minmax(a, b)])==2 || continue
            p, q = chains[minmax(b, c)][2], chains[minmax(c, a)][2]
            push!(triangles, (p, c, q))
            options = (((a, b, p), (a, p, q)), ((a, b, q), (b, p, q)))
            best = argmax(ts -> _min_altitude((; rest_uv = uv, triangles = ts)), options)
            append!(triangles, best)
            return
        end
        throw(ArgumentError("Ambiguous score near a mesh vertex. Snap to that vertex."))
    end
    return
end

# A signed dihedral is invariant to reversing both the edge and the face pair.
function _inherit_memory(m, chains, hinges)
    kinds = fill(FLAT, length(hinges))
    rest = zeros(length(hinges))
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        m.crease_kinds[e] == FLAT && iszero(m.rest_angles[e]) && continue
        chain = chains[(i, j)]
        for h in 2:length(chain)
            a, b = minmax(chain[h - 1], chain[h])
            child = searchsortedfirst(hinges, (a, b, 0, 0))
            kinds[child] = m.crease_kinds[e]
            rest[child] = m.rest_angles[e]
        end
    end
    return rest, kinds
end

function _score_hinges(m, s, uv, chains, hinges)
    rest, kinds = _inherit_memory(m, chains, hinges)
    covered = 0.0
    for (e, (i, j, _, _)) in pairs(hinges)
        _within_score(s, uv[i]) && _within_score(s, uv[j]) || continue
        kinds[e]==FLAT || throw(ArgumentError("The new score overlaps an existing score."))
        kinds[e] = s.kind
        rest[e] = s.kind==VALLEY ? 0.32 : -0.32
        covered += sqrt(sum(abs2, uv[i]-uv[j]))
    end
    covered>0 && abs(covered-sqrt(sum(abs2, s.b-s.a)))<=4PATTERN_ON_LINE ||
        throw(ArgumentError("Both score endpoints must lie on mesh edges."))
    return rest, kinds
end

"""
    refine_score(m::SheetMesh, s::Score)

Insert one validated cell chord into the current piecewise-linear sheet.
Preserve old vertex indices, positions, velocities and hinge memory. Reject
slivers before constructing the solver data for the new topology.
"""
function refine_score(m::SheetMesh, s::Score)::SheetMesh
    s.kind in (MOUNTAIN, VALLEY) && s.a!=s.b ||
        throw(ArgumentError("Choose a mountain or valley between distinct points."))
    uv, x, v, pins = copy(m.rest_uv), copy(m.positions), copy(m.velocities), copy(m.pinned)
    chains = _score_chains!((uv, x, v, pins), m, s)
    length(uv)<=DENSE_LIMIT ||
        throw(ArgumentError("This score would exceed the mesh budget."))
    triangles = NTuple{3, Int}[]
    for tri in m.triangles
        _score_triangle!(triangles, uv, chains, tri)
    end
    _min_altitude((; rest_uv = uv, triangles)) >= 0.001-eps(1.0) ||
        throw(ArgumentError("Score too close to a mesh edge or vertex. Move it or align it exactly."))
    hinges = _extract_hinge_edges(triangles)
    rest, kinds = _score_hinges(m, s, uv, chains, hinges)
    return SheetMesh(uv, x, v, triangles, hinges, rest, kinds, pins)
end
