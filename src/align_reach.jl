# A material witness must share the terminal triangle of the proposed band.
# A point on a different layer can coincide in space while lying far away in UV.
function _reach_witness(m, sampled, i, j, v, goal)
    uv, x=m.rest_uv, m.positions
    a=sampled.rest_uv[i]
    delta=sampled.rest_uv[j]-a
    span=norm(delta)
    direction=delta/span
    tol=PIN_LOCAL_ALTITUDE
    witness=0
    for tri in sampled.triangles
        i in tri || continue
        for k in tri
            k<=length(uv) && k!=v && k!=witness || continue
            u=uv[k]-a
            # Extend at most one adjacent triangle, and by no more than the
            # resolved span. An interior point cannot stand in for an end.
            -span-tol<=sum(u .* direction)<=PIN_EPSILON || continue
            abs(_cross2(u, direction))<=tol || continue
            r=norm(uv[k]-uv[v])
            abs(norm(x[k]-x[v])-r)<=tol && abs(norm(x[k]-goal)-r)<=tol || continue
            witness==0 || return -1
            witness=k
        end
    end
    return witness
end

# With just one witness, the other end must already reach a free boundary.
# The two hand contacts must span the same distance in material and space.
function _reach_boundary(m, v, site, goal, rim)
    x, uv=m.positions, m.rest_uv
    target=0
    for i in eachindex(x)
        m.pinned[i] && i!=site && norm(x[i]-goal)<0.005 || continue
        abs(norm(x[i]-x[v])-norm(uv[i]-uv[v]))<=PIN_LOCAL_ALTITUDE || continue
        target==0 || return nothing
        target=i
    end
    target>0 || return nothing
    d=uv[target]-uv[v]
    norm(d)>=0.02 || return nothing
    a=uv[site]
    abs(norm(a-uv[target])-norm(a-uv[v]))<=PIN_LOCAL_ALTITUDE || return nothing
    t=PointUV(d[2], -d[1])/norm(d)
    sum((rim-a) .* t)<0 && (t=-t)
    extent=PointUV(maximum(first, uv), maximum(last, uv))
    for k in 1:2
        abs(t[k])>1e-10 || continue
        bound=t[k]>0 ? extent[k] : 0.0
        abs(rim[k]-bound)<=PIN_EPSILON || continue
        b=a+t*((bound-a[k])/t[k])
        norm(b-rim)<=PIN_LOCAL_ALTITUDE && all(0 .<= b .+ PIN_EPSILON) &&
            all(b .<= extent .+ PIN_EPSILON) && return b
    end
    return nothing
end

# The original and replacement cuts must split precisely the same edges,
# in contact-edge order. This also rules out joining two disconnected bands
# through an untouched triangle. Never retarget an old crease or a real fold.
function _reach_resample(m, sampled, a, b)
    uv=m.rest_uv
    axis=(; a, b)
    n=length(uv)
    for p in uv
        norm(p-a)>PIN_EPSILON && norm(p-b)>PIN_EPSILON || continue
        _within_score(axis, p) && return sampled
    end
    edges=ContactData(m).edges
    cuts=Dict{NTuple{2, Int}, Float64}()
    for (i, j) in edges
        params=_score_parameters(axis, uv[i], uv[j])
        isempty(params) && continue
        length(params)==1 || return sampled
        k=n+length(cuts)+1
        k<=length(sampled.rest_uv) || return sampled
        old=sampled.rest_uv[k]-uv[i]
        edge=uv[j]-uv[i]
        abs(_cross2(old, edge))<=PIN_EPSILON*norm(edge) &&
        sum(old .* (old-edge))<0 || return sampled
        t=only(params)
        norm(old-t*edge)<=PIN_LOCAL_ALTITUDE || return sampled
        e=searchsortedfirst(m.hinge_edges, (i, j, 0, 0))
        if e<=length(m.hinge_edges) && m.hinge_edges[e][1:2]==(i, j)
            iszero(m.rest_angles[e]) && m.crease_kinds[e]==FLAT &&
            abs(_bend_angle(m, e))<0.5 || return sampled
        end
        cuts[(i, j)]=t
    end
    n+length(cuts)==length(sampled.rest_uv) || return sampled
    out=_adapt_edges(
        m, edges, cuts; limit = DENSE_LIMIT, min_altitude = PIN_LOCAL_ALTITUDE/2)
    isnothing(out) && return sampled
    _swept_strain_ok(out.positions, out.positions, out.rest_uv, ContactData(out).edges) ||
        return sampled
    return out
end

# Replace only an already resolved single-finger arc. An exact material
# chord changes interpolation sites, never the starting geometry or memory.
function _align_reach(m, v, path, sampled)
    n=length(m.rest_uv)
    ids=(n + 1):length(sampled.rest_uv)
    2<=length(ids)<=32 && length(sampled.rest_uv)<=DENSE_LIMIT || return sampled
    any(m.pinned) && !m.pinned[v] || return sampled
    length(path)>=3 && all(frame->length(frame)==1, path) || return sampled
    offset=only(last(path))
    travel=norm(offset)
    travel>=0.02 || return sampled
    unit=offset/travel
    previous=0.0
    rise=0.0
    for frame in path
        step=only(frame)
        along=sum(step .* unit)
        previous-PIN_EPSILON<=along<=travel+PIN_EPSILON || return sampled
        rise=max(rise, norm(step-along*unit))
        previous=along
    end
    rise>=0.1travel || return sampled
    uv=sampled.rest_uv
    far(k) = argmax(i->sum(abs2, uv[i]-uv[k]), ids)
    i=far(first(ids))
    j=far(i)
    span=norm(uv[j]-uv[i])
    span>=0.2travel || return sampled
    d=(uv[j]-uv[i])/span
    all(k->abs(_cross2(d, uv[k]-uv[i]))<=PIN_LOCAL_ALTITUDE, ids) || return sampled
    goal=m.positions[v]+offset
    s=_reach_witness(m, sampled, i, j, v, goal)
    t=_reach_witness(m, sampled, j, i, v, goal)
    min(s, t)>=0 && s!=t || return sampled
    if s==0 || (t>0 && s>t)
        s, t=t, s
        i, j=j, i
    end
    m.pinned[s] || (t>0 && m.pinned[t]) || return sampled
    a=uv[s]
    b=t>0 ? uv[t] : _reach_boundary(m, v, s, goal, uv[j])
    isnothing(b) && return sampled
    span-PIN_EPSILON<=norm(a-b)<=2.5span || return sampled
    if t>0
        abs(norm(m.positions[s]-m.positions[t])-norm(a-b))<=PIN_LOCAL_ALTITUDE ||
            return sampled
    end
    return _reach_resample(m, sampled, a, b)
end
