# Scores split the rest domain. Each boundary-to-boundary line partitions
# every convex cell, independent of its polarity or its insertion order.
function scored_mesh(lines)
    isempty(lines) && return create_rect_mesh(paper_spec(:a4); nx = 6, ny = 8)
    base=_panel_mesh(lines)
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
    0<=at[1]<=0.210 && 0<=at[2]<=0.297 || throw(ArgumentError("Point outside the paper"))
    return argmin(i->sum(abs2, m.rest_uv[i]-at), eachindex(m.rest_uv))
end

# Freeze a panel's footprint at clamp time. Splitting it later must neither
# release one half nor extend the clamp along a score on a different layer.
function bind_anchor(m, scores, a)
    v=bench_node(m, a.at)
    return a.panel ? Anchor(a.at, true, locate_panel(scores, a.at)) :
           Anchor(m.rest_uv[v], false, PointUV[])
end

function anchor_mask(m, a)
    if a.panel
        return BitVector(in_panel(a.region, p) for p in m.rest_uv)
    end
    return BitVector(p==a.at for p in m.rest_uv)
end

function apply_anchors!(m, list)
    fill!(m.pinned, false)
    for t in list
        m.pinned .|= anchor_mask(m, t)
    end
end

function toggle_anchor(b, a)
    list=copy(b.anchors)
    # A marker can land exactly on a new score after refinement.
    old=findfirst(t->t.panel==a.panel && t.at==a.at, list)
    if isnothing(old)
        bound=bind_anchor(b.mesh, b.scores, a)
        mask=anchor_mask(b.mesh, bound)
        old=findfirst(t->t.panel==a.panel && anchor_mask(b.mesh, t)==mask, list)
        if isnothing(old)
            length(list)<8 || throw(ArgumentError("Remove an anchor first"))
            push!(list, bound)
        end
    end
    isnothing(old) || deleteat!(list, old)
    m=deepcopy(b.mesh)
    apply_anchors!(m, list)
    return measure_sheet(b.scores, list, m, b.moved, ShellWork(m))
end

function add_score(b, s)
    !b.moved && isempty(b.anchors) && !any(t->t.bounded, b.scores) ||
        throw(ArgumentError("Use a panel guide to continue on this sheet."))
    length(b.scores)<6 || throw(ArgumentError("Use up to six scores"))
    _check_chord(s.a, s.b, 0.21, 0.297)
    any(l->iszero(_pattern_distance(l, s.a)) && iszero(_pattern_distance(l, s.b)), b.scores) &&
        throw(ArgumentError("Duplicate score"))
    lines=[b.scores; s]
    m=scored_mesh(lines)
    return measure_sheet(lines, Anchor[], m, false, ShellWork(m))
end
