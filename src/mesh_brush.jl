# Work in the material chart. A nearby layer in world space is never
# part of the stroked footprint.
function _mesh_distance2(p, path)
    d2=Inf
    a=first(path)
    for b in path
        e=b-a
        t=clamp(sum((p-a) .* e)/max(sum(abs2, e), eps(Float64)), 0.0, 1.0)
        d2=min(d2, sum(abs2, p-a-t*e))
        a=b
    end
    return d2
end

function _mesh_covered(level, p)
    !isempty(level.path) && _mesh_distance2(p, level.path)>level.radius^2 && return false
    return isempty(level.regions) || any(r->in_panel(r, p), level.regions)
end

# Low-discrepancy candidates avoid aligning each new row to the edges of
# the stock grid. The chart, not a random state, determines the sample set.
function _radical_inverse(i, base)
    u=0.0
    step=1.0/base
    while i>0
        i, d=divrem(i, base)
        u+=d*step
        step/=base
    end
    return u
end

function _mesh_candidates(m, level)
    hi=PointUV(maximum(first, m.rest_uv), maximum(last, m.rest_uv))
    lo=zero(hi)
    path=level.path
    if !isempty(path)
        lo=max.(lo, PointUV(minimum(first, path), minimum(last, path)) .- level.radius)
        hi=min.(hi, PointUV(maximum(first, path), maximum(last, path)) .+ level.radius)
    end
    pool=PointUV[p for p in path if _mesh_covered(level, p)]
    for i in 1:1536
        p=lo+(hi-lo) .* PointUV(_radical_inverse(i, 2), _radical_inverse(i, 3))
        _mesh_covered(level, p) && push!(pool, p)
    end
    return pool
end

# Rank by squared clearance scaled by the weakest child angle. Reject
# any proposal that would make a short altitude or a narrow triangle.
function _mesh_score(points, faces)
    sine=1.0
    for f in faces
        a, h=_face_shape(points, f...)
        h>=ADAPT_ALTITUDE && a>=sind(16.0) || return 0.0
        sine=min(sine, a)
    end
    p=last(points)
    return minimum(i->sum(abs2, p-points[i]), 1:(length(points) - 1))*sine
end

# Store candidates against the old face indices. A shared edge competes
# for both incident slots, so each parent needs at most one split.
function _mesh_batch(m, level, pool, cap)
    uv=m.rest_uv
    owner=Dict{NTuple{2, Int}, Tuple{Int, Int}}()
    for (f, (i, j, k)) in pairs(m.triangles)
        owner[(i, j)]=(f, k)
        owner[(j, k)]=(f, i)
        owner[(k, i)]=(f, j)
    end
    frozen=Set((i, j)
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
    if m.crease_kinds[e]!=FLAT || !iszero(m.rest_angles[e]))
    candidates=Tuple{Float64, Int, Int, Int, Int, Float64, PointUV}[]
    threshold=isempty(level.path) ? 0.005 : clamp(level.radius/4, 0.002, 0.005)
    for p in pool
        tri=_hit_face(m, p)
        !isempty(level.regions) &&
            !any(r->all(v->in_panel(r, uv[v]), tri), level.regions) && continue
        i, j, k=tri
        a, b, c=uv[i], uv[j], uv[k]
        f=owner[(i, j)][1]
        min(sum(abs2, p-a), sum(abs2, p-b), sum(abs2, p-c))>=threshold^2 || continue
        score=_mesh_score((a, b, c, p), ((1, 2, 4), (2, 3, 4), (3, 1, 4)))
        score>0 && push!(candidates, (-score, f, 0, 0, 0, 0.0, p))
        for (u, v, l) in ((i, j, k), (j, k, i), (k, i, j))
            edge=minmax(u, v)
            edge in frozen && continue
            d=uv[v]-uv[u]
            t=sum((p-uv[u]) .* d)/sum(abs2, d)
            0.30<=t<=0.70 || continue
            q=uv[u]+t*d
            sum(abs2, p-q)<=0.04sum(abs2, d) || continue
            _mesh_covered(level, q) || continue
            min(t, 1-t)^2*sum(abs2, d)>=threshold^2 || continue
            g, r=get(owner, (v, u), (0, 0))
            g!=0 && !isempty(level.regions) &&
                !any(
                    reg->in_panel(reg, uv[l]) && in_panel(reg, uv[r]) &&
                         in_panel(reg, uv[u]) && in_panel(reg, uv[v]),
                    level.regions) && continue
            score=_mesh_score((uv[u], uv[v], uv[l], q), ((1, 4, 3), (4, 2, 3)))
            if g!=0
                score=min(score, _mesh_score((uv[v], uv[u], uv[r], q), (
                    (1, 4, 3), (4, 2, 3))))
            end
            score>0 || continue
            fraction=u<v ? t : 1-t
            # Stagger the preferred insertion sites in the middle 40%
            # of each edge. Pure angle maximisation on square stock
            # would always recover the original midpoint lattice.
            aim=0.3+0.4*_radical_inverse(edge[1]+3edge[2], 2)
            score/=1+150*(fraction-aim)^2
            push!(candidates, (-score, f, g, edge..., fraction, q))
        end
    end
    used=falses(length(m.triangles))
    splits=Dict{NTuple{2, Int}, Float64}()
    inside=Dict{NTuple{3, Int}, PointUV}()
    accepted=PointUV[]
    for (_, f, g, i, j, t, p) in sort!(candidates)
        (used[f] || (g!=0 && used[g])) && continue
        any(q->sum(abs2, p-q)<threshold^2, accepted) && continue
        push!(accepted, p)
        used[f]=true
        g==0 || (used[g]=true)
        if i==0
            inside[m.triangles[f]]=p
        else
            splits[(i, j)]=t
        end
        length(accepted)>=cap && break
    end
    isempty(accepted) && return m
    out=_adapt_edges(m, ContactData(m).edges, splits; limit = DENSE_LIMIT)
    isnothing(out) && return m
    isempty(inside) && return out
    faces=NTuple{3, Int}[]
    for tri in out.triangles
        if !haskey(inside, tri)
            push!(faces, tri)
            continue
        end
        i, j, k=tri
        p=inside[tri]
        push!(out.positions, _pin_sample(out.rest_uv, out.positions, tri, p))
        push!(out.velocities, _pin_sample(out.rest_uv, out.velocities, tri, p))
        push!(out.rest_uv, p)
        push!(out.pinned, false)
        v=length(out.rest_uv)
        push!(faces, (i, j, v), (j, k, v), (k, i, v))
    end
    return _mesh_rebuild(out, faces)
