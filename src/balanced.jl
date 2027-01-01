# On an infinitesimal cylinder, the two face slopes jump by n'Qn
# at unit curvature across this edge. Resolve that quadratic in the
# local edge frame, then rotate its angular harmonics to material UV.
function _cylinder_modes(uv, edge)
    i, j, k, l=edge
    a, b=uv[i], uv[j]
    e=b-a
    d=norm(e)
    axis=e/d
    r=uv[k]-(a+b)/2
    s=uv[l]-(a+b)/2
    h, t=abs(_cross2(axis, r)), abs(_cross2(axis, s))
    u, v=sum(axis .* r), sum(axis .* s)
    xx=((u*u-d*d/4)/h+(v*v-d*d/4)/t)/2
    yy=(h+t)/2
    q=(xx+yy)/2
    w=complex((xx-yy)/2, (u-v)/2)*complex(axis[1], axis[2])^2
    # The squared jump contains only orders zero, two and four. Weight
    # with the same geometry factor used by the stock bending energy.
    b2=2q*w
    b4=w*w/2
    return (3d/yy)*SVector(q*q+abs2(w)/2, real(b2), imag(b2), real(b4), imag(b4))
end

function _sample_tangent(uv, face, p)
    for j in 1:3
        a=uv[face[j]]
        v=uv[face[mod1(j+1, 3)]]-a
        d=norm(v)
        abs(_cross2(p-a, v))<=1e-12*d && return v/d
    end
    return zero(PointUV)
end

function _edge_modes(uv, i, j)
    a, b=uv[i], uv[j]
    d=norm(a-b)
    z=_edge_moments(a, b)
    return d*SVector(1.0, real(z[1]), imag(z[1]), real(z[2]), imag(z[2]),
        real(z[3]), imag(z[3]), real(z[4]), imag(z[4]))
end

# The squared nonconstant Fourier coefficients divided by the squared
# mean give twice the relative variance over all curvature directions.
function _mode_bias(c)
    return (sum(abs2, c)-c[1]^2)/c[1]^2
end

# A smaller variance can still conceal a narrow directional peak. Probe
# the predicted extremes over a half turn before accepting the entire pass.
function _mode_ratio(c)
    lo, hi=extrema(0:2:178) do angle
        s, t=sincosd(2angle)
        c[1]+c[2]*t+c[3]*s+c[4]*(t*t-s*s)+c[5]*2s*t
    end
    return lo>0 ? hi/lo : Inf
end

# Scale the edge term by the starting mechanical bias. At 0.1 squared
# edge bias the two terms have equal weight. A nearly uniform shell
# should have little incentive to move for purely visual improvement.
function _mode_cost(c, z, start)
    return _mode_bias(c)+10*_mode_bias(start)*_mode_bias(z)+0.5*(c[1]/start[1]-1)^2
end

function _balanced_fan(m, i, fan, floors, x)
    uv=m.rest_uv
    for (k, (a, b)) in pairs(fan)
        sine, h=_face_shape(uv, i, a, b)
        h>=ADAPT_ALTITUDE && sine>=floors[k] || return false
        for j in (a, b)
            ref=sum(abs2, uv[j]-uv[i])
            0.95^2*ref<=sum(abs2, x-m.positions[j])<=1.05^2*ref || return false
        end
    end
    return true
end

