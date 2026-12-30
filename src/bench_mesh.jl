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

function same_cell(scores, a, b)
    return all(s->_pattern_distance(s, a)*_pattern_distance(s, b)>=0, scores)
end

function anchor_mask(m, scores, a)
    v=bench_node(m, a.at)
    if a.panel
        any(l->iszero(_pattern_distance(l, a.at)), scores) &&
            throw(ArgumentError("Choose a point inside a panel to clamp it."))
        return BitVector(same_cell(scores, a.at, p) for p in m.rest_uv)
    end
    return BitVector(i==v for i in eachindex(m.rest_uv))
end

function toggle_anchor(b, a)
    mask=anchor_mask(b.mesh, b.scores, a)
    list=copy(b.anchors)
    old=findfirst(t->anchor_mask(b.mesh, b.scores, t)==mask, list)
    if isnothing(old)
        length(list)<8 || throw(ArgumentError("Remove an anchor first"))
        push!(list, a)
    else
        deleteat!(list, old)
    end
    m=deepcopy(b.mesh)
    fill!(m.pinned, false)
    for t in list
        m.pinned .|= anchor_mask(m, b.scores, t)
    end
    return measure_sheet(b.scores, list, m, b.moved, ShellWork(m))
end

function add_score(b, s)
    !b.moved && isempty(b.anchors) ||
        throw(ArgumentError("Score before anchoring or pulling."))
    length(b.scores)<6 || throw(ArgumentError("Use up to six scores"))
    _check_chord(s.a, s.b, 0.21, 0.297)
    any(l->iszero(_pattern_distance(l, s.a)) && iszero(_pattern_distance(l, s.b)), b.scores) &&
        throw(ArgumentError("Duplicate score"))
    lines=[b.scores; s]
    m=scored_mesh(lines)
    return measure_sheet(lines, Anchor[], m, false, ShellWork(m))
end
