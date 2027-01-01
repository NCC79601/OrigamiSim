"""Fixed connectivity for self-contact. Edge order is independent of face traversal."""
struct ContactData
    faces::Vector{NTuple{3, Int}}
    edges::Vector{NTuple{2, Int}}
end

function ContactData(mesh::SheetMesh)
    edges = NTuple{2, Int}[]
    for (i, j, k) in mesh.triangles
        push!(edges, minmax(i, j), minmax(j, k), minmax(k, i))
    end
    return ContactData(copy(mesh.triangles), unique!(sort!(edges)))
end

include("contact_cache.jl")

@inline function _segment_weight(r, u)
    q = _dot3(u, u)
    return q > 0 ? clamp(_dot3(r, u)/q, 0.0, 1.0) : 0.0
end

@inline function _nearer_pair(x, y)
    return _dot3(x[1], x[1]) <= _dot3(y[1], y[1]) ? x : y
end

# The signed weights interpolate the first closest point minus the second.
# Clamping to closed features also covers boundary edges and vertices.
@inline function _closest_pair(::Val{:vf}, p, a, b, c)
    u, v, r = b-a, c-a, p-a
    n = _cross3(u, v)
    q = _dot3(n, n)
    if q > 0
        s = _dot3(_cross3(r, v), n)/q
        t = _dot3(_cross3(u, r), n)/q
        if s >= 0 && t >= 0 && s+t <= 1
            return (_dot3(r, n)/q)*n, (1.0, s+t-1, -s, -t)
        end
    end
    s = _segment_weight(r, u)
    t = _segment_weight(r, v)
    h = _segment_weight(p-b, c-b)
    ab = (r-s*u, (1.0, s-1, -s, 0.0))
    ac = (r-t*v, (1.0, t-1, 0.0, -t))
    bc = (p-b-h*(c-b), (1.0, 0.0, h-1, -h))
    return _nearer_pair(_nearer_pair(ab, ac), bc)
end

@inline function _closest_pair(::Val{:ee}, a, b, c, d)
    u, v, r = b-a, d-c, c-a
    n = _cross3(u, v)
    q = _dot3(n, n)
    # Below sqrt(eps) in sine, cross-product roundoff can turn disjoint
    # collinear segments into an apparent interior crossing. Fall back to
    # endpoint witnesses. CCD still verifies all four support inequalities.
    if q > eps(Float64)*_dot3(u, u)*_dot3(v, v)
        s = _dot3(_cross3(r, v), n)/q
        t = _dot3(_cross3(r, u), n)/q
        if 0 <= s <= 1 && 0 <= t <= 1
            return (-_dot3(r, n)/q)*n, (1-s, s, t-1, -t)
        end
    end
    # Parallel edges and out-of-segment minima have an endpoint witness.
    s = _segment_weight(-r, v)
    t = _segment_weight(b-c, v)
    h = _segment_weight(r, u)
    j = _segment_weight(d-a, u)
    acd = (-r-s*v, (1.0, 0.0, s-1, -s))
    bcd = (b-c-t*v, (0.0, 1.0, t-1, -t))
    cab = (h*u-r, (1-h, h, -1.0, 0.0))
    dab = (a-d+j*u, (1-j, j, 0.0, -1.0))
    return _nearer_pair(_nearer_pair(acd, bcd), _nearer_pair(cab, dab))
end

function _add_contact!(g, H, ids, r, w, d, gap, k, normal = k*(d-gap))
    # Distance has no unique gradient at zero. CCD keeps admissible paths separated.
    d > 0 || return
    n = r/d
    if g!==nothing
        force = normal*n
        @inbounds for i in 1:4
            g[ids[i]] += w[i]*force
        end
    end
    if H !== nothing
        @inbounds for j in 1:4, b in 1:3

            col = 3*ids[j]-3+b
            f = k*w[j]*n[b]
            for i in 1:4, a in 1:3

                H[3 * ids[i] - 3 + a, col] += f*w[i]*n[a]
            end
        end
    end
    return
end