end

function _mesh_rebuild(m, faces)
    hinges=_extract_hinge_edges(faces)
    chains=Dict((i, j)=>[i, j] for (i, j, _, _) in m.hinge_edges)
    rest, kinds=_inherit_memory(m, chains, hinges)
    return SheetMesh(
        m.rest_uv, m.positions, m.velocities, faces, hinges, rest, kinds, m.pinned)
end

# A flat, registered sheet has one affine position and velocity field.
# On a loaded or contacting sheet keep each original face as a constraint.
function _local_retile(m, level, n)
    uv=m.rest_uv
    faces=copy(m.triangles)
    hinges=m.hinge_edges
    fixed=Set((i, j)
    for (e, (i, j, _, _)) in pairs(hinges)
    if m.crease_kinds[e]!=FLAT || !iszero(m.rest_angles[e]))
    for _ in 1:6
        allowed=filter(hinges) do (i, j, k, l)
            max(i, j, k, l)>n && _mesh_covered(level, (uv[i]+uv[j])/2) &&
                (isempty(level.regions) ||
                 any(r->all(v->in_panel(r, uv[v]), (i, j, k, l)), level.regions))
        end
        _retile_pass!(faces, allowed, m, fixed) || break
        hinges=_extract_hinge_edges(faces)
    end
    return hinges===m.hinge_edges ? m : _mesh_rebuild(m, faces)
end

# Double the direction angle to identify an edge with its reverse. The
# first four circular moments detect repeated directions without favouring
# specific axes. Comparing moments by an inner product cancels rotations.
function _edge_moments(a, b)
    v=b-a
    z=complex(v[1], v[2])^2/sum(abs2, v)
    return SVector(z, z*z, z^3, z^4)
end

# For each new vertex, the opposite edges in winding order identify
# all incident triangles. On a closed fan each neighbour occurs once
# as an edge's first vertex.
function _sample_fans(m, n)
    fans=[NTuple{2, Int}[] for _ in (n + 1):length(m.rest_uv)]
    for f in m.triangles, i in 1:3

        v=f[i]
        v>n && push!(fans[v - n], (f[mod1(i+1, 3)], f[mod1(i+2, 3)]))
    end
    return fans
end

# Balance mean and worst angle against agreement with the current
# direction distribution. Check signed altitude before dividing by an
# edge length, including trials that invert or collapse a child.
function _fan_quality(uv, fan, i, moments)
    worst=1.0
    total=0.0
    for (a, b) in fan
        s, h=_face_shape(uv, i, a, b)
        h>=ADAPT_ALTITUDE || return 0.0, -Inf
        worst=min(worst, s)
        total+=s-0.5real(sum(conj.(moments) .* _edge_moments(uv[i], uv[a])))
    end
    return worst, total/length(fan)+0.5worst
