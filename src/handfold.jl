# The vertex labels used in the solver never enter the saved hand-fold sequence.
function line_index(key)
    index = findfirst(==(key), LINE_NAMES)
    index === nothing && throw(ArgumentError("Select A, B or C"))
    return UInt8(index)
end

function read_collapse(raw)
    p = number(raw)
    0 <= p <= 1 || throw(ArgumentError("Closure must be between 0 and 1"))
    return Collapse(p)
end

function read_pins(raw)
    raw isa AbstractVector && length(raw) <= 8 ||
        throw(ArgumentError("Use up to eight pins"))
    points = PointUV[]
    for value in raw
        p=material_point(value)
        (0 <= p[1] <= 0.21 && 0 <= p[2] <= 0.297) || throw(ArgumentError("Pin outside A4"))
        p in points && throw(ArgumentError("Duplicate pin"))
        push!(points, p)
    end
    return Pins(points)
end

function pinned_points(h::History)
    for i in h.cursor:-1:1
        op = h.ops[i]
        op isa Pins && return op.points
        op isa Union{Bend, Release} || break
    end
    return PointUV[]
end

record(op::Pins) = (; op = "pins", points = map(Tuple, op.points))
record(op::Trace) = (; op = "trace", a = Tuple(op.a), b = Tuple(op.b))
record(op::Collapse) = (; op = "collapse", op.progress)
record(op::SelectLine) = (; op = "select", line = LINE_NAMES[op.line])

advance(c::Pattern, ::Pins) = c
advance(::Pattern, ::SelectLine) = throw(ArgumentError("Draw a precrease first"))
function advance(::Pattern, ::Collapse)
    throw(ArgumentError("Draw both diagonals and the horizontal first"))
end

function advance(w::Waterbomb, s::SelectLine)
    iszero(w.closure) || throw(ArgumentError("Open the base before switching lines"))
    iszero(w.mask & (0x01 << (s.line-1))) && throw(ArgumentError("Draw this line first"))
    return s.line == w.line ? w : Waterbomb(w.right, w.horizontal, s.line, 0.0, w.mask, 0.0)
end

function advance(w::Waterbomb, op::Collapse)
    w.mask == 0x07 && w.right == 0.087 && abs(bar_height(w)-0.192)<1e-12 ||
        throw(ArgumentError("Use all three standard lines at 87 and 192 mm"))
    iszero(w.angle) || throw(ArgumentError("Unfold the selected line before closing"))
    return Waterbomb(w.right, w.horizontal, w.line, 0.0, w.mask, op.progress)
end

# Every input segment is checked in material space. Reversing a stroke has
# no effect on the identity or mountain/valley assignment of the precrease.
function advance(c::Pattern, op::Trace)
    mask = if c === nothing
        0x00
    elseif c isa Crease
        advance(nothing, Trace(c.a, c.b)).mask
    elseif c isa Waterbomb && c.mask != 0x07
        c.mask
    else
        throw(ArgumentError("Start the hand fold on a blank A4 sheet"))
    end
    for (i, line) in enumerate(pattern_lines(Waterbomb(0.087, nothing, 1, 0.0)))
        if (near_mark(op.a, line.a) && near_mark(op.b, line.b)) ||
           (near_mark(op.b, line.a) && near_mark(op.a, line.b))
            bit=0x01 << (i-1)
            iszero(mask & bit) || throw(ArgumentError("That precrease already exists"))
            return Waterbomb(0.087, nothing, i, 0.0, mask | bit, 0.0)
        end
    end
    throw(ArgumentError("Join a pair of waterbomb marks"))
end
near_mark(a, b) = maximum(abs, a-b) < 1e-12