@inline function _pair_energy!(g, H, x, ids, kind, gap, k, state, bonds, compressed = false)
    i, j, h, l = ids
    @inbounds r, w = _closest_pair(kind, x[i], x[j], x[h], x[l])
    d = sqrt(_dot3(r, r))
    e, count, closest = state
    if d<gap && bonds!==nothing
        gap=_bond_gap(kind, ids, w, gap, bonds)
    end
    if d < gap
        if compressed
            # The penalty force is bounded at zero distance. Under a stack
            # press that can stall the entire search at one contact. Keep
            # its onset stiffness, with logarithmic repulsion near zero.
            t=d/gap
            t>0 || return Inf, count+1, d
            e+=k*gap^2*(t-1-log(t))
            if g!==nothing || H!==nothing
                # Bound the search metric only, never the physical force.
                _add_contact!(g, H, ids, r, w, d, gap, min(1e10, k/t^2), k*(d-gap)/t)
            end
        else
            (g===nothing && H===nothing) || _add_contact!(g, H, ids, r, w, d, gap, k)
            e += 0.5*k*(gap-d)^2
        end
        count += 1
    end
    return e, count, min(closest, d)
end

"""
Accumulate the requested gradient and xyz-interleaved Gauss-Newton matrix of
the quadratic distance penalty or compressed contact barrier. Return joules, active primitive pairs, and
the nearest disjoint-feature distance in meters (Inf for no eligible pairs).
At a tie, use the first minimizing witness in a fixed traversal.
The optional solver cache restricts traversal to a conservative neighborhood.
With that cache the distance is capped at the penalty gap. Optional bonds
narrow the penalty only for witnesses within registered material overlap.
The broad phase and conservative advancement retain their original bounds.
"""
function contact!(
        gradient::Union{Nothing, Vector{Offset3}}, H::Union{Nothing, Matrix{Float64}},
        x::Vector{Offset3}, data::ContactData, gap::Float64, stiffness::Float64,
        cache::Union{Nothing, ContactCache} = nothing, bonds = nothing, compressed = false)
    state = (0.0, 0, cache===nothing ? Inf : gap)
    cache===nothing || _contact_candidates!(cache, x, nothing, data, gap)
    @inbounds for (row, (a, b, c)) in pairs(data.faces)
        lo = min.(x[a], x[b], x[c])
        hi = max.(x[a], x[b], x[c])
        for idx in _candidates(cache, row, length(x))
            i=Int(idx)
            p = x[i]
            maximum(max.(lo-p, p-hi)) >= max(gap, state[3]) && continue
            cache===nothing && (i==a || i==b || i==c) && continue
            state = _pair_energy!(
                gradient, H, x, (i, a, b, c), Val(:vf), gap, stiffness, state, bonds, compressed)
        end
    end
    @inbounds for i in eachindex(data.edges)
        a, b = data.edges[i]
        lo, hi = min.(x[a], x[b]), max.(x[a], x[b])
        for idx in _candidates(cache, length(data.faces)+i, i-1)
            j=Int(idx)
            c, d = data.edges[j]
            lower = max.(lo-max.(x[c], x[d]), min.(x[c], x[d])-hi)
            maximum(lower) >= max(gap, state[3]) && continue
            cache===nothing && (a==c || a==d || b==c || b==d) && continue
            state = _pair_energy!(
                gradient, H, x, (a, b, c, d), Val(:ee), gap, stiffness, state, bonds, compressed)
        end
    end
    return state
end

# Every pair of points on the two simplices is a convex combination of
# endpoint pairs. A fixed separating normal certifies a whole linear step
# up to the first endpoint pair whose projected distance reaches the guard.
@inline function _plane_time(r, dr, n, guard)
    h = _dot3(r, n)-guard
    h > 0 || return 0.0
    approach = -_dot3(dr, n)
    return approach > 0 ? h/approach : Inf
end

@inline function _safe_interval(::Val{:vf}, p, a, b, c, dp, da, db, dc, n, guard)
    return min(_plane_time(p-a, dp-da, n, guard), _plane_time(p-b, dp-db, n, guard),
        _plane_time(p-c, dp-dc, n, guard))
end

@inline function _safe_interval(::Val{:ee}, a, b, c, d, da, db, dc, dd, n, guard)
    return min(_plane_time(a-c, da-dc, n, guard), _plane_time(a-d, da-dd, n, guard),
        _plane_time(b-c, db-dc, n, guard), _plane_time(b-d, db-dd, n, guard))
end

const _CCD_EPS = 1.0e-13

# For every pair of corners the relative position and the proposed
# separating normal interpolate linearly. Their dot product is quadratic.
# Its three Bernstein coefficients bound it over the full interval.
# The interpolated normal has length at most one, so a positive lower
# bound on the projection is also a lower bound on separation.
@inline function _turning_plane(a, b, n, m, guard)
    return min(_dot3(a, n), _dot3(b, m), 0.5*(_dot3(a, m)+_dot3(b, n)))>guard
