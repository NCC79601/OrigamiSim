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

flex_sheet(::Nothing) = create_rect_mesh(paper_spec(:a4); nx = 14, ny = 20)
# Bound the smallest child altitude at this time step. Subdividing a
# narrow panel too finely can excite unstable high-frequency modes.
const BEND_MIN_ALTITUDE = 0.005

function _min_altitude(mesh)
    uv = mesh.rest_uv
    return minimum(mesh.triangles) do (a, b, c)
        x, y = uv[b] - uv[a], uv[c] - uv[a]
        longest = sqrt(max(sum(abs2, x), sum(abs2, y), sum(abs2, x - y)))
        _cross2(x, y) / longest
    end
end

function flex_sheet(c::Crease)
    coarse = solve(c).mesh
    # Five segments guarantee the 75 mm support contains a full triangle
    # even along the A4 diagonal. Keep narrower folds available for display.
    n = clamp(floor(Int, _min_altitude(coarse) / BEND_MIN_ALTITUDE), 5, 12)
    return _subdivide(coarse, n)
end

const BEND_MATERIAL = MaterialParams(; bending_thickness = 2e-4)

struct BendState
    mesh::SheetMesh
    pdata::PhysicsData
    solver::SolverParams
    vertex::Int
    origin::SVector{3, Float64}
end

# Both interaction hints and the solver guard use the same material-space test.
function bend_issue(c::Pattern, mesh)
    c isa Waterbomb && !iszero(c.closure) && return "Open the base to bend a single layer."
    _min_altitude(mesh) >= BEND_MIN_ALTITUDE - eps(paper_spec(:a4).height) && return nothing
    if c isa Waterbomb && c.horizontal !== nothing
        return "Crossings too close for Bend. Relink C or move A farther."
    end
    return "Crease too close to a corner or edge for Bend."
end

"""
    start_bend(c, at, pins = ())

Prepare a transient XPBD grab near A4 material point `at` (m), preserving
the unloaded crease shape and storing the initial position of the grabbed node.
"""
function start_bend(c::Union{Nothing, Crease, Waterbomb}, at::PointUV, pins = ())
    spec = paper_spec(:a4)
    (0 <= at[1] <= spec.width && 0 <= at[2] <= spec.height) ||
        throw(ArgumentError("grab outside the A4 sheet"))
    mesh = flex_sheet(c)
    uv = mesh.rest_uv
    # Uniform subdivision preserves aspect ratios. Do not integrate a sliver
    # that needs a smaller time step or a different meshing strategy.
    issue = bend_issue(c, mesh)
    issue === nothing || throw(ArgumentError(issue))
    vertex = argmin(i -> sum(abs2, uv[i] - at), eachindex(uv))
    if isempty(pins)
        far = argmax(p -> sum(abs2, p - at), uv)
        # Preserve the original clamp for documents with no explicit supports.
        for i in eachindex(uv)
            mesh.pinned[i] = sum(abs2, uv[i] - far) <= 0.075^2
        end
    else
        for p in pins
            mesh.pinned[argmin(i -> sum(abs2, uv[i] - p), eachindex(uv))] = true
        end
        mesh.pinned[vertex] && throw(ArgumentError("Grab away from the pin."))
    end
    # Use the physical thickness for both inertia and stiffness. The visual
    # thickness and zero-load analytic preview do not control wave speeds.
    pdata = build_physics_data(mesh, BEND_MATERIAL)
    # Coarser narrow-panel grids need more sweeps to resolve strain. Spend
    # the work saved on triangles on smaller steps, fixed for this gesture.
    substeps = clamp(cld(24 * 432, length(mesh.triangles)), 24, 96)
    solver = SolverParams(; substeps, damping = 10.0, grab_stiffness = 8.0)
    return BendState(mesh, pdata, solver, vertex, mesh.positions[vertex])
end

"""
    bend_step!(state, delta)

Advance one fixed frame toward a world-space displacement from the initial
grab point in meters. Return the current maximum elastic residual in newtons.
"""
function bend_step!(state::BendState, delta::SVector{3, Float64})
    grab = GrabState(true, state.vertex, state.origin + delta, state.solver.grab_stiffness)
    return _bend_frame!(state, grab)
end

"""Advance one frame without the grab spring and return the residual in newtons."""
function release_step!(state::BendState)
    return _bend_frame!(state, GrabState())
end

# A local blow-up on a sliver can leave the total area nearly unchanged.
# Reject failed numerical states before serialization. The session discards
# this transient state and keeps the last committed document intact.
function _bend_frame!(state, grab)
    mesh = state.mesh
    residual = xpbd_step!(mesh, state.pdata, state.solver; grab)
    (isfinite(residual) && all(v -> all(isfinite, v), mesh.velocities)) ||
        throw(ArgumentError("non-finite bend state"))
    uv, x = mesh.rest_uv, mesh.positions
    for (a, b, c) in mesh.triangles
        for (i, j) in ((a, b), (b, c), (c, a))
            l2 = sum(abs2, uv[j] - uv[i])
            0.5^2 * l2 <= sum(abs2, x[j] - x[i]) <= 1.5^2 * l2 ||
                throw(ArgumentError("excessive local distortion during bend"))
        end
    end
    return residual
end
