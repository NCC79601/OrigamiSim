# Only material-space inputs live in the history. The cache contains no mesh indices.
const PointUV = SVector{2, Float64}
const MAX_OPS = 10000
const MAX_ANGLE = deg2rad(175.0)

struct Crease
    a::PointUV
    b::PointUV
    angle::Float64
end
struct Waterbomb
    right::Float64
    horizontal::Union{Nothing, Float64}
    line::UInt8
    angle::Float64
    mask::UInt8
    closure::Float64
end
function Waterbomb(right, horizontal, line, angle)
    Waterbomb(right, horizontal, line, angle, 0x07, 0.0)
end
struct Trace
    a::PointUV
    b::PointUV
end
struct SelectLine
    line::UInt8
end
struct Collapse
    progress::Float64
end
struct Pins
    points::Vector{PointUV}
end
struct Fold
    angle::Float64
end
struct Clear end
const Offset3 = SVector{3, Float64}
const MAX_SAMPLES = 600
struct Bend
    at::PointUV
    path::Vector{Offset3}
end
struct Release end
include("bench_types.jl")
const Operation = Union{
    Crease, Fold, Clear, Bend, Release, Waterbomb, Trace,
    SelectLine, Collapse, Pins, Bench, HandAction}
const Pattern = Union{Nothing, Crease, Waterbomb, BenchState}

struct History
    ops::Vector{Operation}
    states::Vector{Pattern}
    cursor::Int
end
History() = History(Operation[], Pattern[], 0)
active(h::History) = h.cursor == 0 ? nothing : h.states[h.cursor]

held(h::History) = h.cursor > 0 && h.ops[h.cursor] isa Bend

function field(obj, key)
    obj isa AbstractDict && haskey(obj, key) ? obj[key] :
    throw(ArgumentError("Missing field: $key"))
end
function integer(x, lo, hi)
    x isa Integer && !(x isa Bool) && lo <= x <= hi ||
        throw(ArgumentError("Invalid integer"))
    return Int(x)
end
function number(x)
    x isa Real && !(x isa Bool) && isfinite(Float64(x)) ||
        throw(ArgumentError("Expected a finite number"))
    return Float64(x)
end
function angle_value(x)
    a = number(x)
    abs(a) <= MAX_ANGLE || throw(ArgumentError("Fold must be within ±175 degrees"))
    return a
end
function material_point(x)
    x isa AbstractVector && length(x)==2 || throw(ArgumentError("Expected a UV pair"))
    return PointUV(number(x[1]), number(x[2]))
end

function read_offset(raw)
    raw isa AbstractVector && length(raw) == 3 ||
        throw(ArgumentError("Expected a 3D offset"))
    delta = Offset3(number(raw[1]), number(raw[2]), number(raw[3]))
    sum(abs2, delta) <= (0.060+1e-12)^2 || throw(ArgumentError("Grab exceeds 60 mm"))
    return delta
end

function read_op(raw)::Operation
    kind = field(raw, "op")
    kind in ("bench", "score", "mark", "anchor", "pull", "press", "settle") &&
        return read_hand(raw, kind)
    kind == "waterbomb" && return read_layout(raw)
    kind == "pins" && return read_pins(field(raw, "points"))
    kind == "trace" &&
        return Trace(material_point(field(raw, "a")), material_point(field(raw, "b")))
    kind == "select" && return SelectLine(line_index(field(raw, "line")))
    kind == "collapse" && return read_collapse(field(raw, "progress"))
    kind == "clear" && return Clear()
    kind == "release" && return Release()
    if kind == "bend"
        path = field(raw, "path")
        path isa AbstractVector && 1 <= length(path) <= MAX_SAMPLES ||
            throw(ArgumentError("Invalid grab path length"))
        return Bend(material_point(field(raw, "at")), Offset3[read_offset(p) for p in path])
    end
    angle = angle_value(field(raw, "angle"))
    kind == "fold" && return Fold(angle)
    kind == "crease" &&
        return Crease(material_point(field(raw, "a")), material_point(field(raw, "b")), angle)
    throw(ArgumentError("Unknown operation"))
