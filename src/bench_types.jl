# Persistent operations carry material inputs only. A BenchState is derived
# from one prefix and treated as immutable after publishing it to History.
struct Bench end
struct Score
    a::PointUV
    b::PointUV
    kind::CreaseKind
end
struct Anchor
    at::PointUV
    panel::Bool
end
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
end
const HandAction = Union{Score, Anchor, Pull, Press, Settle}
