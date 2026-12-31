# For two triangles with no shared edge, choose the least-separating
# translation using surface normals and all edge cross products.
function _sep_axis(a, b, n, prev)
    t=_dot3(n, n)
    t>1e-32 || return prev
    n/=sqrt(t)
    x=map(p->_dot3(p, n), a)
    y=map(p->_dot3(p, n), b)
    lo=minimum(x)-maximum(y)
    hi=minimum(y)-maximum(x)
    max(lo, hi)>prev[1] || return prev
    lo>hi ? (lo, n) : (hi, -n)
end

function _separate!(x, t, u, h)
    v=t[1] in u ? t[1] : t[2] in u ? t[2] : t[3] in u ? t[3] : 0
    # Contract only the shared corner to exclude its obligatory contact.
    a=map(i->i==v ? 0.95x[i]+0.025*(x[t[1]]+x[t[2]]+x[t[3]]-x[i]) : x[i], t)
    b=map(i->i==v ? 0.95x[i]+0.025*(x[u[1]]+x[u[2]]+x[u[3]]-x[i]) : x[i], u)
    v>0 && (h*=0.05)
    (maximum(min.(a...)-max.(b...))>h || maximum(min.(b...)-max.(a...))>h) && return 0.0
    da=(a[2]-a[1], a[3]-a[2], a[1]-a[3])
    db=(b[2]-b[1], b[3]-b[2], b[1]-b[3])
    r=_sep_axis(a, b, _cross3(da[1], da[2]), (-Inf, zero(Offset3)))
    r[1]>=h && return 0.0
    r=_sep_axis(a, b, _cross3(db[1], db[2]), r)
    r[1]>=h && return 0.0
    for i in da, j in db

        r=_sep_axis(a, b, _cross3(i, j), r)
        r[1]>=h && return 0.0
    end
    gap, n=r
    isfinite(gap) || return 0.0
    # Push the offending supports to opposite sides of the same plane.
    m=0.5*(minimum(p->_dot3(p, n), a)+maximum(p->_dot3(p, n), b))
    for i in t
        i==v && continue
        d=0.5h+m-_dot3(x[i], n)
        d>0 && (x[i]+=0.65min(d, 0.000012)*n)
    end
    for i in u
        i==v && continue
        d=0.5h-m+_dot3(x[i], n)
        d>0 && (x[i]-=0.65min(d, 0.000012)*n)
    end
    return h-gap
end

function _clearance!(uv, x, tris, hinges; gap, iters = 400)
    pairs=Tuple{Int, Int}[]
    for j in eachindex(tris), i in 1:(j - 1)

        t, u=tris[i], tris[j]
        count(k->k in u, t)>=2 && continue
        a=map(k->x[k], t)
        b=map(k->x[k], u)
        (maximum(min.(a...)-max.(b...))>0.002 || maximum(min.(b...)-max.(a...))>0.002) &&
            continue
        length(pairs)<24000 ||
            throw(ArgumentError("This stack is too dense. Fold fewer layers."))
        push!(pairs, (i, j))
    end
    edges=unique([minmax(t[k], t[mod1(k+1, 3)]) for t in tris for k in 1:3])
    # Separate before opening near-closed hinges. An early angular
    # correction can force the wrong sign on a nested hairpin.
    for step in 1:iters
        worst=0.0
        for (i, j) in edges
            v=x[i]-x[j]
            l=sqrt(sum(abs2, uv[i]-uv[j]))
            r=sqrt(sum(abs2, v))
            delta=r-clamp(r, 0.975l, 1.025l)
            if !iszero(delta)
                v*=0.5delta/r
                x[i]-=v
                x[j]+=v
                worst=max(worst, abs(delta))
            end
        end
        if step>iters÷2
            for (i, j, k, l) in hinges
                a, gi, gj, gk, gl=dihedral_angle_and_grad(x[i], x[j], x[k], x[l])
                abs(a)<pi-0.0026 && continue
                excess=sign(a)*(abs(a)-pi+0.0026)
                q=excess/(sum(abs2, gi)+sum(abs2, gj)+sum(abs2, gk)+sum(abs2, gl))
                x[i]-=q*gi
                x[j]-=q*gj
                x[k]-=q*gk
                x[l]-=q*gl
                worst=max(worst, abs(excess)*0.01)
            end
        end
        for (i, j) in pairs
            d=_separate!(x, tris[i], tris[j], gap)
            worst=max(worst, d)
        end
        step>iters÷2 && worst<0.001gap && break
    end
end

# The usual incremental CCD assumes a separated starting state. A fold
# changes topology, so also test edges piercing a triangle interior.
function _pierces(p, q, a, b, c)
    u, v=b-a, c-a
    n=_cross3(u, v)
    s, t=_dot3(p-a, n), _dot3(q-a, n)
    s*t<0 || return false
    offset=p+(s/(s-t))*(q-p)-a
    d=_dot3(n, n)
    x=_dot3(_cross3(offset, v), n)
    y=_dot3(_cross3(u, offset), n)
    return min(x, y, d-x-y)>1e-10d
end

function _turn_safe(m)
    x=m.positions
    hinge_safe(x, x, m.hinge_edges) || return false
    data=ContactData(m)
    _edge_strain_ok(m, (; contact = data)) || return false
    _, _, gap=contact!(nothing, nothing, x, data, SEATED_GAP, CONTACT_K)
    gap>1e-6 || return false
    for (i, j, k) in m.triangles
        a, b, c=x[i], x[j], x[k]
        lo, hi=min.(a, b, c), max.(a, b, c)
        for (r, s) in data.edges
            (r==i || r==j || r==k || s==i || s==j || s==k) && continue
            p, q=x[r], x[s]
            maximum(max.(lo-max.(p, q), min.(p, q)-hi))>0 && continue
            _pierces(p, q, a, b, c) && return false
        end
    end
    return true
end
