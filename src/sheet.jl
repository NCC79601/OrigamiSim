"""
    paper_spec(preset::Symbol; scale::Real = 1.0, thickness::Real = 0.0005) -> PaperSpec

Construct a [`PaperSpec`](@ref) from a named paper preset.

Supported presets:
- `:square`: `0.200 × 0.200` m (`SQUARE`).
- `:a4`: `0.210 × 0.297` m (`A4`).

Both `width` and `height` are multiplied by `scale`. Throws an `ArgumentError` if
`preset` is unrecognized or if `scale` or `thickness` is not finite and positive.
"""
function paper_spec(preset::Symbol; scale::Real = 1.0, thickness::Real = 0.0005)::PaperSpec
    s = Float64(scale)
    (isfinite(s) && s > 0.0) || throw(ArgumentError("scale must be finite and positive"))
    if preset === :square
        return PaperSpec(SQUARE, 0.200 * s, 0.200 * s, thickness)
    elseif preset === :a4
        return PaperSpec(A4, 0.210 * s, 0.297 * s, thickness)
    else
        throw(ArgumentError("unsupported paper preset: $(repr(preset)); expected :square or :a4"))
    end
end

"""
    paper_spec(width::Real, height::Real; thickness::Real = 0.0005) -> PaperSpec

Construct a `CUSTOM` [`PaperSpec`](@ref) with explicit `width`, `height`, and `thickness`
in meters. Throws an `ArgumentError` if any dimension is not finite and positive.
"""
function paper_spec(width::Real, height::Real; thickness::Real = 0.0005)::PaperSpec
    return PaperSpec(CUSTOM, width, height, thickness)
end

"""
    _extract_hinge_edges(triangles::Vector{NTuple{3, Int}}) -> Vector{NTuple{4, Int}}

Extract all unique interior bending hinge quads `(v1, v2, v_opp1, v_opp2)` from a
consistently oriented manifold triangle list, sorted canonically by `(v1, v2)`.
"""
function _extract_hinge_edges(triangles::Vector{NTuple{3, Int}})::Vector{NTuple{4, Int}}
    # Map canonical undirected edge (min, max) => (opposite_vertex, is_forward_half_edge)
    half_edges = Dict{NTuple{2, Int}, Tuple{Int, Bool}}()
    hinges = Vector{NTuple{4, Int}}()
    sizehint!(hinges, length(triangles))

    @inbounds for (i, j, k) in triangles
        for (u, v, opp) in ((i, j, k), (j, k, i), (k, i, j))
            forward = u < v
            key = forward ? (u, v) : (v, u)
            existing = get(half_edges, key, (0, false))
            if existing[1] == 0
                half_edges[key] = (opp, forward)
            else
                opp_other, other_forward = existing
                if forward && !other_forward
                    push!(hinges, (key[1], key[2], opp, opp_other))
                elseif !forward && other_forward
                    push!(hinges, (key[1], key[2], opp_other, opp))
                else
                    throw(ArgumentError("inconsistent triangle orientation on shared edge $key"))
                end
            end
        end
    end

    sort!(hinges)
    return hinges
end

