# Subdivide each planar panel without changing its metric. A shared parent
# edge has one ordered chain of child vertices even when traversed backwards.
function _edge_chain!(chains, uv, x, a, b, n)
    i, j = minmax(a, b)
    chain = get!(chains, (i, j)) do
        indices = [i]
        for k in 1:(n - 1)
            t = k / n
            push!(uv, uv[i] + t * (uv[j] - uv[i]))
            push!(x, x[i] + t * (x[j] - x[i]))
            push!(indices, length(uv))
        end
        push!(indices, j)
    end
    return a < b ? chain : reverse(chain)
end

function _subdivide(coarse, n)
    uv = copy(coarse.rest_uv)
    x = copy(coarse.positions)
    triangles = NTuple{3, Int}[]
    chains = Dict{Tuple{Int, Int}, Vector{Int}}()
    lattice = Matrix{Int}(undef, n + 1, n + 1)
    for (a, b, c) in coarse.triangles
        lattice[:, 1] = _edge_chain!(chains, uv, x, a, b, n)
        lattice[1, :] = _edge_chain!(chains, uv, x, a, c, n)
        for (i, v) in enumerate(_edge_chain!(chains, uv, x, b, c, n))
            lattice[n + 2 - i, i] = v
        end
        for j in 1:(n - 2), i in 1:(n - j - 1)

            push!(uv, uv[a] + (i/n)*(uv[b]-uv[a]) + (j/n)*(uv[c]-uv[a]))
            push!(x, x[a] + (i/n)*(x[b]-x[a]) + (j/n)*(x[c]-x[a]))
            lattice[i + 1, j + 1] = length(uv)
        end
        for j in 1:n, i in 1:(n + 1 - j)

            u, v, w = lattice[i, j], lattice[i + 1, j], lattice[i, j + 1]
            push!(triangles, (u, v, w))
            if i + j <= n
                push!(triangles, (v, lattice[i + 1, j + 1], w))
            end
        end
    end

    hinges = _extract_hinge_edges(triangles)
    kinds = fill(FLAT, length(hinges))
    rest = zeros(length(hinges))
    for (e, (a, b, _, _)) in pairs(coarse.hinge_edges)
        coarse.crease_kinds[e] == FLAT && continue
        chain = chains[(a, b)]
        for i in 1:n
            u, v = minmax(chain[i], chain[i + 1])
            h = searchsortedfirst(hinges, (u, v, 0, 0))
            kinds[h] = coarse.crease_kinds[e]
            rest[h] = coarse.rest_angles[e]
        end
    end
    return SheetMesh(uv, x, zero(x), triangles, hinges, rest, kinds, falses(length(uv)))
end

function _min_altitude(mesh)
    uv = mesh.rest_uv
    return minimum(mesh.triangles) do (a, b, c)
        x, y = uv[b] - uv[a], uv[c] - uv[a]
        longest = sqrt(max(sum(abs2, x), sum(abs2, y), sum(abs2, x - y)))
        _cross2(x, y) / longest
    end
end
