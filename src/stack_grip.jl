# Tethers live only for the current stroke. The signed coordinates pick
# two material points once, before any part of the load is applied.
struct PadTether
    nodes::NTuple{4, Int}
    weights::NTuple{4, Float64}
    slack::Float64
    stiffness::Float64
    capped::Bool
end

struct StackGrip
    fingers::Vector{GrabState}
    ties::Vector{PadTether}
    edges::Vector{NTuple{2, Int}}
    uv::Vector{PointUV}
end

# A pin also bears on the nearly coincident sites beneath it. Use only
# one pin per site and keep the initial clearance, including at corners.
function _pin_tethers!(ties, m, pins)
    isempty(pins) && return
    x, uv=m.positions, m.rest_uv
    for i in eachindex(x)
        m.pinned[i] && continue
        j=argmin(v->_normsq(x[i]-x[v]), pins)
        gap=norm(x[i]-x[j])
        gap<0.001 && norm(uv[i]-uv[j])>0.010 || continue
        push!(ties, PadTether((i, j, j, j), (1.0, -1.0, 0.0, 0.0), gap, 250.0, false))
    end
end

# Use the pickup vertex normal throughout a search. Facing triangles on
# alternating layers can have opposite winding on the same side of a site.
function _pad_neighbors!(ties, m, i, normal, k)
    x, uv=m.positions, m.rest_uv
    best=(0.00095, 0.00095)
    close=(nothing, nothing)
    for tri in m.triangles
        i in tri && continue
        a, b, c=tri
        d, w=_closest_pair(Val(:vf), x[i], x[a], x[b], x[c])
        side=_dot3(normal, d)<0 ? 1 : 2
        r=norm(d)
        r<best[side] || continue
        norm(uv[i]+w[2]*uv[a]+w[3]*uv[b]+w[4]*uv[c])>0.008 || continue
        best=Base.setindex(best, r, side)
        close=Base.setindex(close, PadTether((i, a, b, c), w, r+0.00005, k, true), side)
    end
    for t in close
        isnothing(t) || push!(ties, t)
    end
end

function _stack_grip(m, w, ids, fingers)
    ties=PadTether[]
    pins=findall(m.pinned)
    _pin_tethers!(ties, m, pins)
    x=m.positions
    centers=vcat(pins, ids)
    normals=fill(zero(Offset3), length(x))
    for (i, j, k) in m.triangles
        n=_cross3(x[j]-x[i], x[k]-x[i])
        normals[i]+=n
        normals[j]+=n
        normals[k]+=n
    end
    for i in eachindex(x)
        d2=minimum(v->_normsq(x[i]-x[v]), centers)
        d2<0.020^2 || continue
        _pad_neighbors!(ties, m, i, normals[i], 100*(1-d2/0.020^2)^2)
    end
    return StackGrip(fingers, ties, w.contact.edges, m.rest_uv)
end

# Slack permits closure and free rotation. A soft pad slides under large
# shear, with a force limit of 0.1 N per sample at the center. The axial
# pin tethers have the same energy without the force cap.
function _pad_energy!(g, H, x, ties)
    E=0.0
    for t in ties
        d=zero(Offset3)
        for a in 1:4
            d+=t.weights[a]*x[t.nodes[a]]
        end
        r=norm(d)
        r>t.slack || continue
        delta=r-t.slack
        z=t.capped ? hypot(1.0, delta/0.001) : 1.0
        E+=t.stiffness*delta^2/(1+z)
        isnothing(g) && isnothing(H) && continue
        scale=t.stiffness*delta/(r*z)
        u=d/r
        B=(t.stiffness/z^3-scale)*u*transpose(u)
        for a in 1:4
            wa=t.weights[a]
            iszero(wa) && continue
            i=t.nodes[a]
            isnothing(g) || (g[i]+=(wa*scale)*d)
            isnothing(H) && continue
            for b in 1:4
                wab=wa*t.weights[b]
                iszero(wab) && continue
                j=t.nodes[b]
                add_block!(H, i, j, wab*B)
                for k in 1:3
                    H[3i - 3 + k, 3j - 3 + k]+=wab*scale
                end
            end
        end
    end
    return E
end

# A taut short edge can exhaust the line search before the load reaches
# a neighboring layer. Increase the marginal cost continuously over the
# last half of the strain allowance. Swept validation still runs separately.
function _grip_strain!(g, H, x, edges, uv)
    E=0.0
    k=500.0
    for (i, j) in edges
        d=x[i]-x[j]
        r=norm(d)
        length0=norm(uv[i]-uv[j])
        strain=r/length0-1
        abs(strain)>0.025 || continue
        t=(0.05-abs(strain))/0.025
        t>0 || return Inf
        width=0.025*length0
        E+=k*width^2*(t-1-log(t))
        isnothing(g) && isnothing(H) && continue
        u=d/r
        if !isnothing(g)
            f=(k*width*(1/t-1)*sign(strain))*u
            g[i]+=f
            g[j]-=f
        end
        if !isnothing(H)
            B=min(1e11, k/t^2)*u*transpose(u)
            add_block!(H, i, i, B)
            add_block!(H, j, j, B)
            add_block!(H, i, j, -B)
            add_block!(H, j, i, -B)
        end
    end
    return E
end

function springs!(g, H, x, load::StackGrip)
    E=springs!(g, H, x, load.fingers)
    E+=_pad_energy!(g, H, x, load.ties)
    return E+_grip_strain!(g, H, x, load.edges, load.uv)
end
