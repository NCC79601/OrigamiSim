# Work in a temporary flat chart. Opposite corners across an almost
# closed hinge lie on the same side in the chart. UV lengths therefore
# identify matching locations even on layers far apart in the sheet.
# No solver position, rest angle or crease label comes from this chart.
function _stack_field(m, v, g)
    uv, x=m.rest_uv, m.positions
    opposite=Dict{NTuple{2, Int}, Int}()
    for (i, j, k) in m.triangles
        _cross2(uv[j]-uv[i], uv[k]-uv[i])>0 || return nothing
        opposite[(i, j)]=k
        opposite[(j, k)]=i
        opposite[(k, i)]=j
    end
    flat=zero(uv)
    seen=falses(length(x))
    a, b, c=first(m.triangles)
    for i in (a, b, c)
        flat[i]=uv[i]
        seen[i]=true
    end
    queue=[(a, b, c), (b, c, a), (c, a, b)]
    visited=Set{NTuple{2, Int}}()
    folded=false
    for (i, j, k) in queue
        key=minmax(i, j)
        key in visited && continue
        push!(visited, key)
        l=get(opposite, (j, i), 0)
        l==0 && continue
        theta=abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        min(theta, pi-theta)<=0.5 || return nothing
        folded |= theta>pi/2
        u, q=uv[j]-uv[i], uv[l]-uv[i]
        e=flat[j]-flat[i]
        normal=PointUV(-e[2], e[1])
        side=sign(sum(normal .* (flat[k]-flat[i])))
        scale=(theta>pi/2 ? 1 : -1)*side*abs(_cross2(u, q))
        p=flat[i]+(e*sum(u .* q)+normal*scale)/sum(abs2, u)
        if seen[l]
            # Real stacks need not close exactly. Reject mismatched loops
            # and triangles that have flipped or collapsed in the chart.
            norm(p-flat[l])<=2ADAPT_ALTITUDE || return nothing
            ratio=sum(normal .* (flat[l]-flat[i]))/scale
            0.8<=ratio<=1.2 || return nothing
        else
            flat[l]=p
            seen[l]=true
        end
        push!(queue, (i, l, j), (l, j, i))
    end
    folded && all(seen) || return nothing
    d=flat[g]-flat[v]
    span=sqrt(sum(abs2, d))
    span>=0.02 || return nothing
    return [sum((p-flat[v]-d/2) .* d)/span for p in flat]
end

# Certify the surface swept by a diagonal exchange. A temporary vertex
# at the material intersection splits the quadrilateral into four faces.
# Interpolating its two spatial positions covers both triangulations.
function _stack_flip_safe(m, i, j, k, l)
    uv=m.rest_uv
    u, q, z=uv[j]-uv[i], uv[k]-uv[i], uv[l]-uv[k]
    det=_cross2(u, z)
    t=_cross2(q, z)/det
    s=_cross2(q, u)/det
    0<t<1 && 0<s<1 || return false
    tmp=_adapt_edges(m, ContactData(m).edges, Dict((i, j)=>t);
        limit = DENSE_LIMIT, min_altitude = 0.0)
    isnothing(tmp) && return false
    x=tmp.positions
    y=copy(x)
    y[end]=x[k]+s*(x[l]-x[k])
    norm(y[end]-x[end])<COMPACT_GAP/2 || return false
    data=ContactData(tmp)
    return _swept_strain_ok(x, y, tmp.rest_uv, data.edges) &&
           hinge_safe(x, y, tmp.hinge_edges) &&
           contact_limit(x, y-x, data, CONTACT_GAP; glide = true)==1
end

# A fan of nearly coplanar triangles crossing the band beside a vertex
# can leave a row of unusably thin children. Route a spoke to the vertex
# on the band when the resulting faces are convex and the move is safe.
function _stack_retile(m, field)
    uv=m.rest_uv
    current=m
    # Bound collision checks even when many candidate flips are blocked.
    checks=0
    while checks<12
        faces=current.triangles
        left=Dict{NTuple{2, Int}, Int}()
        for (f, (i, j, k)) in pairs(faces)
            left[(i, j)]=left[(j, k)]=left[(k, i)]=f
        end
        changed=false
        for (e, (i, j, k, l)) in pairs(current.hinge_edges)
            a, b=field[i], field[j]
            a*b<0 && PIN_LOCAL_ALTITUDE<min(abs(a), abs(b))<PIN_SPATIAL_RADIUS || continue
            min(abs(field[k]), abs(field[l]))<=PIN_LOCAL_ALTITUDE || continue
            any(p->m.pinned[p], (i, j, k, l)) && continue
            current.crease_kinds[e]==FLAT && iszero(current.rest_angles[e]) || continue
            abs(_bend_angle(current, e))<0.01 || continue
            h=min(last(_face_shape(uv, k, l, j)), last(_face_shape(uv, l, k, i)))
            h>PIN_LOCAL_ALTITUDE/2 || continue
            r=norm(m.positions[k]-m.positions[l])/norm(uv[k]-uv[l])
            abs(1-r)<0.05 || continue
            checks+=1
            checks>12 && return current
            _stack_flip_safe(current, i, j, k, l) || continue
            next=copy(faces)
            next[left[(i, j)]]=(k, l, j)
            next[left[(j, i)]]=(l, k, i)
            current=_mesh_rebuild(current, next)
            changed=true
            break
        end
        changed || break
    end
    return current
end

# Respect the same cut on every contacting layer. The handles define
# where resolution may be useful, not where the sheet must turn.
function _stack_strip(m, v::Int, g::Int)
    length(m.positions)<DENSE_LIMIT && !isempty(m.triangles) || return m
    field=_stack_field(m, v, g)
    isnothing(field) && return m
    sheet=_stack_retile(m, field)
    if sheet!==m
        field=_stack_field(sheet, v, g)
        isnothing(field) && return m
    end
    edges=ContactData(sheet).edges
    cuts=Dict{NTuple{2, Int}, Float64}()
    for (i, j) in edges
        a, b=field[i], field[j]
        a*b<0 && min(abs(a), abs(b))>PIN_LOCAL_ALTITUDE || continue
        cuts[(i, j)]=a/(a-b)
    end
    isempty(cuts) && sheet===m && return m
    length(cuts)+length(m.positions)<=DENSE_LIMIT || return m
    out=_adapt_edges(sheet, edges, cuts; limit = DENSE_LIMIT,
        min_altitude = PIN_LOCAL_ALTITUDE/2)
    isnothing(out) && return m
    _swept_strain_ok(out.positions, out.positions, out.rest_uv, ContactData(out).edges) ||
        return m
    return out
end
