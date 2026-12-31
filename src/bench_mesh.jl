stock(m) = maximum(last, m.rest_uv)==maximum(first, m.rest_uv) ? :square : :a4

function stock_grid(paper; alternating = false)
    return create_rect_mesh(paper_spec(paper); nx = 6, ny = paper==:square ? 6 : 8, alternating)
end

# Repeated diagonals bias the bending response towards one end of a grip.
# Only flat, unmarked stock can change its diagonals
# without moving a material point or erasing hinge memory.
function edge_mesh(b, op)
    m = b.mesh
    if op.alternating && b.spread && isempty(b.scores) && all(iszero, m.rest_angles)
        grid = stock_grid(stock(m); alternating = true)
        if grid.rest_uv == m.rest_uv
            copyto!(grid.positions, m.positions)
            copyto!(grid.velocities, m.velocities)
            copyto!(grid.pinned, m.pinned)
            return grid
        end
    end
    return deepcopy(m)
end

# Each boundary-to-boundary score partitions the convex cells it crosses.
function scored_mesh(lines, paper = :a4)
    isempty(lines) && return stock_grid(paper)
    spec=paper_spec(paper)
    base=_panel_mesh(lines, spec)
    for (e, (i, j, _, _)) in pairs(base.hinge_edges), line in lines

        if iszero(_pattern_distance(line, base.rest_uv[i])) &&
           iszero(_pattern_distance(line, base.rest_uv[j]))
            base.crease_kinds[e]=line.kind
            base.rest_angles[e]=line.kind==VALLEY ? 0.32 : -0.32
        end
    end
    n=clamp(isqrt(128 ÷ length(base.triangles)), 1, 4)
    _min_altitude(base)/n>=0.003 ||
        throw(ArgumentError("Too close to a corner or crossing. Move the line farther away."))
    return _subdivide(base, n)
end

function bench_node(m, at)
    0<=at[1]<=maximum(first, m.rest_uv) && 0<=at[2]<=maximum(last, m.rest_uv) ||
        throw(ArgumentError("Point outside the paper"))
    return argmin(i->sum(abs2, m.rest_uv[i]-at), eachindex(m.rest_uv))
end

# Freeze a panel's footprint at clamp time. Splitting it later must neither
# release one half nor extend the clamp along a score on a different layer.
function bind_anchor(m, scores, a)
    v=bench_node(m, a.at)
    return a.panel ?
           Anchor(a.at, true, locate_panel(scores, a.at, stock(m); cells = bench_panels(scores, m))) :
           Anchor(m.rest_uv[v], false, PointUV[])
end

function anchor_mask(m, a)
    if a.panel
        return BitVector(in_panel(a.region, p) for p in m.rest_uv)
    end
    return BitVector(p==a.at for p in m.rest_uv)
end

const TABLE_SUPPORT_HEIGHT = 0.005

# Use the full footprint, including vertices introduced after a clamp.
function anchor_height(m, a)
    mask=anchor_mask(m, a)
    return maximum((m.positions[i][3] for i in eachindex(mask) if mask[i]); init = 0.0)
end
function anchor_info(m, a)
    item=merge(record(a), (; height = anchor_height(m, a)))
    return a.panel ? merge(item, (; region = map(Tuple, a.region))) : item
end

function apply_anchors!(m, list)
    fill!(m.pinned, false)
    for t in list
        m.pinned .|= anchor_mask(m, t)
    end
end

function toggle_anchor(b, a)
    list=copy(b.anchors)
    m=b.mesh
    # A marker can land exactly on a new score after refinement.
    old=findfirst(
        t->t.panel==a.panel &&
           (t.at==a.at || (a.exact && t.requested==a.at)), list)
    if isnothing(old)
        if a.exact
            m, bound=_point_anchor(b, a.at)
        else
            bound=bind_anchor(m, b.scores, a)
        end
        mask=anchor_mask(m, bound)
        old=findfirst(t->t.panel==a.panel && anchor_mask(m, t)==mask, list)
        if isnothing(old)
            length(list)<32 || throw(ArgumentError("Remove an anchor first"))
            push!(list, bound)
        end
    end
    isnothing(old) || deleteat!(list, old)
    return with_anchors(b, list, m===b.mesh ? deepcopy(m) : m)
end

function with_anchors(b, list, m = deepcopy(b.mesh))
    apply_anchors!(m, list)
    return measure_sheet(
        b.scores, list, m, b.moved, ShellWork(m, b); back = b.back,
        spread = b.spread, bonds = b.bonds)
end

function add_score(b, s)
    !b.moved && !b.back && isempty(b.anchors) && !any(t->t.bounded, b.scores) ||
        throw(ArgumentError("Use a panel guide to continue on this sheet."))
    length(b.scores)<6 || throw(ArgumentError("Use up to six scores"))
    spec=paper_spec(stock(b.mesh))
    _check_chord(s.a, s.b, spec.width, spec.height)
    any(l->iszero(_pattern_distance(l, s.a)) && iszero(_pattern_distance(l, s.b)), b.scores) &&
        throw(ArgumentError("Duplicate score"))
    lines=[b.scores; s]
    m=scored_mesh(lines, stock(b.mesh))
    return measure_sheet(lines, Anchor[], m, false, ShellWork(m))
end