end

function _relax_samples!(m, n, level, extent)
    uv=m.rest_uv
    moments=sum(t->_edge_moments(uv[t[1]], uv[t[2]]), m.hinge_edges)/length(m.hinge_edges)
    changed=false
    for (k, fan) in pairs(_sample_fans(m, n))
        i=n+k
        p=uv[i]
        # Edge splitting never inserts on a protected hinge. Keep boundary
        # samples fixed too, and confine motion to full fans in the brush.
        (m.pinned[i] || isempty(fan) || !all(0 .< p .< extent)) && continue
        all(e->!m.pinned[e[1]] && _mesh_covered(level, uv[e[1]]), fan) || continue
        target=sum(e->uv[e[1]], fan)/length(fan)
        best=p
        initial, score=_fan_quality(uv, fan, i, moments)
        # Backtrack from a modest over-relaxation. A good fan must retain
        # 30 degrees and a narrower one must not get any narrower.
        for step in (1.2, 0.6, 0.3, 0.15)
            q=p+step*(target-p)
            _mesh_covered(level, q) || continue
            uv[i]=q
            worst, trial=_fan_quality(uv, fan, i, moments)
            if worst>=min(initial, 0.5) && trial>score+1e-12
                best, score=q, trial
            end
        end
        uv[i]=best
        changed |= best!=p
    end
    return changed
end

# The coarse sheet has already been checked for registration and zero
# velocity. Set each new position analytically, including the back face,
# so that another refinement still sees an exactly registered chart.
function _register_chart!(m, n, width, back)
    for i in (n + 1):length(m.rest_uv)
        u, v=m.rest_uv[i]
        m.positions[i]=Offset3(back ? width-u : u, v, 0)
    end
    return m
end

function _relax_chart(m, base, level, extent, back)
    n=length(base.rest_uv)
    for _ in 1:2
        _relax_samples!(m, n, level, extent) || break
        m=_local_retile(m, level, n)
    end
    # Test edge strain against the relaxed chart, not the pre-relaxation
    # positions. Re-register after sliding to remove interpolation roundoff.
    _register_chart!(m, n, extent[1], back)
    level.isotropic || return m
    balanced=_balance_samples(base, m, level, 32.0)
    return _register_chart!(balanced, n, extent[1], back)
end

function _quality_level(m, level; retile = false, relax = false)
    base=m
    pool=_mesh_candidates(m, level)
    n=length(m.rest_uv)
    limit=min(n+(level.automatic ? 32 : 96), DENSE_LIMIT)
    for _ in 1:3
        left=limit-length(m.rest_uv)
        left>0 || break
        next=_mesh_batch(m, level, pool, min(left, 32))
        next===m && break
        m=retile ? _local_retile(next, level, n) : next
    end
    if retile && relax && length(m.rest_uv)>n
        extent=PointUV(maximum(first, m.rest_uv), maximum(last, m.rest_uv))
        # Determine the chart side at a left-boundary material vertex.
        left=argmin(i->first(m.rest_uv[i]), 1:n)
        back=first(m.positions[left])>first(extent)/2
        return _relax_chart(m, base, level, extent, back)
    end
    return m
end

# Refinement along a span of support and its free edges preserves
# the deformed, piecewise-linear surface. No dihedral target is fitted.
function advance(b::BenchState, op::SupportSpan)
    free_sheet(b)
    m=b.mesh
    for p in (op.a, op.b)
        any(t->!t.panel && t.at==p, b.anchors) ||
            throw(ArgumentError("Select two existing point pins."))
    end
    cells=bench_panels(b.scores, m)
    adjacent(a, c) = any(panel->in_panel(panel, a) && in_panel(panel, c), cells)
    adjacent(op.a, op.b) || throw(ArgumentError("Use pins on a common face."))
    width=maximum(first, m.rest_uv)
    height=maximum(last, m.rest_uv)
    corners=(PointUV(0, 0), PointUV(width, 0), PointUV(0, height), PointUV(width, height))
    rays=[(; a, b = c) for a in (op.a, op.b) for c in corners if a!=c && adjacent(a, c)]
    sort!(rays; by = r->sum(abs2, r.a-r.b))
    pushfirst!(rays, (; op.a, op.b))
    for axis in rays
        m=_sample_chord(m, axis, PIN_LOCAL_ALTITUDE)
    end
    length(m.positions)>length(b.mesh.positions) ||
        throw(ArgumentError("No safe additional splits between these pins."))
    return with_anchors(b, b.anchors, m)
end
