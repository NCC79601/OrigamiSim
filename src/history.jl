# Only material-space inputs live in the history. The cache contains no mesh indices.
const PointUV = SVector{2, Float64}
const MAX_OPS = 10000
const MAX_ANGLE = deg2rad(175.0)

struct Crease
    a::PointUV
    b::PointUV
    angle::Float64
end
struct Fold
    angle::Float64
end
struct Clear end
const Operation = Union{Crease, Fold, Clear}
const Pattern = Union{Nothing, Crease}

struct History
    ops::Vector{Operation}
    states::Vector{Pattern}
    cursor::Int
end
History() = History(Operation[], Pattern[], 0)
active(h::History) = h.cursor == 0 ? nothing : h.states[h.cursor]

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

function read_op(raw)::Operation
    kind = field(raw, "op")
    kind == "clear" && return Clear()
    angle = angle_value(field(raw, "angle"))
    kind == "fold" && return Fold(angle)
    kind == "crease" &&
        return Crease(material_point(field(raw, "a")), material_point(field(raw, "b")), angle)
    throw(ArgumentError("Unknown operation"))
end

record(c::Crease) = (; op = "crease", a = Tuple(c.a), b = Tuple(c.b), angle = c.angle)
record(f::Fold) = (; op = "fold", angle = f.angle)
record(::Clear) = (; op = "clear")
function document(h::History)
    (; version = 1, paper = "a4", ops = map(record, h.ops), cursor = h.cursor)
end

advance(::Pattern, ::Clear) = nothing
advance(::Pattern, c::Crease) = c
advance(::Nothing, ::Fold) = throw(ArgumentError("Draw a crease first"))
advance(c::Crease, f::Fold) = Crease(c.a, c.b, f.angle)
solve(c::Crease) = single_fold(c.a, c.b, c.angle)
solve(::Nothing) = single_fold()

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
    # Validate the redo suffix before replacing the current document.
    for item in ops
        op = read_op(item)
        state = advance(state, op)
        op isa Crease && solve(op)
        push!(parsed, op)
        push!(states, state)
    end
    return History(parsed, states, cursor)
end

function transition(h::History, cmd)
    kind = field(cmd, "type")
    if kind == "preview"
        return h, advance(active(h), Fold(angle_value(field(cmd, "angle")))), true
    elseif kind == "commit"
        op = read_op(field(cmd, "op"))
        state = advance(active(h), op)
        state == active(h) && return h, state, false
        h.cursor < MAX_OPS || throw(ArgumentError("History limit reached"))
        # Build a candidate. Publish only after solving and encoding succeed.
        next = History(push!(h.ops[1:h.cursor], op), push!(h.states[1:h.cursor], state), h.cursor+1)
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
