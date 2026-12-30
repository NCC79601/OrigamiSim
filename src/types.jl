"""
    PaperPreset

Standard or custom rectangular paper sheet size preset.

# Values
- `SQUARE`: 200 mm × 200 mm square origami paper.
- `A4`: 210 mm × 297 mm ISO 216 A4 sheet.
- `CUSTOM`: User-specified width and height.
"""
@enum PaperPreset::UInt8 begin
    SQUARE = 1
    A4 = 2
    CUSTOM = 3
end

"""
    CreaseKind

Classification of an interior hinge edge or boundary edge in a [`SheetMesh`](@ref).

# Values
- `FLAT`: Unscored interior hinge, possibly with a pressure imprint.
- `PRESSED`: A softened, previously pressed hinge after spreading the paper.
- `MOUNTAIN`: Mountain fold crease.
- `VALLEY`: Valley fold crease.
- `BOUNDARY`: Sheet boundary or locked edge.
"""
@enum CreaseKind::UInt8 begin
    FLAT = 0
    MOUNTAIN = 1
    VALLEY = 2
    BOUNDARY = 3
    PRESSED = 4
end

"""
    PaperSpec(preset::PaperPreset, width::Real, height::Real, thickness::Real)

Immutable specification of a rectangular paper sheet's physical dimensions in meters.

# Fields
- `preset::PaperPreset`: Preset identifier (`SQUARE`, `A4`, or `CUSTOM`).
- `width::Float64`: Sheet width along the local `x` axis in meters (`> 0`).
- `height::Float64`: Sheet height along the local `y` axis in meters (`> 0`).
- `thickness::Float64`: Sheet thickness in meters (`> 0`).
"""
struct PaperSpec
    preset::PaperPreset
    width::Float64
    height::Float64
    thickness::Float64

    function PaperSpec(preset::PaperPreset, width::Real, height::Real, thickness::Real)
        w = Float64(width)
        h = Float64(height)
        t = Float64(thickness)
        (isfinite(w) && w > 0.0) ||
            throw(ArgumentError("width must be finite and positive"))
        (isfinite(h) && h > 0.0) ||
            throw(ArgumentError("height must be finite and positive"))
        (isfinite(t) && t > 0.0) ||
            throw(ArgumentError("thickness must be finite and positive"))
        return new(preset, w, h, t)
    end
end

"""
    SheetMesh

Concretely typed Struct-of-Arrays (SoA) representation of a triangulated origami sheet,
designed for cache efficiency and Enzyme.jl automatic differentiation compatibility.

# Fields
- `rest_uv::Vector{SVector{2, Float64}}`: 2D rest-state material coordinates in meters
  `(u, v) ∈ [0, W] × [0, H]` with origin at the lower-left of the front face.
- `positions::Vector{SVector{3, Float64}}`: Current 3D vertex positions in meters.
- `velocities::Vector{SVector{3, Float64}}`: Current 3D vertex velocities in meters per second.
- `triangles::Vector{NTuple{3, Int}}`: 1-based counter-clockwise triangle vertex indices.
- `hinge_edges::Vector{NTuple{4, Int}}`: Interior bending hinge quads `(v1, v2, v_opp1, v_opp2)`
  where `(v1, v2, v_opp1)` and `(v2, v1, v_opp2)` are positively oriented adjacent triangles.
- `rest_angles::Vector{Float64}`: Target dihedral rest angle in radians for each hinge edge.
- `crease_kinds::Vector{CreaseKind}`: Crease classification for each hinge edge.
- `pinned::BitVector`: Per-vertex flag indicating whether the vertex position is pinned.
"""
struct SheetMesh
    rest_uv::Vector{SVector{2, Float64}}
    positions::Vector{SVector{3, Float64}}
    velocities::Vector{SVector{3, Float64}}
    triangles::Vector{NTuple{3, Int}}
    hinge_edges::Vector{NTuple{4, Int}}
    rest_angles::Vector{Float64}
    crease_kinds::Vector{CreaseKind}
    pinned::BitVector
end