# A parent edge can carry a fold even without an imprint. Only slide a
# new edge sample along that edge. Interior samples have two freedoms.
function _balance_position!(m, base, i, patch, level, total, moments, start, step)
    (; fan, edges, spokes, floors, tri)=patch
    uv=m.rest_uv
    p=uv[i]
    axis=_sample_tangent(base.rest_uv, tri, p)
    free=iszero(axis)
    v=base.rest_uv[tri[2]]-base.rest_uv[tri[1]]
    u=v/norm(v)
    dirs=free ? (u, PointUV(-u[2], u[1])) : (axis, axis)
    best=p
    score=_mode_cost(total, moments, start)
    result=total
    bestz=moments
    width=Inf
    for (a, b) in fan
        width=min(width, norm(uv[a]-p), norm(uv[b]-p))
    end

    # Subtract all affected hinges once, including those where i is an
    # opposite vertex. Trial moves now only visit the local stencil.
    baseline=total
    for e in edges
        baseline-=_cylinder_modes(uv, e)
    end
    packed=moments
    for (j, inside) in spokes
        inside && (packed-=_edge_modes(uv, i, j))
    end
    for j in 1:(free ? 2 : 1), multiplier in (1.0, -1.0, 0.4, -0.4)

        q=p+(width*step*multiplier)*dirs[j]
        _mesh_covered(level, q) || continue
        # Never improve the score by moving a hinge in or out of the brush.
        all(spokes) do (k, inside)
            inside==_mesh_covered(level, (q+uv[k])/2)
        end || continue
        x=_pin_sample(base.rest_uv, base.positions, tri, q)
        uv[i]=q
        _balanced_fan(m, i, fan, floors, x) || continue
        next=baseline
        for e in edges
            next+=_cylinder_modes(uv, e)
        end
        z=packed
        for (k, inside) in spokes
            inside && (z+=_edge_modes(uv, i, k))
        end
        cost=_mode_cost(next, z, start)
        if cost<score-1e-10
            best, score, result, bestz=q, cost, next, z
        end
    end
    uv[i]=best
    if best!=p
        m.positions[i]=_pin_sample(base.rest_uv, base.positions, tri, best)
        m.velocities[i]=_pin_sample(base.rest_uv, base.velocities, tri, best)
    end
    return result, bestz
end

"""
    _balanced_refine(base::SheetMesh, level; budget::Int=64) -> SheetMesh

Refine a folded material brush, then reduce directional bending bias
without changing connectivity, moving original samples or modifying
any hinge properties. All trial positions are in material metres.
Preserve the first refinement if no safe improvement is found.
"""
function _balanced_refine(base::SheetMesh, level; budget::Int = 64)::SheetMesh
    return _balance_samples(base, _isotropic_refine(base, level; budget), level, 20.0)
end

function _balance_samples(base, coarse, level, angle)
    threshold=sind(angle)
    coarse===base && return base
    n=length(base.rest_uv)
    fans=_sample_fans(coarse, n)
    uv=coarse.rest_uv
    incident=[NTuple{4, Int}[] for _ in fans]
    total=zero(SVector{5, Float64})
    for e in coarse.hinge_edges
        _mesh_covered(level, (uv[e[1]]+uv[e[2]])/2) || continue
        total+=_cylinder_modes(uv, e)
        for i in e
            i>n && push!(incident[i - n], e)
        end
    end
    total[1]>eps(Float64) || return coarse
    moments=zero(SVector{9, Float64})
    neighbors=[Tuple{Int, Bool}[] for _ in fans]
    for (i, j) in ContactData(coarse).edges
        inside=_mesh_covered(level, (uv[i]+uv[j])/2)
        inside && (moments+=_edge_modes(uv, i, j))
        i>n && push!(neighbors[i - n], (j, inside))
        j>n && push!(neighbors[j - n], (i, inside))
    end
    patches=map(eachindex(fans)) do k
        fan=fans[k]
        tri=_hit_face(base, uv[n + k])
        floors=[min(threshold, _face_shape(uv, n+k, a, b)[1])-1e-12 for (a, b) in fan]
        return (; fan, edges = incident[k], spokes = neighbors[k], floors, tri)
    end

    # The trial mesh shares read-only topology and keeps a cheap rollback.
    m=SheetMesh(copy(uv), copy(coarse.positions), copy(coarse.velocities),
        coarse.triangles, coarse.hinge_edges, coarse.rest_angles, coarse.crease_kinds, coarse.pinned)
    start=total
    for step in (0.15, 0.10, 0.05), (k, patch) in pairs(patches)

        (isempty(patch.edges)||m.pinned[n + k]) && continue
        total, moments=_balance_position!(
            m, base, n+k, patch, level, total, moments, start, step)
    end
    # Guard the mechanical result independently of the edge term. A
    # uniform response obtained by large stiffening is not helpful.
    _mode_bias(total)<_mode_bias(start) && abs(total[1]/start[1]-1)<=0.1 || return coarse
    _mode_ratio(total)<=_mode_ratio(start) || return coarse
    return m
end
