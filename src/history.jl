# Replay retains the complete redo suffix. Each entry owns an immutable
# material state, so cancelled previews cannot leak plastic memory.
const PointUV = SVector{2, Float64}
const MAX_OPS = 10000
const Offset3 = SVector{3, Float64}
const MAX_SAMPLES = 600
include("bench_types.jl")
const Operation=Union{Bench, HandAction, Resume, Reopen}

struct History
    ops::Vector{Operation}
    states::Vector{BenchState}
    cursor::Int
    initial::BenchState
end
function History(paper = :square)
    History(Operation[], BenchState[], 0, advance(nothing, Bench(paper)))
end
active(h::History) = iszero(h.cursor) ? h.initial : h.states[h.cursor]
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

function material_point(x)
    x isa AbstractVector && length(x)==2 || throw(ArgumentError("Expected a UV pair"))
    return PointUV(number(x[1]), number(x[2]))
end

function paper_name(x)
    x=="square" && return :square
    x=="a4" && return :a4
    throw(ArgumentError("Choose square or A4 paper"))
end

function read_op(raw)::Operation
    kind=field(raw, "op")
    kind=="reopen" && return Reopen()
    kind=="resume" && return Resume()
    kind in
    ("palm", "turn", "bench", "score", "mark", "anchor", "unpin", "pull",
        "lower", "press", "angle", "merge", "split",
        "hold", "move", "subdivide", "carry", "pinch", "seat", "span", "fan",
        "dab", "squeeze", "iron", "letgo", "lift", "spread", "refine", "settle",
        "edge", "sweep", "point", "unfold", "flip") ||
        throw(ArgumentError("This operation is unsupported. Open a free folding document."))
    return read_hand(raw, kind)
end

function document(h::History)
    (; version = 2, paper = string(stock(h.initial.mesh)),
        ops = map(record, h.ops), cursor = h.cursor)
end

record(::Resume) = (; op = "resume")

# A brush can be resumed even after removing an accidental full clamp.
# Never apply a past hand pose to a changed set of material constraints.
function released_at(ops, states, cursor)
    i=cursor
    while i>0 && ops[i] isa Union{Anchor, Unpin}
        i-=1
    end
    i>=2 || return nothing
    op=ops[i]
    (op isa Settle || op isa Sweep) && isnothing(states[i].held) || return nothing
    isnothing(states[i - 1].held) && return nothing
    states[i].anchors==states[cursor].anchors || return nothing
    return i
end

function resume(ops, states, cursor)
    i=released_at(ops, states, cursor)
    isnothing(i) && throw(ArgumentError("There is no previous grip to resume."))
    previous=states[i - 1]
    op=ops[i]
    return op isa Sweep ? sweep(previous, op) : previous
end

function history_step(ops, states, cursor, b, op, motion = nothing)
    op isa Resume && return resume(ops, states, cursor)
    op isa Reopen && return reopen(ops, states, cursor, motion)
    return advance(b, op)
end

function append_op(h::History, op::Operation, motion = nothing)
    state=history_step(h.ops, h.states, h.cursor, active(h), op, motion)
    return push_state(h, op, state)
end

function push_state(h, op, state)
    h.cursor < MAX_OPS || throw(ArgumentError("History limit reached"))
    return History(push!(h.ops[1:h.cursor], op), push!(h.states[1:h.cursor], state), h.cursor+1, h.initial)
end

# Compare parsed parameters, including nested paths. The default equality
# of an operation containing vectors would only compare their identities.
function same_operation(a::T, b::T) where {T <: Operation}
    return all(i->isequal(getfield(a, i), getfield(b, i)), 1:fieldcount(T))
end
same_operation(::Operation, ::Operation) = false

function read_history(raw, previous::Union{Nothing, History} = nothing)
    version=integer(field(raw, "version"), 1, 2)
    paper=paper_name(field(raw, "paper"))
    version==1 && paper!=:a4 && throw(ArgumentError("Invalid legacy paper"))
    matching=!isnothing(previous) && stock(previous.initial.mesh)==paper
    initial=matching ? previous.initial : advance(nothing, Bench(paper))
    ops=field(raw, "ops")
    ops isa AbstractVector && length(ops)<=MAX_OPS ||
        throw(ArgumentError("Invalid history length"))
    cursor=integer(field(raw, "cursor"), 0, length(ops))
    parsed=Operation[]
    states=BenchState[]
    state=initial
    # Validate the redo suffix before replacing the current document.
    for (i, item) in enumerate(ops)
        op=read_op(item)
        # A single divergence invalidates every later state, even when
        # subsequent edits happen to have identical parameters again.
        matching=matching && i<=length(previous.ops) && same_operation(previous.ops[i], op)
        if matching
            state=previous.states[i]
        else
            state=history_step(parsed, states, length(parsed), state, op)
        end
        push!(parsed, op)
        push!(states, state)
    end
    return History(parsed, states, cursor, initial)
end

function transition(h::History, cmd, motion = nothing)
    kind=field(cmd, "type")
    if kind=="preview"
        op=read_op(field(cmd, "op"))
        op isa Union{EdgeGrip, PointGrip, Sweep, SetAngle, LipGrip} ||
            throw(ArgumentError("Invalid preview"))
        return h, advance(active(h), op), true
    elseif kind=="commit"
        op=read_op(field(cmd, "op"))
        if !isnothing(motion) &&
           op isa Union{Palm, Sweep, Settle, Flip, Unfold, Lower, Press,
            SetAngle, FacePair, MergeFaces, LipGrip, MoveHands,
            Dab, Squeeze, Iron, CarrySheet, Pinch, SeatSheet}
            next=push_state(h, op, advance(active(h), op, motion))
        else
            next=append_op(h, op, motion)
        end
        # Old files may contain a full-sheet clamp. Keep them loadable
        # and let users remove any of the overlapping anchors individually.
        if op isa Anchor && length(active(next).anchors)>length(active(h).anchors) &&
           all(active(next).mesh.pinned)
            throw(ArgumentError("That would lock the entire sheet. Pin a point instead."))
        end
    elseif kind=="load"
        next=read_history(field(cmd, "document"), h)
    elseif kind=="seek"
        cursor=integer(field(cmd, "cursor"), 0, length(h.ops))
        next=History(h.ops, h.states, cursor, h.initial)
    elseif kind=="undo" || kind=="redo"
        cursor=clamp(h.cursor+(kind=="undo" ? -1 : 1), 0, length(h.ops))
        next=History(h.ops, h.states, cursor, h.initial)
    elseif kind=="cancel"
        next=h
    else
        throw(ArgumentError("Unknown command"))
    end
    return next, active(next), false
end
