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
struct Palm end
struct Reopen end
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
    requested::PointUV
end
Anchor(at, panel, region, exact) = Anchor(at, panel, region, exact, at)
Anchor(at, panel, region) = Anchor(at, panel, region, false)
Anchor(at, panel) = Anchor(at, panel, PointUV[])
struct Pull
    at::PointUV
    path::Vector{Offset3}
    refine::Bool
    others::Vector{PointUV}
    quality::Bool
    interactive::Bool
end
Pull(at, path, refine, others, quality) = Pull(at, path, refine, others, quality, false)
Pull(at, path, refine, others) = Pull(at, path, refine, others, false)
const MAX_FINGERS = 8
struct Hold
    at::PointUV
    path::Vector{Offset3}
    interactive::Bool
end
Hold(at, path) = Hold(at, path, false)
struct MoveHands
    path::Vector{Vector{Offset3}}
    touch::Symbol
    steady::Bool
    adaptive::Bool
    swept::Bool
    glide::Bool
    force_only::Bool
    narrow::Bool
    packet::Bool
    align_samples::Bool
    stack_grip::Bool
end
function MoveHands(path, touch, steady, adaptive, swept, glide,
        force_only, narrow, packet, align_samples)
    MoveHands(path, touch, steady, adaptive, swept, glide,
        force_only, narrow, packet, align_samples, false)
end
function MoveHands(path, touch, steady, adaptive, swept, glide, force_only, narrow, packet)
    MoveHands(
        path, touch, steady, adaptive, swept, glide, force_only, narrow, packet, false)
end
function MoveHands(path, touch, steady, adaptive, swept, glide, force_only, narrow)
    MoveHands(path, touch, steady, adaptive, swept, glide, force_only, narrow, false)
end
function MoveHands(path, touch, steady, adaptive, swept, glide, force_only)
    MoveHands(path, touch, steady, adaptive, swept, glide, force_only, false)
end
function MoveHands(path, touch, steady, adaptive, swept, glide)
    MoveHands(path, touch, steady, adaptive, swept, glide, false)
end
function MoveHands(path, touch, steady, adaptive, swept)
    MoveHands(path, touch, steady, adaptive, swept, false)
end
MoveHands(path, touch, steady, adaptive) = MoveHands(path, touch, steady, adaptive, false)
MoveHands(path, touch, steady) = MoveHands(path, touch, steady, false)
MoveHands(path, touch) = MoveHands(path, touch, false)
MoveHands(path) = MoveHands(path, :firm)
struct MeshLine
    a::PointUV
    b::PointUV
    sites::Bool
end
MeshLine(a, b) = MeshLine(a, b, false)
struct CarrySheet
    height::Float64
end
struct SeatSheet
    touch::Symbol
    gap::Float64
    verified::Bool
    transmit::Bool
    rework::Bool
    continue_solve::Bool
end
function SeatSheet(touch, gap, verified, transmit, rework)
    SeatSheet(touch, gap, verified, transmit, rework, false)
end
SeatSheet(touch, gap, verified, transmit) = SeatSheet(touch, gap, verified, transmit, false)
SeatSheet(touch, gap, verified) = SeatSheet(touch, gap, verified, false)
SeatSheet(touch, gap) = SeatSheet(touch, gap, false)
struct Pinch
    contacts::Vector{PointUV}
    gap::Float64
end
struct SupportFan
    points::NTuple{3, PointUV}
end
struct SupportSpan
    a::PointUV
    b::PointUV
end
struct Squeeze
    path::Vector{PointUV}
    radius::Float64
    bounded::Bool
end
Squeeze(path, radius) = Squeeze(path, radius, false)
struct Iron
    path::Vector{PointUV}
    radius::Float64
    keep::Bool
end
Iron(path, radius) = Iron(path, radius, false)
struct Dab
    path::Vector{PointUV}
    radius::Float64
    balanced::Bool
    isotropic::Bool
end
Dab(path, radius, balanced) = Dab(path, radius, balanced, false)
Dab(path, radius) = Dab(path, radius, false)
struct LetGo
    at::Union{Nothing, PointUV}
end
Pull(at, path, refine = false) = Pull(at, path, refine, PointUV[])
struct MergeFaces
    points::Vector{PointUV}
    stack::Bool
    spot::Bool
end
MergeFaces(points, stack) = MergeFaces(points, stack, false)
MergeFaces(points) = MergeFaces(points, false)
struct SplitFaces
    points::Vector{PointUV}
    group::Bool
    spot::Bool
end
SplitFaces(points, group) = SplitFaces(points, group, false)
struct RefineMesh
    points::Vector{PointUV}
    quality::Bool
    path::Vector{PointUV}
    radius::Float64
    relax::Bool
    balanced::Bool
    isotropic::Bool
