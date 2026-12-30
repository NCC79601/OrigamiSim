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
    return [(; a = uv[i], b = uv[j]) for (i, j) in runs]
end

# A stroke may end at another crease. Revisit it after the enclosing
# panel splits. This also keeps later, local construction inside its cell.
function bench_panels(scores, m)
    PRESSED in m.crease_kinds || return material_panels(scores, stock(m))
    cells=material_panels(Score[], stock(m))
    runs=_memory_runs(m)
    i=1
    while i<=length(cells)
        p=cells[i]
        for line in runs
            d=[_pattern_distance(line, q) for q in p]
            minimum(d)<0<maximum(d) || continue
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
