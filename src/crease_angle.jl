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

# A turn cannot open a hinge glued along its entire length. Test the
# two material triangles beside each segment, excluding an isolated
# boundary touch from the registered footprint.
function _clamped_turn(m, e, bonds)
    i, j, k, l=m.hinge_edges[e]
    uv=m.rest_uv
    a=(uv[i]+uv[j]+uv[k])/3
    b=(uv[i]+uv[j]+uv[l])/3
    return any(bonds) do t
        (in_panel(t.left, a) && in_panel(t.right, b) && _in_bond(t.patchA, a) &&
         _in_bond(t.patchB, b)) ||
            (in_panel(t.right, a) && in_panel(t.left, b) && _in_bond(t.patchB, a) &&
             _in_bond(t.patchA, b))
    end
end

# The angular grip must yield before the existing stitches pull apart.
# Reject unsafe increments, including their display samples, and try
# again with a weaker turning moment from the last accepted pose.
function _stack_turn_step!(m, w, es, n, motion, saved)
    x=m.positions
    copyto!(saved, x)
    checkpoint=isnothing(motion) ? 0 : motion.used
    for _ in 1:5
        minimize!(x, w, GrabState(), n; motion)
        if _edge_strain_ok(m, w) && _bonds_closed(m, w.bonds)
            _, _, gap=contact!(
                nothing, nothing, x, w.contact, w.gap, CONTACT_K, w.cache, w.bonds)
            gap>0.05*BOND_GAP && return
        end
        copyto!(x, saved)
        isnothing(motion) || (motion.used=checkpoint)
        w.p.hinge_stiffness[es].*=0.5
    end
    throw(ArgumentError("This turn would stretch the paper or separate a merged face. Try a smaller angle."))
end

# Increase bending resistance only while the hand is turning the hinge.
# Approach through zero on reversals instead of taking the wrapped angle
# across ±pi, where two adjacent paper faces would have to pass through.
function turn_crease(b, op, motion; stack = false)
    m=deepcopy(b.mesh)
    es=resolve_run(m, op)
    guarded=stack && !isempty(b.bonds)
    if guarded && all(e->_clamped_turn(m, e, b.bonds), es)
        throw(ArgumentError("Split the faces across this crease before turning it."))
    end
    x=m.positions
    angles=[dihedral_angle((x[i] for i in m.hinge_edges[e])...) for e in es]
    for e in es
        kind=m.crease_kinds[e]
        m.crease_kinds[e]=kind in (FLAT, PRESSED) ? PRESSED : op.angle<0 ? MOUNTAIN : VALLEY
    end
    w=ShellWork(m, b)
    w.p.hinge_stiffness[es].*=50
    # A local angular spring can easily overpower a soft stitch. While
    # turning, hold the stack with the contact penalty scale and resist
    # in-plane strain. Neither gain becomes part of the stored material.
    if guarded
        w.bonds.stiffness=32BOND_STIFFNESS
        w.p.mem_stiffness .*= 4.0
        w.p.mem_compliance ./= 4.0
    end
    saved=guarded ? similar(x) : nothing
    step_size=guarded ? 8.0 : 6.0
    steps=clamp(ceil(Int, maximum(a->abs(op.angle-a), angles)/deg2rad(step_size)), 1, 60)
    for step in 1:steps
        for (index, e) in pairs(es)
            start=angles[index]
            aim=start+(op.angle-start)*step/steps
            i, j, k, l=m.hinge_edges[e]
            measured=dihedral_angle(x[i], x[j], x[k], x[l])
            w.p.rest_angles[e]=clamp(aim, measured-pi/2, measured+pi/2)
        end
        if !isnothing(saved)
            _stack_turn_step!(m, w, es, step==steps ? 28 : 4, motion, saved)
        else
            minimize!(x, w, GrabState(), 6; motion)
        end
    end
    guarded || minimize!(x, w, GrabState(), 50; motion)
    _check_edge_strain(m, w)
    for e in es
        m.rest_angles[e]=op.angle
    end
    # Remove the transient angular grip from the reported residual.
    return bench_result(b, m, ShellWork(m, b))
end
