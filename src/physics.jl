"""
    MaterialParams(; youngs_modulus = 4.0e9, poisson = 0.3, density = 800.0,
                   bending_thickness = 1.0e-4, crease_stiffness_scale = 0.05)

Physical elastic and inertial parameters for a paper sheet in SI units.

# Fields
- `youngs_modulus::Float64`: Young's modulus `E` in pascals (`> 0`).
- `poisson::Float64`: Poisson's ratio `ν` (dimensionless, `0 <= ν < 0.5`).
- `density::Float64`: Bulk paper density `ρ` in `kg/m³` (`> 0`).
- `bending_thickness::Float64`: Physical paper bending thickness `h_bend` in meters (`> 0`),
  distinct from visual/contact `PaperSpec.thickness`.
- `crease_stiffness_scale::Float64`: Dimensionless bending stiffness multiplier (`> 0`)
  applied to `MOUNTAIN` and `VALLEY` crease hinges.

Throws an `ArgumentError` if any parameter is non-finite or outside its valid domain.
"""
Base.@kwdef struct MaterialParams
    youngs_modulus::Float64 = 4.0e9
    poisson::Float64 = 0.3
    density::Float64 = 800.0
    bending_thickness::Float64 = 1.0e-4
    crease_stiffness_scale::Float64 = 0.05

    function MaterialParams(
            youngs_modulus::Real,
            poisson::Real,
            density::Real,
            bending_thickness::Real,
            crease_stiffness_scale::Real
    )
        e = Float64(youngs_modulus)
        nu = Float64(poisson)
        rho = Float64(density)
        hb = Float64(bending_thickness)
        cs = Float64(crease_stiffness_scale)
        (isfinite(e) && e > 0.0) ||
            throw(ArgumentError("youngs_modulus must be finite and positive"))
        (isfinite(nu) && 0.0 <= nu < 0.5) ||
            throw(ArgumentError("poisson must be finite and in [0, 0.5)"))
        (isfinite(rho) && rho > 0.0) ||
            throw(ArgumentError("density must be finite and positive"))
        (isfinite(hb) && hb > 0.0) ||
            throw(ArgumentError("bending_thickness must be finite and positive"))
        (isfinite(cs) && cs > 0.0) ||
            throw(ArgumentError("crease_stiffness_scale must be finite and positive"))
        return new(e, nu, rho, hb, cs)
    end
end

"""
    SolverParams(; dt = 1.0 / 60.0, substeps = 10, damping = 30.0, grab_stiffness = 35.0)

Time-integration and interactive guidance parameters for the substepped XPBD solver.

# Fields
- `dt::Float64`: Frame step duration in seconds (`> 0`).
- `substeps::Int`: Number of deterministic XPBD substeps per frame (`>= 1`).
- `damping::Float64`: Exponential velocity damping rate in `s⁻¹` (`>= 0`).
- `grab_stiffness::Float64`: Default soft drag spring stiffness in `N/m` (`> 0`).

Throws an `ArgumentError` if any parameter is non-finite or outside its valid domain.
"""
Base.@kwdef struct SolverParams
    dt::Float64 = 1.0 / 60.0
    substeps::Int = 10
    damping::Float64 = 30.0
    grab_stiffness::Float64 = 35.0

    function SolverParams(
            dt::Real,
            substeps::Integer,
            damping::Real,
            grab_stiffness::Real
    )
        dt_f = Float64(dt)
        sub_i = Int(substeps)
        damp_f = Float64(damping)
        grab_f = Float64(grab_stiffness)
        (isfinite(dt_f) && dt_f > 0.0) ||
            throw(ArgumentError("dt must be finite and positive"))
        sub_i >= 1 || throw(ArgumentError("substeps must be >= 1"))
        (isfinite(damp_f) && damp_f >= 0.0) ||
            throw(ArgumentError("damping must be finite and non-negative"))
        (isfinite(grab_f) && grab_f > 0.0) ||
            throw(ArgumentError("grab_stiffness must be finite and positive"))
        return new(dt_f, sub_i, damp_f, grab_f)
    end
end