"""
    create_rect_mesh(
        spec::PaperSpec;
        nx::Int = 8,
        ny::Int = 8,
        target_edge_length::Union{Nothing, Real} = nothing,
        alternating::Bool = false
    ) -> SheetMesh

Build a flat triangulated rectangular [`SheetMesh`](@ref) for `spec` subdivided into
`nx × ny` grid cells (`2 * nx * ny` counter-clockwise triangles with `+z` normals).

With `alternating=true` neighbouring cells use opposite diagonals. Even subdivision counts
then give reflection symmetry about both centre lines without adding vertices.

When `target_edge_length` is provided, `nx` and `ny` are computed automatically as
`max(1, round(Int, spec.width / target_edge_length))` and
`max(1, round(Int, spec.height / target_edge_length))`.

The lower-left corner is at the origin in the XY plane (`z = 0`), with 2D UV material
coordinates in meters `(u, v) ∈ [0, spec.width] × [0, spec.height]` (origin at the
lower-left of the front face), zero initial velocities, zero hinge rest angles, `FLAT`
crease kinds, and all vertices unpinned. Throws an `ArgumentError` if `nx < 1`, `ny < 1`,
or `target_edge_length` is not finite and positive.
"""
function create_rect_mesh(
        spec::PaperSpec;
        nx::Int = 8,
        ny::Int = 8,
        target_edge_length::Union{Nothing, Real} = nothing,
        alternating::Bool = false
)::SheetMesh
    if target_edge_length !== nothing
        tel = Float64(target_edge_length)
        (isfinite(tel) && tel > 0.0) ||
            throw(ArgumentError("target_edge_length must be finite and positive"))
        nx = max(1, round(Int, spec.width / tel))
        ny = max(1, round(Int, spec.height / tel))
    else
        (nx >= 1 && ny >= 1) ||
            throw(ArgumentError("grid subdivisions must satisfy nx >= 1 and ny >= 1"))
    end

    n_verts = (nx + 1) * (ny + 1)
    rest_uv = Vector{SVector{2, Float64}}(undef, n_verts)
    positions = Vector{SVector{3, Float64}}(undef, n_verts)
    velocities = fill(SVector{3, Float64}(0.0, 0.0, 0.0), n_verts)

    du = spec.width / Float64(nx)
    dv = spec.height / Float64(ny)

    idx = 1
    @inbounds for iy in 0:ny
        v = iy == ny ? spec.height : Float64(iy) * dv
        for ix in 0:nx
            u = ix == nx ? spec.width : Float64(ix) * du
            rest_uv[idx] = SVector{2, Float64}(u, v)
            positions[idx] = SVector{3, Float64}(u, v, 0.0)
            idx += 1
        end
    end

    n_tris = 2 * nx * ny
    triangles = Vector{NTuple{3, Int}}(undef, n_tris)
    stride = nx + 1
    t = 1
    @inbounds for iy in 0:(ny - 1)
        row0 = iy * stride
        row1 = (iy + 1) * stride
        for ix in 0:(nx - 1)
            v00 = row0 + ix + 1
            v10 = v00 + 1
            v01 = row1 + ix + 1
            v11 = v01 + 1
            if alternating && isodd(ix + iy)
                triangles[t] = (v00, v10, v01)
                triangles[t + 1] = (v10, v11, v01)
            else
                triangles[t] = (v00, v10, v11)
                triangles[t + 1] = (v00, v11, v01)
            end
            t += 2
        end
    end

    hinge_edges = _extract_hinge_edges(triangles)
    n_hinges = length(hinge_edges)
    rest_angles = zeros(Float64, n_hinges)
    crease_kinds = fill(FLAT, n_hinges)
    pinned = falses(n_verts)

    return SheetMesh(
        rest_uv,
        positions,
        velocities,
        triangles,
        hinge_edges,
        rest_angles,
        crease_kinds,
        pinned
    )
end

@inline function _triangle_area(
        p1::SVector{3, Float64},
        p2::SVector{3, Float64},
        p3::SVector{3, Float64}
)::Float64
    e1 = p2 - p1
    e2 = p3 - p1
    cx = e1[2] * e2[3] - e1[3] * e2[2]
    cy = e1[3] * e2[1] - e1[1] * e2[3]
    cz = e1[1] * e2[2] - e1[2] * e2[1]
    return 0.5 * sqrt(cx * cx + cy * cy + cz * cz)
end

"""
    sheet_area(mesh::SheetMesh) -> Float64

Compute the total 3D surface area of `mesh` in square meters by summing the areas of all
triangles using current vertex `positions`.
"""
function sheet_area(mesh::SheetMesh)::Float64
    positions = mesh.positions
    total = 0.0
    @inbounds for (i, j, k) in mesh.triangles
        total += _triangle_area(positions[i], positions[j], positions[k])
    end
    return total
end
