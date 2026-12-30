# Only the selected precrease carries a nonzero rest angle.
const LINE_NAMES = ("A", "B", "C")

function intersection(w::Waterbomb)
    x=0.210^2 / (0.507-w.right)
    return PointUV(x, 0.087+x)
end
bar_height(w::Waterbomb) = something(w.horizontal, intersection(w)[2])

function pattern_lines(w::Waterbomb)
    h=bar_height(w)
    return (Crease(PointUV(0, 0.297), PointUV(0.210, w.right), w.line==1 ? w.angle : 0.0),
        Crease(PointUV(0.210, 0.297), PointUV(0, 0.087), w.line==2 ? w.angle : 0.0),
        Crease(PointUV(0, h), PointUV(0.210, h), w.line==3 ? w.angle : 0.0))
end
active_crease(c::Union{Nothing, Crease}) = c
active_crease(w::Waterbomb) = pattern_lines(w)[w.line]

function read_layout(raw)
    field(raw, "op")=="waterbomb" || throw(ArgumentError("Expected a waterbomb layout"))
    right=number(field(raw, "right"))
    0.045 <= right <= 0.145 ||
        throw(ArgumentError("Set the A endpoint between 45 and 145 mm"))
    y=field(raw, "horizontal")
    horizontal=y===nothing ? nothing : number(y)
    horizontal===nothing || 0.150<=horizontal<=0.230 ||
        throw(ArgumentError("Set the C height between 150 and 230 mm"))
    return Waterbomb(right, horizontal, line_index(field(raw, "line")), angle_value(field(raw, "angle")))
end

function record(w::Waterbomb)
    (; op = "waterbomb", w.right, w.horizontal, line = LINE_NAMES[w.line], w.angle)
end
advance(::Pattern, w::Waterbomb) = w
function advance(w::Waterbomb, f::Fold)
    iszero(w.closure) || throw(ArgumentError("Open the base before pre-folding"))
    return Waterbomb(w.right, w.horizontal, w.line, f.angle, w.mask, 0.0)
end
layout_state(::Union{Nothing, Crease}) = nothing
function layout_state(w::Waterbomb)
    merge(record(w), (;
        height = bar_height(w), intersection = Tuple(intersection(w)), w.mask, w.closure))
end