end
function RefineMesh(points, quality, path, radius, relax, balanced)
    RefineMesh(points, quality, path, radius, relax, balanced, false)
end
function RefineMesh(points, quality, path, radius, relax)
    RefineMesh(points, quality, path, radius, relax, false)
end
RefineMesh(points, quality, path, radius) = RefineMesh(points, quality, path, radius, false)
RefineMesh(points) = RefineMesh(points, false, PointUV[], 0.0)
struct LipGrip
    at::PointUV
    progress::Float64
    spread::Bool
end
struct LipSite
    at::PointUV
    root::PointUV
    side::PointUV
    other::PointUV
end
struct LipHand
    site::LipSite
    lift::Float64
    spread::Float64
    origin::Offset3
    forward::Offset3
    across::Offset3
    radius::Float64
end
struct Lower
    points::Vector{PointUV}
    adaptive::Bool
    dense::Bool
    quality::Bool
end
Lower(a, b, c) = Lower(a, b, c, false)
Lower(points, adaptive = false) = Lower(points, adaptive, false)
struct Press
    refine::Bool
    adaptive::Bool
    dense::Bool
    quality::Bool
    rework::Bool
    balanced::Bool
    supported::Bool
end
Press(a, b, c, d, e, f) = Press(a, b, c, d, e, f, false)
Press(a, b, c, d, e) = Press(a, b, c, d, e, false)
Press(a, b, c, d) = Press(a, b, c, d, false)
Press(a, b, c) = Press(a, b, c, false)
Press(refine, adaptive = false) = Press(refine, adaptive, false)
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
    site::Int
end
FaceBond(a, b, s, l, r, p, q) = FaceBond(a, b, s, l, r, p, q, 0)
struct FacePair
    a::PointUV
    b::PointUV
    split::Bool
end
struct SetAngle
    a::PointUV
    b::PointUV
    angle::Float64
    stack::Bool
end
SetAngle(a, b, angle) = SetAngle(a, b, angle, false)
struct SamplingLevel
    regions::Vector{Vector{PointUV}}
    path::Vector{PointUV}
    radius::Float64
    quality::Bool
    automatic::Bool
    isotropic::Bool
end
function SamplingLevel(regions, path, radius, quality, automatic)
    SamplingLevel(regions, path, radius, quality, automatic, false)
end
function SamplingLevel(regions, path, radius, quality)
    SamplingLevel(regions, path, radius, quality, false)
end
struct Sampling
    mesh::SheetMesh
    levels::Vector{SamplingLevel}
    balanced::Bool
end
Sampling(mesh, levels) = Sampling(mesh, levels, false)
# The exact, zero-thickness working layout is derived from the operation
# prefix. It keeps coincident targets stable across repeated layer picks.
struct TurnLayout
    uv::Vector{PointUV}
    x::Vector{Offset3}
    cells::Vector{Vector{Int}}
    normals::Vector{Offset3}
end
struct Turn
    a::PointUV
    b::PointUV
    points::Vector{PointUV}
    angle::Float64
    scope::Symbol
    match::Bool
    inside::Bool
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
    hand::Union{Nothing, LipHand}
    sampling::Union{Nothing, Sampling}
    grips::Vector{PointUV}
    layout::Union{Nothing, TurnLayout}
end
function BenchState(
        s, a, m, moved, count, r, held, back, spread, bonds, gap, hand, sampling, grips)
    BenchState(s, a, m, moved, count, r, held, back, spread,
        bonds, gap, hand, sampling, grips, nothing)
end
function BenchState(
        s, a, m, moved, count, r, held, back, spread, bonds, gap, hand, sampling)
    BenchState(
        s, a, m, moved, count, r, held, back, spread, bonds, gap, hand, sampling, PointUV[])
end
function BenchState(s, a, m, moved, count, r, held, back, spread, bonds, gap)
    BenchState(s, a, m, moved, count, r, held, back, spread, bonds, gap, nothing, nothing)
end
function BenchState(s, a, m, moved, count, r, held, back, spread)
    BenchState(s, a, m, moved, count, r, held, back, spread, FaceBond[], CONTACT_GAP)
end
const HandAction = Union{
    Turn, Score, Mark, Anchor, Hold, MoveHands, Squeeze, Iron, MeshLine,
    CarrySheet, SeatSheet, Pinch, SupportSpan, SupportFan, Dab, LetGo,
    MergeFaces, SplitFaces, RefineMesh, LipGrip,
    FacePair, SetAngle, Unpin, Pull, Lower, Press, Settle,
    EdgeGrip, PointGrip, Sweep, Unfold, Flip, Palm}