"""
    GrabState(active::Bool, vertex::Int, target::SVector{3, <:Real}, stiffness::Real)
    GrabState(; active = false, vertex = 1, target = SVector(0.0, 0.0, 0.0), stiffness = 35.0)

Transient interactive soft-spring drag target attached to a single vertex.

# Fields
- `active::Bool`: Whether the grab spring is currently active.
- `vertex::Int`: 1-based vertex index (`>= 1`).
- `target::SVector{3, Float64}`: 3D world target position in meters.
- `stiffness::Float64`: Spring stiffness in `N/m` (`>= 0`).

Throws an `ArgumentError` if `vertex < 1`, any `target` component is non-finite, or
`stiffness` is non-finite or negative.
"""
struct GrabState
    active::Bool
    vertex::Int
    target::SVector{3, Float64}
    stiffness::Float64

    function GrabState(
            active::Bool,
            vertex::Integer,
            target::SVector{3, <:Real},
            stiffness::Real
    )
        v = Int(vertex)
        t = SVector{3, Float64}(Float64(target[1]), Float64(target[2]), Float64(target[3]))
        k = Float64(stiffness)
        v >= 1 || throw(ArgumentError("vertex index must be >= 1"))
        (isfinite(t[1]) && isfinite(t[2]) && isfinite(t[3])) ||
            throw(ArgumentError("target coordinates must be finite"))
        (isfinite(k) && k >= 0.0) ||
            throw(ArgumentError("stiffness must be finite and non-negative"))
        return new(active, v, t, k)
    end
end

function GrabState(;
        active::Bool = false,
        vertex::Integer = 1,
        target::SVector{3, <:Real} = SVector{3, Float64}(0.0, 0.0, 0.0),
        stiffness::Real = 35.0
)::GrabState
    return GrabState(active, vertex, target, stiffness)
end

"""
    PhysicsData

Fixed-topology, concretely typed Struct-of-Arrays (SoA) cache of precomputed elastic
operators and preallocated XPBD scratch buffers for a [`SheetMesh`](@ref).

# Fields
- `inv_mass::Vector{Float64}`: Active per-vertex inverse mass in `kg⁻¹` (`0.0` when pinned).
- `base_inv_mass::Vector{Float64}`: Unpinned per-vertex inverse mass in `kg⁻¹`.
- `triangles::Vector{NTuple{3, Int}}`: Fixed triangle connectivity `(i1, i2, i3)`.
- `rest_inv_dm::Vector{SMatrix{2, 2, Float64, 4}}`: Inverse rest edge matrix `D_m⁻¹` per
  triangle in `m⁻¹`.
- `rest_tri_area::Vector{Float64}`: Rest area `A_t` per triangle in `m²`.
- `mem_stiffness::Vector{SMatrix{3, 3, Float64, 9}}`: Integrated Voigt membrane stiffness
  `K_t` per triangle in `N·m`.
- `mem_compliance::Vector{SMatrix{3, 3, Float64, 9}}`: Membrane compliance `K_t⁻¹` per
  triangle in `(N·m)⁻¹`.
- `hinge_edges::Vector{NTuple{4, Int}}`: Fixed interior hinge quads `(v1, v2, opp1, opp2)`.
- `hinge_stiffness::Vector{Float64}`: Discrete Shells bending stiffness `k_{b,e}` in `N·m`.
- `rest_angles::Vector{Float64}`: Target rest dihedral angles `θ̄_e` in radians.
- `pinned::BitVector`: Per-vertex pin flags synchronized from `SheetMesh`.
- `pin_targets::Vector{SVector{3, Float64}}`: Fixed 3D positions in meters for pinned vertices.
- `lambda_mem::Vector{SVector{3, Float64}}`: Preallocated membrane XPBD multipliers.
- `lambda_bend::Vector{Float64}`: Preallocated bending XPBD multipliers.
- `prev_positions::Vector{SVector{3, Float64}}`: Preallocated substep previous positions.
- `residual_buf::Vector{SVector{3, Float64}}`: Preallocated residual buffer for
  [`max_residual_norm`](@ref).
"""
struct PhysicsData
    inv_mass::Vector{Float64}
    base_inv_mass::Vector{Float64}
    triangles::Vector{NTuple{3, Int}}
    rest_inv_dm::Vector{SMatrix{2, 2, Float64, 4}}
    rest_tri_area::Vector{Float64}
    mem_stiffness::Vector{SMatrix{3, 3, Float64, 9}}
    mem_compliance::Vector{SMatrix{3, 3, Float64, 9}}
    hinge_edges::Vector{NTuple{4, Int}}
    hinge_stiffness::Vector{Float64}
    rest_angles::Vector{Float64}
    pinned::BitVector
    pin_targets::Vector{SVector{3, Float64}}
    lambda_mem::Vector{SVector{3, Float64}}
    lambda_bend::Vector{Float64}
    prev_positions::Vector{SVector{3, Float64}}
    residual_buf::Vector{SVector{3, Float64}}
