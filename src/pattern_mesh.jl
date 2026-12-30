# Signed distances are in metres. Roundoff at a concurrent crossing must
# not turn one physical vertex into three almost coincident ones.
const PATTERN_ON_LINE = 1.0e-12

function _pattern_distance(line, p)
    axis = line.b - line.a
    d = _cross2(axis, p - line.a) / hypot(axis[1], axis[2])
    return abs(d) <= PATTERN_ON_LINE ? 0.0 : d
end

function _cut_panels!(uv, panels, line)
    next = Vector{Int}[]
    distances = [_pattern_distance(line, p) for p in uv]
    # An edge split once by a line must supply the same vertex to its
    # two incident panels, even when they traverse it in opposite directions.
    cuts = Dict{Tuple{Int, Int}, Int}()
    for panel in panels
        left, right = Int[], Int[]
        for k in eachindex(panel)
            i, j = panel[k], panel[mod1(k + 1, length(panel))]
            di, dj = distances[i], distances[j]
            di >= 0 && push!(left, i)
            di <= 0 && push!(right, i)
            if di * dj < 0
                v = get!(cuts, minmax(i, j)) do
                    p = uv[i] + (di / (di - dj)) * (uv[j] - uv[i])
                    # Preserve exact material endpoints on the paper boundary.
                    if maximum(abs, p - line.a) <= PATTERN_ON_LINE
                        p = line.a
                    elseif maximum(abs, p - line.b) <= PATTERN_ON_LINE
                        p = line.b
                    end
                    push!(uv, p)
                    length(uv)
                end
                push!(left, v)
                push!(right, v)
            end
        end
        length(left) >= 3 && push!(next, left)
        length(right) >= 3 && push!(next, right)
    end
    return next
end

function _panel_mesh(lines)
    spec = paper_spec(:a4)
    w, h = spec.width, spec.height
    uv = PointUV[(0, 0), (w, 0), (w, h), (0, h)]
    panels = [[1, 2, 3, 4]]
    # The canonical order depends only on the directed UV segments, never
    # on edit order, linked status, or which precrease is being folded.
    for line in sort(collect(lines); by = c -> (-c.a[2], c.a[1]))
        panels = _cut_panels!(uv, panels, line)
    end
    triangles = NTuple{3, Int}[]
    for panel in panels
        append!(triangles, _panel_triangles(uv, panel))
    end
    hinges = _extract_hinge_edges(triangles)
    kinds = fill(FLAT, length(hinges))
    rest = zeros(length(hinges))
    x = [SVector(u, v, 0.0) for (u, v) in uv]
    mesh = SheetMesh(uv, x, zero(x), triangles, hinges, rest, kinds, falses(length(uv)))
    # Near-coincident intersections create slivers that amplify roundoff
    # in the shell residual. Keep the same 0.1 mm scale as corner snapping.
    _min_altitude(mesh) >= 1e-4 - eps(h) ||
        throw(ArgumentError("Intersections are too close. Move the line farther from the crossing."))
    return mesh
end

function _pattern_coarse(lines, active)
    mesh = _panel_mesh(lines)
    uv = mesh.rest_uv
    angle = active.angle
    for (e, (i, j, _, _)) in pairs(mesh.hinge_edges)
        if iszero(_pattern_distance(active, uv[i])) &&
           iszero(_pattern_distance(active, uv[j]))
            mesh.rest_angles[e] = angle
            mesh.crease_kinds[e] = angle < 0 ? MOUNTAIN : angle > 0 ? VALLEY : FLAT
        end
    end
    _rotate_panel!(mesh, active.a, active.b, angle)
    return mesh
end

"""Build a conforming A4 precrease mesh with one selected fold and two flat seams."""
function flex_sheet(w::Waterbomb)
    w.mask != 0x07 && return partial_mesh(w.mask, w.line, w.angle)
    !iszero(w.closure) && return collapse_mesh(w.closure)
    return _refine_pattern(_pattern_coarse(pattern_lines(w), active_crease(w)))
end

function _refine_pattern(coarse)
    # Keep the same frame budget as the single fold. Five subdivisions
    # retain a clamped support patch when bending is geometrically valid.
    budget = isqrt(576 ÷ length(coarse.triangles))
    n = clamp(floor(Int, _min_altitude(coarse)/BEND_MIN_ALTITUDE), 5, budget)
    return _subdivide(coarse, n)
end
