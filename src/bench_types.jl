# Persistent operations carry material inputs only. A BenchState is derived
# from one prefix and treated as immutable after publishing it to History.
struct Bench
    paper::Symbol
end
Bench() = Bench(:a4)
struct EdgeGrip
    at::PointUV
    target::PointUV
    progress::Float64
    alternating::Bool
end
EdgeGrip(at, target, progress) = EdgeGrip(at, target, progress, false)
struct PointGrip
    at::PointUV
    target::PointUV
    progress::Float64
end
struct Unfold
    quality::Bool
end
Unfold() = Unfold(false)
struct Flip end
struct Sweep
    path::Vector{PointUV}
    release::Bool
    refine::Bool
    directional::Bool
    auto_release::Bool
    breaks::Vector{Int}
end
function Sweep(path, release, refine, directional)
    Sweep(path, release, refine, directional, false, Int[])
end
Sweep(path, release = false) = Sweep(path, release, false, false)
struct Score
    a::PointUV
    b::PointUV
    kind::CreaseKind
    bounded::Bool
end
Score(a, b, kind) = Score(a, b, kind, false)
struct Mark
    inside::PointUV
    a::PointUV
    b::PointUV
    kind::CreaseKind
    align::Bool
end
struct Anchor
    at::PointUV
    panel::Bool
    region::Vector{PointUV}
    exact::Bool
end
Anchor(at, panel, region) = Anchor(at, panel, region, false)
Anchor(at, panel) = Anchor(at, panel, PointUV[])
struct Pull
    at::PointUV
    path::Vector{Offset3}
    refine::Bool
    others::Vector{PointUV}
end
Pull(at, path, refine = false) = Pull(at, path, refine, PointUV[])
struct Lower
    points::Vector{PointUV}
    adaptive::Bool
end
Lower(points) = Lower(points, false)
struct Press
    refine::Bool
    adaptive::Bool
end
Press(refine) = Press(refine, false)
Press() = Press(false)
struct Unpin
    raised::Bool
end
Unpin() = Unpin(false)
struct Resume end
struct Settle end
struct FaceBond
    a::PointUV
    b::PointUV
    samples::Vector{Tuple{PointUV, PointUV}}
    left::Vector{PointUV}
    right::Vector{PointUV}
    # Oriented UV triangles covering the projected overlap on each side.
    patchA::Vector{PointUV}
    patchB::Vector{PointUV}
end
struct FacePair
    a::PointUV
    b::PointUV
    split::Bool
end
struct SetAngle
    a::PointUV
    b::PointUV
    angle::Float64
end
struct BenchState
    scores::Vector{Score}
    anchors::Vector{Anchor}
    mesh::SheetMesh
    moved::Bool
    contacts::Int
    residual::Float64
    held::Union{Nothing, EdgeGrip, PointGrip}
    back::Bool
    spread::Bool
    bonds::Vector{FaceBond}
    gap::Float64
end
function BenchState(s, a, m, moved, count, r, held, back, spread)
    BenchState(s, a, m, moved, count, r, held, back, spread, FaceBond[], CONTACT_GAP)
end
const HandAction = Union{
    Score, Mark, Anchor, FacePair, SetAngle, Unpin, Pull, Lower, Press, Settle,
    EdgeGrip, PointGrip, Sweep, Unfold, Flip}