end

@inline function _dot3(a::SVector{3, T}, b::SVector{3, T}) where {T <: Real}
    return a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
end

@inline function _cross3(a::SVector{3, T}, b::SVector{3, T}) where {T <: Real}
    return SVector{3, T}(
        a[2] * b[3] - a[3] * b[2],
        a[3] * b[1] - a[1] * b[3],
        a[1] * b[2] - a[2] * b[1]
    )
end

"""
    build_physics_data(
        mesh::SheetMesh,
        mat::MaterialParams = MaterialParams();
        hinge_stiffness_scales::Union{Nothing, AbstractVector{Float64}} = nothing
    ) -> PhysicsData

Precompute fixed-topology CST membrane stiffness/compliance matrices, Discrete Shells hinge
bending stiffnesses, lumped vertex inverse masses, and scratch buffers from `mesh` and `mat`.

When `hinge_stiffness_scales` is `nothing`, `MOUNTAIN`, `VALLEY` and `PRESSED` hinges use
`mat.crease_stiffness_scale` and other hinges use `1.0`. When provided, each `MOUNTAIN`,
`VALLEY`, `PRESSED`, or `FLAT` hinge `e` uses `hinge_stiffness_scales[e]` (must be finite and positive
with length matching `mesh.hinge_edges`).

Throws an `ArgumentError` if `mesh` or `hinge_stiffness_scales` array dimensions are
inconsistent, if any stiffness scale is non-finite or non-positive, or if any rest triangle
or hinge triangle is degenerate (non-positive rest area).
"""
function build_physics_data(
        mesh::SheetMesh,
        mat::MaterialParams = MaterialParams();
        hinge_stiffness_scales::Union{Nothing, AbstractVector{Float64}} = nothing
)::PhysicsData
    n_verts = length(mesh.rest_uv)
    (length(mesh.positions) == n_verts &&
     length(mesh.velocities) == n_verts &&
     length(mesh.pinned) == n_verts) ||
        throw(ArgumentError("mesh vertex array lengths are inconsistent"))

    n_hinges = length(mesh.hinge_edges)
    (length(mesh.rest_angles) == n_hinges && length(mesh.crease_kinds) == n_hinges) ||
        throw(ArgumentError("mesh hinge array lengths are inconsistent"))

    if hinge_stiffness_scales !== nothing
        length(hinge_stiffness_scales) == n_hinges ||
            throw(ArgumentError("hinge_stiffness_scales length must match hinge_edges"))
        @inbounds for e in 1:n_hinges
            s = hinge_stiffness_scales[e]
            (isfinite(s) && s > 0.0) ||
                throw(ArgumentError("hinge_stiffness_scales must be finite and positive"))
        end
    end

    n_tris = length(mesh.triangles)
    rest_uv = mesh.rest_uv
    triangles = copy(mesh.triangles)

    rest_inv_dm = Vector{SMatrix{2, 2, Float64, 4}}(undef, n_tris)
    rest_tri_area = Vector{Float64}(undef, n_tris)
    mem_stiffness = Vector{SMatrix{3, 3, Float64, 9}}(undef, n_tris)
    mem_compliance = Vector{SMatrix{3, 3, Float64, 9}}(undef, n_tris)
    mass = zeros(Float64, n_verts)

    E = mat.youngs_modulus
    nu = mat.poisson
    rho = mat.density
    hb = mat.bending_thickness
    one_minus_nu2 = 1.0 - nu * nu
    shear_coeff = 0.5 * (1.0 - nu)
    iso_k_scale = hb * E / one_minus_nu2
    iso_c_scale = inv(hb * E)
    area_density = rho * hb

    for t in 1:n_tris
        i1, i2, i3 = triangles[t]
        u1 = rest_uv[i1]
        u2 = rest_uv[i2]
        u3 = rest_uv[i3]
        d1 = u2 - u1
        d2 = u3 - u1
        det_dm = d1[1] * d2[2] - d1[2] * d2[1]
        det_dm > 0.0 ||
            throw(ArgumentError("degenerate or inverted rest triangle at index $t"))

        area = 0.5 * det_dm
        rest_tri_area[t] = area
        inv_det = inv(det_dm)
        rest_inv_dm[t] = SMatrix{2, 2, Float64, 4}(
            d2[2] * inv_det,
            -d1[2] * inv_det,
            -d2[1] * inv_det,
            d1[1] * inv_det
        )

        k_fac = area * iso_k_scale
        mem_stiffness[t] = SMatrix{3, 3, Float64, 9}(
            k_fac, k_fac * nu, 0.0,
            k_fac * nu, k_fac, 0.0,
            0.0, 0.0, k_fac * shear_coeff
        )

        c_fac = iso_c_scale / area
        mem_compliance[t] = SMatrix{3, 3, Float64, 9}(
            c_fac, -c_fac * nu, 0.0,
            -c_fac * nu, c_fac, 0.0,
            0.0, 0.0, 2.0 * (1.0 + nu) * c_fac
        )

        m_third = (area_density * area) / 3.0
        mass[i1] += m_third
        mass[i2] += m_third
        mass[i3] += m_third
    end

    base_inv_mass = Vector{Float64}(undef, n_verts)
    inv_mass = Vector{Float64}(undef, n_verts)
    pinned = copy(mesh.pinned)
    pin_targets = copy(mesh.positions)
    @inbounds for i in 1:n_verts
        w = mass[i] > 0.0 ? inv(mass[i]) : 0.0
        base_inv_mass[i] = w
        inv_mass[i] = pinned[i] ? 0.0 : w
    end

    hinge_edges = copy(mesh.hinge_edges)
    hinge_stiffness = Vector{Float64}(undef, n_hinges)
    rest_angles = copy(mesh.rest_angles)
    flexural_D = E * (hb * hb * hb) / (12.0 * one_minus_nu2)

    for e in 1:n_hinges
        v1, v2, opp1, opp2 = hinge_edges[e]
        u1 = rest_uv[v1]
        u2 = rest_uv[v2]
        uo1 = rest_uv[opp1]
        uo2 = rest_uv[opp2]
        e0 = u2 - u1
        len2 = e0[1] * e0[1] + e0[2] * e0[2]
        d1b = uo1 - u1
        d2b = uo2 - u2
        a1 = 0.5 * abs(e0[1] * d1b[2] - e0[2] * d1b[1])
        a2 = 0.5 * abs((-e0[1]) * d2b[2] - (-e0[2]) * d2b[1])
        (a1 + a2) > 0.0 ||
            throw(ArgumentError("degenerate rest hinge triangles at index $e"))

        kind = mesh.crease_kinds[e]
        if hinge_stiffness_scales === nothing
            scale_e = (kind === MOUNTAIN || kind === VALLEY || kind === PRESSED) ?
                      mat.crease_stiffness_scale :
                      1.0
        else
            scale_e = (kind === MOUNTAIN || kind === VALLEY || kind === PRESSED ||
                       kind === FLAT) ?
                      hinge_stiffness_scales[e] : 1.0
        end
        hinge_stiffness[e] = flexural_D * scale_e * 3.0 * len2 / (a1 + a2)
    end

    zero3 = SVector{3, Float64}(0.0, 0.0, 0.0)
    lambda_mem = fill(zero3, n_tris)
    lambda_bend = zeros(Float64, n_hinges)
    prev_positions = copy(mesh.positions)
    residual_buf = fill(zero3, n_verts)

    return PhysicsData(
        inv_mass,
        base_inv_mass,
        triangles,
        rest_inv_dm,
        rest_tri_area,
        mem_stiffness,
        mem_compliance,
        hinge_edges,
        hinge_stiffness,
        rest_angles,
        pinned,
        pin_targets,
        lambda_mem,
        lambda_bend,
        prev_positions,
        residual_buf
    )
end

"""
    sync_pins!(pdata::PhysicsData, mesh::SheetMesh) -> Nothing

Synchronize `pdata.pinned`, `pdata.inv_mass`, and `pdata.pin_targets` in-place from
`mesh.pinned` and `mesh.positions` in `O(V)` time with zero allocations.

Throws a `DimensionMismatch` if `mesh` vertex counts do not match `pdata`.
"""
function sync_pins!(pdata::PhysicsData, mesh::SheetMesh)::Nothing
    n = length(pdata.pinned)
    (length(mesh.pinned) == n && length(mesh.positions) == n) ||
        throw(DimensionMismatch("mesh vertex count does not match PhysicsData"))
    @inbounds for i in 1:n
        p = mesh.pinned[i]
        pdata.pinned[i] = p
        pdata.inv_mass[i] = p ? 0.0 : pdata.base_inv_mass[i]
        pdata.pin_targets[i] = mesh.positions[i]
    end
    return nothing
end

include("elasticity.jl")