end

record(c::Crease) = (; op = "crease", a = Tuple(c.a), b = Tuple(c.b), angle = c.angle)
record(f::Fold) = (; op = "fold", angle = f.angle)
record(::Clear) = (; op = "clear")
record(::Release) = (; op = "release")
record(b::Bend) = (; op = "bend", at = Tuple(b.at), path = map(Tuple, b.path))
function document(h::History)
    (; version = 1, paper = "a4", ops = map(record, h.ops), cursor = h.cursor)
end

advance(c::Pattern, ::Union{Bend, Release}) = c
advance(::Pattern, ::Clear) = nothing
advance(::Pattern, c::Crease) = c
advance(::Nothing, ::Fold) = throw(ArgumentError("Draw a crease first"))
advance(c::Crease, f::Fold) = Crease(c.a, c.b, f.angle)
solve(c::Crease) = single_fold(c.a, c.b, c.angle)
solve(::Nothing) = single_fold()

function check_grip(isheld, op)
    isheld && op isa Union{Bend, Pins} &&
        throw(ArgumentError("Release the current bend first"))
    !isheld && op isa Release && throw(ArgumentError("No bend to release"))
end

function append_op(h::History, op::Operation)
    check_grip(held(h), op)
    state = advance(active(h), op)
    if op isa Pins
        op.points == pinned_points(h) && return h
    elseif state == active(h) && !held(h) && !(op isa Bend) &&
           (!(op isa Clear) || isempty(pinned_points(h)))
        return h
    end
    return push_state(h, op, state)
end

function push_state(h, op, state)
    h.cursor < MAX_OPS || throw(ArgumentError("History limit reached"))
    return History(push!(h.ops[1:h.cursor], op), push!(h.states[1:h.cursor], state), h.cursor+1)
end

function read_history(raw)
    integer(field(raw, "version"), 1, 1)
    field(raw, "paper") == "a4" || throw(ArgumentError("Expected A4 paper"))
    ops = field(raw, "ops")
    ops isa AbstractVector && length(ops) <= MAX_OPS ||
        throw(ArgumentError("Invalid history length"))
    cursor = integer(field(raw, "cursor"), 0, length(ops))
    parsed = Operation[]
    states = Pattern[]
    state = nothing
    pins = PointUV[]
    # Validate the redo suffix before replacing the current document.
    for item in ops
        op = read_op(item)
        check_grip(!isempty(parsed) && last(parsed) isa Bend, op)
        op isa Bend && start_bend(state, op.at, pins)
        if op isa Pins
            pins = op.points
        elseif !(op isa Union{Bend, Release})
            pins = PointUV[]
        end
        state = advance(state, op)
        op isa Crease && solve(op)
        op isa Waterbomb && _pattern_coarse(pattern_lines(op), active_crease(op))
        push!(parsed, op)
        push!(states, state)
    end
    return History(parsed, states, cursor)
end

function transition(h::History, cmd)
    kind = field(cmd, "type")
    if kind == "preview"
        return h, advance(active(h), Fold(angle_value(field(cmd, "angle")))), true
    elseif kind == "collapse"
        return h, advance(active(h), read_collapse(field(cmd, "progress"))), true
    elseif kind == "layout"
        return h, read_layout(field(cmd, "op")), true
    elseif kind == "commit"
        next = append_op(h, read_op(field(cmd, "op")))
    elseif kind == "load"
        next = read_history(field(cmd, "document"))
    elseif kind == "undo" || kind == "redo"
        cursor = clamp(h.cursor+(kind=="undo" ? -1 : 1), 0, length(h.ops))
        next = History(h.ops, h.states, cursor)
    elseif kind == "cancel"
        next = h
    else
        throw(ArgumentError("Unknown command"))
    end
    return next, active(next), false
end
