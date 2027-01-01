# A flat-chart edge flip would also change the physical surface of a bent
# sheet. Instead choose samples on existing edges and compare the two new
# spokes with the prevailing directions in the selected material.
function _isotropic_moments(uv, edges, level)
    total=zero(SVector{4, ComplexF64})
    span=0.0
    for (i, j) in edges
        a, b=uv[i], uv[j]
        _mesh_covered(level, (a+b)/2) || continue
        d=norm(b-a)
        total+=d*_edge_moments(a, b)
        span+=d
    end
    # A nearly uniform distribution needs little additional steering.
    return total/max(0.25span, sum(abs, total), eps(Float64))
end

# i-j-k is CCW. Prefer well-shaped children on BOTH sides of a shared
# edge. In a narrow fan, splitting opposite the short side may preserve
# its small angle but must never make a new, more acute sliver.
function _isotropic_spoke(m, i, j, k, q, x, moments)
    uv=m.rest_uv
    a, b, c=uv[i], uv[j], uv[k]
    pts=(a, b, c, q)
    s1, h1=_face_shape(pts, 1, 4, 3)
    s2, h2=_face_shape(pts, 4, 2, 3)
    min(h1, h2)>=ADAPT_ALTITUDE || return 0.0
    sine=min(s1, s2)
    original, _=_face_shape(uv, i, j, k)
    sine+1e-12>=min(original, sind(18.0)) || return 0.0
    # Parent edge strains need not bound the strain along another direction.
    ref=sum(abs2, q-c)
    0.95^2*ref<=sum(abs2, x-m.positions[k])<=1.05^2*ref || return 0.0
    alignment=real(sum(conj.(moments) .* _edge_moments(q, c)))
    return (0.25+sine)*(1-0.65alignment)
end

# A small brush can lie strictly inside a coarse triangle. One interior
# point then gives the following passes three incident edges to work on.
function _isotropic_interior(m, level)
    uv=m.rest_uv
    for p in level.path
        _mesh_covered(level, p) || continue
        tri=_hit_face(m, p)
        all(i->m.pinned[i], tri) && continue
        pts=(uv[tri[1]], uv[tri[2]], uv[tri[3]], p)
        _mesh_score(pts, ((1, 2, 4), (2, 3, 4), (3, 1, 4)))>0 || continue
        x=_pin_sample(uv, m.positions, tri, p)
        all(tri) do i
            ref=sum(abs2, p-uv[i])
            0.95^2*ref<=sum(abs2, x-m.positions[i])<=1.05^2*ref
        end || continue
        out=_insert_face_pin(m, tri, p)
        isnothing(out) || return out
    end
    return m
end

function _isotropic_batch(m, level, cap)
    uv=m.rest_uv
    edges=ContactData(m).edges
    moments=_isotropic_moments(uv, edges, level)
    incident=Dict{NTuple{2, Int}, NTuple{2, Int}}()
    for (f, (i, j, k)) in pairs(m.triangles)
        incident[(i, j)]=(f, k)
        incident[(j, k)]=(f, i)
        incident[(k, i)]=(f, j)
    end
    order=Tuple{Float64, Int, Int, Int, Int, Float64}[]
    # A short brush needs off-centre spokes even on a tapering rim.
    spacing=isempty(level.path) ? 0.004 : clamp(level.radius/8, 0.002, 0.004)
    for (i, j) in edges
        m.pinned[i] && m.pinned[j] && continue
        a, b=uv[i], uv[j]
        v=b-a
        len2=sum(abs2, v)
        len2>=4spacing^2 || continue
        f, k=get(incident, (i, j), (0, 0))
        g, l=get(incident, (j, i), (0, 0))
        # Include perpendicular feet for obtuse fans, as well as staggered
        # sites to avoid repeatedly bisecting into a square lattice.
        foot(r) = iszero(r) ? 0.0 : sum((uv[r]-a) .* v)/len2
        jitter=0.32+0.36*_radical_inverse(i+3j, 2)
        best, t=0.0, 0.0
        for s in (0.5, 0.375, 0.625, 0.25, 0.75, 0.30, 0.70, jitter, foot(k), foot(l))
            min(s, 1-s)>=spacing/sqrt(len2) || continue
            q=a+s*v
            _mesh_covered(level, q) || continue
            x=m.positions[i]+s*(m.positions[j]-m.positions[i])
            p=f==0 ? Inf : _isotropic_spoke(m, i, j, k, q, x, moments)
            u=g==0 ? Inf : _isotropic_spoke(m, j, i, l, q, x, moments)
            # Bound the imbalance between the child lengths while still
            # permitting an off-centre sample near a tapering tip.
            merit=min(p, u)*(0.65+1.4s*(1-s))
            if merit>best
                best, t=merit, s
            end
        end
        best>0 && push!(order, (-best*len2, i, j, f, g, t))
    end

    # At most one new side per parent in each pass. Thus each score above
    # describes exactly the children that will be emitted by _adapt_edges.
    used=falses(length(m.triangles))
    splits=Dict{NTuple{2, Int}, Float64}()
    for (_, i, j, f, g, t) in sort!(order)
        (f!=0 && used[f] || g!=0 && used[g]) && continue
        splits[(i, j)]=t
        f!=0 && (used[f]=true)
        g!=0 && (used[g]=true)
        length(splits)>=cap && break
    end
    isempty(splits) && return m
    return something(_adapt_edges(m, edges, splits; limit = DENSE_LIMIT), m)
end

"""
    _isotropic_refine(m::SheetMesh, level; budget::Int=64) -> SheetMesh

Add free bending samples to a folded material region. Keep each new triangle
inside its old material chart, including a conforming split on the far side
of a selected crease. Original UVs, poses, velocities and hinge memories
survive. Return the input unchanged if no safe sample fits.
"""
function _isotropic_refine(m::SheetMesh, level; budget::Int = 64)::SheetMesh
    limit=min(length(m.rest_uv)+budget, DENSE_LIMIT)
    for pass in 1:4
        remaining=limit-length(m.rest_uv)
        remaining>0 || break
        next=_isotropic_batch(m, level, min(remaining, 24))
        next===m && pass==1 && (next=_isotropic_interior(m, level))
        next===m && break
        m=next
    end
    return m
end
