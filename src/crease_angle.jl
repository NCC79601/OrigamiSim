# A straight run ends at a branch or turn. Tuning one arm of a vertex
# must not silently change the matching line across another panel.
function crease_runs(m)
    links=[Int[] for _ in m.rest_uv]
    marked=falses(length(m.hinge_edges))
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) && continue
        marked[e]=true
        push!(links[i], e)
        push!(links[j], e)
    end
    groups=Vector{Vector{Int}}()
    for start in eachindex(marked)
        marked[start] || continue
        marked[start]=false
        edges=[start]
        i, j, _, _=m.hinge_edges[start]
        line=(; a = m.rest_uv[i], b = m.rest_uv[j])
        for v in (i, j)
            while length(links[v])==2
                p, q=links[v]
                next=marked[p] ? p : q
                marked[next] || break
                u, w, _, _=m.hinge_edges[next]
                v=v==u ? w : u
                iszero(_pattern_distance(line, m.rest_uv[v])) || break
                marked[next]=false
                push!(edges, next)
            end
        end
        push!(groups, edges)
    end
    return groups
end

function crease_info(m, edges)
    x=m.positions
    a=b=m.rest_uv[m.hinge_edges[first(edges)][1]]
    length_uv=actual=memory=0.0
    for e in edges
        i, j, k, l=m.hinge_edges[e]
        u, v=m.rest_uv[i], m.rest_uv[j]
        a, b=min(a, u, v), max(b, u, v)
        weight=sqrt(sum(abs2, u-v))
        length_uv+=weight
        actual+=weight*dihedral_angle(x[i], x[j], x[k], x[l])
        memory+=weight*m.rest_angles[e]
    end
    pressed=all(e->m.crease_kinds[e] in (PRESSED, FLAT), edges)
    return (; a = Tuple(a), b = Tuple(b), angle = actual/length_uv,
        rest = memory/length_uv, pressed)
end

function resolve_run(m, op)
    near(a, b) = sum(abs2, PointUV(a)-b)<=5e-8^2
    for edges in crease_runs(m)
        c=crease_info(m, edges)
        if (near(c.a, op.a) && near(c.b, op.b)) || (near(c.a, op.b) && near(c.b, op.a))
            return edges
        end
    end
    throw(ArgumentError("Select an existing crease between two junctions."))
end

# Increase bending resistance only while the hand is turning the hinge.
# Approach through zero on reversals instead of taking the wrapped angle
# across ±pi, where two adjacent paper faces would have to pass through.
function turn_crease(b, op, motion)
    m=deepcopy(b.mesh)
    es=resolve_run(m, op)
    x=m.positions
    angles=[dihedral_angle((x[i] for i in m.hinge_edges[e])...) for e in es]
    for e in es
        kind=m.crease_kinds[e]
        m.crease_kinds[e]=kind in (FLAT, PRESSED) ? PRESSED : op.angle<0 ? MOUNTAIN : VALLEY
    end
    w=ShellWork(m, b)
    w.p.hinge_stiffness[es].*=50
    steps=clamp(ceil(Int, maximum(a->abs(op.angle-a), angles)/deg2rad(6.0)), 1, 60)
    for step in 1:steps
        for (index, e) in pairs(es)
            start=angles[index]
            aim=start+(op.angle-start)*step/steps
            i, j, k, l=m.hinge_edges[e]
            measured=dihedral_angle(x[i], x[j], x[k], x[l])
            w.p.rest_angles[e]=clamp(aim, measured-pi/2, measured+pi/2)
        end
        minimize!(x, w, GrabState(), 6; motion)
    end
    minimize!(x, w, GrabState(), 50; motion)
    _check_edge_strain(m, w)
    for e in es
        m.rest_angles[e]=op.angle
    end
    # Remove the transient angular grip from the reported residual.
    return bench_result(b, m, ShellWork(m, b))
end
