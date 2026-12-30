# A chord of a rectangle partitions its boundary into two convex polygons.
# No Steiner vertices are needed for the unloaded, piecewise-planar solution.
function _boundary_distance(p, w, h)
    u, v = p
    (0 <= u <= w && 0 <= v <= h) ||
        throw(ArgumentError("crease endpoint outside the sheet"))
    # A near-corner cut can create a poorly conditioned triangle. Keep exact
    # corners, but require explicit snapping so the stored UV remains authoritative.
    gap = max(min(u, w - u), min(v, h - v))
    0 < gap < 1e-4 - eps(h) &&
        throw(ArgumentError("snap the crease endpoint to the corner within 0.1 mm"))
    v == 0 && return u
    u == w && return w + v
    v == h && return w + h + (w - u)
    u == 0 && return 2w + h + (h - v)
    throw(ArgumentError("crease endpoints must be on the boundary"))
end

_cross2(x, y) = x[1] * y[2] - x[2] * y[1]

function _triangle_quality(uv, (i, j, k))
    x, y = uv[j] - uv[i], uv[k] - uv[i]
    return _cross2(x, y) / (sum(abs2, x) + sum(abs2, y) + sum(abs2, x - y))
end

function _panel_triangles(uv, panel)
    # Every triangulation of a convex triangle, quadrilateral or pentagon is
    # a fan. Maximize its worst shape quality and break ties in perimeter order.
    function fan(i)
        n = length(panel)
        return [(panel[i], panel[mod1(i + k, n)], panel[mod1(i + k + 1, n)])
                for k in 1:(n - 2)]
    end
    return argmax(f -> minimum(t -> _triangle_quality(uv, t), f), fan.(eachindex(panel)))
end

function _check_chord(a, b, w, h)
    _boundary_distance(a, w, h)
    _boundary_distance(b, w, h)
    if (a[1] == b[1] && a[1] in (0.0, w)) || (a[2] == b[2] && a[2] in (0.0, h))
        throw(ArgumentError("the crease must divide the sheet into two panels"))
    end
    return nothing
end
