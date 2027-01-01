# An opened pressure stroke is material memory. Join only collinear
# neighbours sharing a node. Never bridge a gap left by the user's brush.
function _memory_runs(m)
    uv=m.rest_uv
    runs=Tuple{Int, Int}[]
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        m.crease_kinds[e] in (PRESSED, VALLEY, MOUNTAIN) || continue
        line=(; a = uv[i], b = uv[j])
        for n in reverse(eachindex(runs))
            a, b=runs[n]
            (i==a || i==b || j==a || j==b) || continue
            iszero(_pattern_distance(line, uv[a])) &&
            iszero(_pattern_distance(line, uv[b])) || continue
            if i==a || i==b
                i=i==a ? b : a
            else
                j=j==a ? b : a
            end
            deleteat!(runs, n)
        end
        push!(runs, (i, j))
    end
    return runs
end

# A wire pick can land a few nanometres off a long straight stroke.
# Only bridge two runs that actually meet. A nearby open end still
# represents a gap, even if it is within the wire tolerance.
function _joint_chords(uv, runs)
    neighbours=Dict{Int, Vector{Int}}()
    extra=Tuple{Int, Int}[]
    for (i, j) in runs
        for (v, k) in ((i, j), (j, i))
            ends=get!(Vector{Int}, neighbours, v)
            for h in ends
                a, joint, b=uv[h], uv[v], uv[k]
                sum((a-joint) .* (b-joint))<0 || continue
                abs(_pattern_distance((; a, b), joint))<=PIN_EPSILON || continue
                push!(extra, (h, k))
            end
            push!(ends, k)
        end
    end
    return extra
end

# A stroke may end at another crease. Revisit it after the enclosing
# panel splits. This also keeps later, local construction inside its cell.
function _partition_strokes!(cells, points, runs; recovered = false)
    isempty(runs) && return cells
    i=1
    while i<=length(cells)
        p=cells[i]
        for (u, v) in runs
            line=(; a = points[u], b = points[v])
            d=[_pattern_distance(line, q) for q in p]
            minimum(d)<0<maximum(d) || continue
            # Never cut a sliver off an existing corner to repair a stroke.
            recovered && any(x->0<abs(x)<=PIN_EPSILON, d) && continue
            a, b=_clip_guide(p, d)
            _within_score(line, a) && _within_score(line, b) || continue
            uv=copy(p)
            next=_cut_panels!(uv, [collect(eachindex(p))], line)
            cells[i]=uv[next[1]]
            push!(cells, uv[next[2]])
            i-=1
            break
        end
        i+=1
    end
    return cells
end

function bench_panels(scores, m)
    PRESSED in m.crease_kinds || return material_panels(scores, stock(m))
    cells=material_panels(Score[], stock(m))
    runs=_memory_runs(m)
    uv=m.rest_uv
    _partition_strokes!(cells, uv, runs)
    return _partition_strokes!(cells, uv, _joint_chords(uv, runs); recovered = true)
end