end

# The fixed support planes can advance very slowly when two nearly
# touching sheets rotate together. Try to certify a longer interval
# from the original pose. Never shorten the previously certified step.
function _glide_limit(kind, x, dx, ids, cap, gap, safe)
    i, j, k, l=ids
    a, b, c, d=x[i], x[j], x[k], x[l]
    r, _=_closest_pair(kind, a, b, c, d)
    v=norm(r)
    guard=max(_CCD_EPS, 0.05*min(gap, v))+1e-14
    v>guard || return safe
    n=r/v
    h=cap
    while h>safe && h>=1e-6
        p, q, y, z=a+h*dx[i], b+h*dx[j], c+h*dx[k], d+h*dx[l]
        s, _=_closest_pair(kind, p, q, y, z)
        u=norm(s)
        if u>guard
            m=s/u
            if _turning_plane(a-c, p-y, n, m, guard) &&
               _turning_plane(a-d, p-z, n, m, guard)
                if kind isa Val{:vf}
                    _turning_plane(a-b, p-q, n, m, guard) && return h
                elseif _turning_plane(b-c, q-y, n, m, guard) &&
                       _turning_plane(b-d, q-z, n, m, guard)
                    return h
                end
            end
        end
        h*=0.5
    end
    return safe
end

function _pair_limit(kind, x, dx, ids, cap, gap, glide = false)
    i, j, k, l = ids
    @inbounds begin
        a, b, c, d = x[i], x[j], x[k], x[l]
        da, db, dc, dd = dx[i], dx[j], dx[k], dx[l]
    end
    t = 0.0
    guard = _CCD_EPS
    for iteration in 1:16
        p, q, r, s = a+t*da, b+t*db, c+t*dc, d+t*dd
        v, _ = _closest_pair(kind, p, q, r, s)
        distance = sqrt(_dot3(v, v))
        if iteration == 1
            guard = max(_CCD_EPS, 0.05*min(gap, distance))
        end
        distance > guard || break
        dt = _safe_interval(kind, p, q, r, s, da, db, dc, dd, v/distance, guard)
        dt >= cap-t && return cap
        dt > 1.0e-14 || break
        t += dt
    end
    return glide && t<cap ? _glide_limit(kind, x, dx, ids, cap, gap, t) : t
end

"""
Bound the fraction of a linear trial step from a separated configuration.
Use swept boxes and conservative advancement for disjoint vertex-face and
edge-edge pairs. The penalty gap is soft. Only crossing is forbidden.
"""
function contact_limit(x::Vector{Offset3}, dx::Vector{Offset3}, data::ContactData,
        gap::Float64, cache::Union{Nothing, ContactCache} = nothing; glide = false)
    cache===nothing || _contact_candidates!(cache, x, dx, data, gap)
    cap = 1.0
    @inbounds for (row, (a, b, c)) in pairs(data.faces)
        p, q, r = x[a]+dx[a], x[b]+dx[b], x[c]+dx[c]
        lo = min.(x[a], x[b], x[c], p, q, r)
        hi = max.(x[a], x[b], x[c], p, q, r)
        for idx in _candidates(cache, row, length(x))
            i=Int(idx)
            u, v = x[i], x[i]+dx[i]
            maximum(max.(lo-max.(u, v), min.(u, v)-hi)) > _CCD_EPS && continue
            cache===nothing && (i==a || i==b || i==c) && continue
            cap = _pair_limit(Val(:vf), x, dx, (i, a, b, c), cap, gap, glide)
        end
    end
    @inbounds for i in eachindex(data.edges)
        a, b = data.edges[i]
        p, q = x[a]+dx[a], x[b]+dx[b]
        lo = min.(x[a], x[b], p, q)
        hi = max.(x[a], x[b], p, q)
        for idx in _candidates(cache, length(data.faces)+i, i-1)
            j=Int(idx)
            c, d = data.edges[j]
            r, s = x[c]+dx[c], x[d]+dx[d]
            lower = max.(lo-max.(x[c], x[d], r, s), min.(x[c], x[d], r, s)-hi)
            maximum(lower) > _CCD_EPS && continue
            cache===nothing && (a==c || a==d || b==c || b==d) && continue
            cap = _pair_limit(Val(:ee), x, dx, (a, b, c, d), cap, gap, glide)
        end
    end
    return cap
end
