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
end
struct PointGrip
    at::PointUV
    target::PointUV
    progress::Float64
end
struct Unfold end
struct Flip end
struct Sweep
    path::Vector{PointUV}
    release::Bool
end
Sweep(path) = Sweep(path, false)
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
end
Anchor(at, panel) = Anchor(at, panel, PointUV[])
struct Pull
    at::PointUV
    path::Vector{Offset3}
end
struct Press end
struct Settle end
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
end
const HandAction = Union{
    Score, Mark, Anchor, Pull, Press, Settle, EdgeGrip, PointGrip, Sweep, Unfold, Flip}
