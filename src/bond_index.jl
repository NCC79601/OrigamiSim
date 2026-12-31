# The projection triangles of a bond do not move in material space.
# Grid cells only reject impossible candidates. The same oriented triangle
# and clearance tests decide membership, including for degenerate slivers.
struct PatchIndex
    origin::PointUV
    bins::Matrix{Vector{Int}}
end

const PATCH_WIDTH = 0.008

function PatchIndex(patch)
    isempty(patch) && return PatchIndex(zero(PointUV), Matrix{Vector{Int}}(undef, 0, 0))
    # Pad beyond the actual material tolerance so rounding at a cell
    # boundary cannot discard an admissible closest point.
    pad=CONTACT_GAP+1e-12
    lo=reduce((a, b)->min.(a, b), patch) .- pad
    hi=reduce((a, b)->max.(a, b), patch) .+ pad
    nx, ny=floor.(Int, (hi-lo)/PATCH_WIDTH) .+ 1
    bins=[Int[] for _ in 1:nx, _ in 1:ny]
    for k in 3:3:length(patch)
        a, b, c=patch[k - 2], patch[k - 1], patch[k]
        x, y=floor.(Int, ((min.(a, b, c) .- pad)-lo)/PATCH_WIDTH) .+ 1
        u, v=floor.(Int, ((max.(a, b, c) .+ pad)-lo)/PATCH_WIDTH) .+ 1
        for j in y:v, i in x:u

            push!(bins[i, j], k)
        end
    end
    return PatchIndex(lo, bins)
end

@inline function _patch_cell(index, p)
    x, y=(p-index.origin)/PATCH_WIDTH
    bins=index.bins
    if 0<=x<size(bins, 1) && 0<=y<size(bins, 2)
        @inbounds return bins[1 + trunc(Int, x), 1 + trunc(Int, y)]
    end
    return nothing
end

@inline function _bond_witness(bond, index, p, q)
    a=_patch_cell(index[1], p)
    (isnothing(a) || isempty(a)) && return false
    b=_patch_cell(index[2], q)
    (isnothing(b) || isempty(b)) && return false
    return _bond_contains(bond.left, bond.patchA, p, a) &&
           _bond_contains(bond.right, bond.patchB, q, b)
end
