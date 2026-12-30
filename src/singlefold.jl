# A chord of a rectangle partitions its boundary into two convex polygons.
# No Steiner vertices are needed for the unloaded, piecewise-planar solution.
function _boundary_distance(p, w, h)
    u, v = p
    (0 <= u <= w && 0 <= v <= h) ||
        throw(ArgumentError("crease endpoint outside the A4 sheet"))
    # A near-corner cut can create a poorly conditioned triangle. Keep exact
    # corners, but require explicit snapping so the stored UV remains authoritative.
    gap = max(min(u, w - u), min(v, h - v))
    0 < gap < 1e-4 - eps(h) &&
        throw(ArgumentError("snap the crease endpoint to the corner within 0.1 mm"))
    v == 0 && return u
    u == w && return w + v
    v == h && return w + h + (w - u)
    u == 0 && return 2w + h + (h - v)
    throw(ArgumentError("crease endpoints must be on the A4 boundary"))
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

function _chord_mesh(a, b, angle, w, h)
    _check_chord(a, b, w, h)
    uv = [SVector(0.0, 0.0), SVector(w, 0.0), SVector(w, h), SVector(0.0, h)]
    a in uv || push!(uv, a)
    b in uv || push!(uv, b)
    sort!(uv; by = p -> _boundary_distance(p, w, h))
    i, j = minmax(something(findfirst(==(a), uv)), something(findfirst(==(b), uv)))
    triangles = _panel_triangles(uv, i:j)
    append!(triangles, _panel_triangles(uv, [j:length(uv); 1:i]))
    hinges = _extract_hinge_edges(triangles)
    crease = something(findfirst(e -> (e[1], e[2]) == (i, j), hinges))
    rest = zeros(length(hinges))
    kinds = fill(FLAT, length(hinges))
    rest[crease] = angle
    kinds[crease] = angle < 0 ? MOUNTAIN : angle > 0 ? VALLEY : FLAT
    positions = [SVector(u, v, 0.0) for (u, v) in uv]
    return SheetMesh(uv, positions, zero(positions), triangles, hinges,
        rest, kinds, falses(length(uv)))
end

function _checked_fold(mesh, side)
    residual = max_residual_norm(mesh.positions, build_physics_data(mesh))
    isfinite(residual) || throw(ArgumentError("non-finite single-fold residual"))
    return (; mesh, side, residual)
end

single_fold() = _checked_fold(create_rect_mesh(paper_spec(:a4); nx = 1, ny = 1), 0)

# The center bisects area along every direction. Resolve roundoff at an
# exact bisection in favor of the directed left panel.
function moving_side(a, b, w = 0.210, h = 0.297)
    return _cross2(b-a, SVector(w/2, h/2)-a) > 8eps(w*h) ? -1 : 1
end

"""
    single_fold(a, b, angle)

Return the unloaded A4 equilibrium for a directed boundary chord in meters,
its moving side (+1 left, -1 right), and the elastic residual in newtons.
A positive rest angle lifts the moving panel towards +Z. No contact is modeled.
"""
function single_fold(a::SVector{2, Float64}, b::SVector{2, Float64}, angle::Float64)
    abs(angle) <= deg2rad(175.0) || throw(ArgumentError("fold outside ±175 degrees"))
    spec = paper_spec(:a4)
    w, h = spec.width, spec.height
    mesh = _chord_mesh(a, b, angle, w, h)
    side=_rotate_panel!(mesh, a, b, angle)
    return _checked_fold(mesh, side)
end

function _rotate_panel!(mesh, a, b, angle)
    axis = b - a
    side = moving_side(a, b)
    normal = side * SVector(-axis[2], axis[1]) / hypot(axis[1], axis[2])
    s, c = sincos(angle)
    for (i, p) in pairs(mesh.rest_uv)
        (p == a || p == b) && continue
        d = sum((p - a) .* normal)
        if d > 0
            uv = p + ((c - 1) * d) * normal
            mesh.positions[i] = SVector(uv[1], uv[2], d * s)
        end
    end
    return side
end
