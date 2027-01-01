# Two pads closing across a hinge have normalized separation 2cos(theta/2).
# Their potential is invariant to rigid motion and needs no table normal.
struct RidgeLoad
    fingers::Vector{GrabState}
    edges::Vector{NTuple{4, Int}}
    lengths::Vector{Float64}
    force::Float64
end

function springs!(g, H, x, load::RidgeLoad)
    cost=springs!(g, H, x, load.fingers)
    for (n, edge) in pairs(load.edges)
        i, j, k, l=edge
        scale=load.force*load.lengths[n]
        if isnothing(g) && isnothing(H)
            theta=dihedral_angle(x[i], x[j], x[k], x[l])
            cost+=scale*(1+cos(theta))
            continue
        end
        theta, a, b, c, d=dihedral_angle_and_grad(x[i], x[j], x[k], x[l])
        cost+=scale*(1+cos(theta))
        J=(a, b, c, d)
        torque=-scale*sin(theta)
        # Gauss-Newton metric of the pad separation, positive at a closed bend.
        stiffness=scale*sin(theta/2)^2
        for row in 1:4
            isnothing(g) || (g[edge[row]]+=torque*J[row])
            isnothing(H) && continue
            for col in 1:4
                add_block!(H, edge[row], edge[col], (stiffness*J[row])*transpose(J[col]))
            end
        end
    end
    return cost
end

function _bend_angle(m, e)
    i, j, k, l=m.hinge_edges[e]
    x=m.positions
    return dihedral_angle(x[i], x[j], x[k], x[l])
end

# Start with a bent edge under the brush. Only walk to aligned neighbours
# on the same material side of the bend, never to a second overlapping layer.
function _squeezed_edges(m, op, bonds)
    uv=m.rest_uv
    links=[Int[] for _ in uv]
    taps=op.bounded && length(op.path)==1
    degree=taps ? zeros(Int, length(uv)) : Int[]
    seed=0
    nearest=Inf
    for (e, edge) in pairs(m.hinge_edges)
        i, j, _, _=edge
        _brush_yields(m.crease_kinds[e], _bend_angle(m, e)) || continue
        # Count incident bends before footprint and restraint filtering.
        # An unselected branch still makes continuation ambiguous.
        if taps
            degree[i]+=1
            degree[j]+=1
        end
        all(v->m.pinned[v], edge) && continue
        a, b=uv[i], uv[j]
        follows_stroke(a, b, op.path) || continue
        d=length(op.path)==1 ? _mesh_distance2(first(op.path), (a, b)) :
          _mesh_distance2((a+b)/2, op.path)
        d<=op.radius^2 || continue
        !isempty(bonds) && _clamped_turn(m, e, bonds) && continue
        if !taps || _mesh_distance2((a+b)/2, op.path)<=op.radius^2
            push!(links[i], e)
            push!(links[j], e)
        end
        if d<nearest
            seed=e
            nearest=d
        end
    end
    seed>0 || throw(ArgumentError("Brush along a raised bend, or widen the brush."))
    edges=[seed]
    sign0=sign(_bend_angle(m, seed))
    i, j, _, _=m.hinge_edges[seed]
    for (prev, v) in ((i, j), (j, i))
        while true
            taps && degree[v]>=3 && break
            tangent=uv[v]-uv[prev]
            next=0
            tip=0
            best=cospi(1/8)
            for e in links[v]
                e in edges && continue
                sign0*_bend_angle(m, e)>0 || continue
                a, b, _, _=m.hinge_edges[e]
                n=a==v ? b : a
                delta=uv[n]-uv[v]
                alignment=sum(delta .* tangent)/(norm(delta)*norm(tangent))
                if alignment>best
                    next, tip, best=e, n, alignment
                end
            end
            next==0 && break
            push!(edges, next)
            prev, v=v, tip
        end
    end
    return edges
end

function advance(b::BenchState, op::Squeeze, motion = nothing)
    free_sheet(b; allow_fingers = true)
    isempty(b.grips) && throw(ArgumentError("Hold the paper before squeezing a bend."))
    m=deepcopy(b.mesh)
    bounds=PointUV(maximum(first, m.rest_uv), maximum(last, m.rest_uv))
    all(p->all(0 .<= p .<= bounds .+ PIN_EPSILON), op.path) ||
        throw(ArgumentError("Press within the sheet."))
    indices=_squeezed_edges(m, op, b.bonds)
    _squeeze_patch!(b, m, indices, motion; retry = true)
    return _gripped(bench_result(b, m, ShellWork(m, b; gap = COMPACT_GAP)), b.grips)
end

# When a short edge saturates, support the held material over the same
# 20 mm footprint as a coordinated grip. Lump pressure by triangle area
# so adding samples at a fingertip does not multiply its support.
function _squeeze_support!(fingers, m, w)
    centres=[s.vertex for s in fingers]
    append!(centres, findall(m.pinned))
    stiffness=_pad_load(m, w, .!m.pinned, 1e7)
    x=m.positions
    for i in eachindex(x)
        iszero(stiffness[i]) && continue
        r2=minimum(j->_normsq(x[i]-x[j]), centres)
        r2<0.020^2 || continue
        k=stiffness[i]*(1-r2/0.020^2)^2
        push!(fingers, GrabState(true, i, x[i], k))
    end
    return fingers
end

struct SupportedRidge
    ridge::RidgeLoad
    edges::Vector{NTuple{2, Int}}
    uv::Vector{PointUV}
end

function springs!(g, H, x, s::SupportedRidge)
    return springs!(g, H, x, s.ridge)+_grip_strain!(g, H, x, s.edges, s.uv)
end

# A stalled trial can contain accepted intermediate steps. Restore the
# positions and the playback cursor before changing support. Never retry a
# failed contact or strain check or write the failed trial's crease memory.
function _squeeze_patch!(b, m, indices, motion; retry = false)
    checkpoint=isnothing(motion) ? 0 : motion.used
    _squeeze_trial!(b, m, indices, motion, false) && return m
    if retry
        copyto!(m.positions, b.mesh.positions)
        isnothing(motion) || (motion.used=checkpoint)
        _squeeze_trial!(b, m, indices, motion, true) && return m
    end
    isnothing(motion) || (motion.used=checkpoint)
    throw(ArgumentError("This bend cannot close further. Move a grip or a pin."))
end

function _squeeze_trial!(b, m, indices, motion, supported)
    edges=m.hinge_edges[indices]
    lengths=[norm(m.rest_uv[i]-m.rest_uv[j]) for (i, j, _, _) in edges]
    w=supported ? first(soft_work(m, b, :light)) : _iron_work(m, b)
    fingers=GrabState[]
    for at in b.grips
        v=bench_node(m, at)
        push!(fingers, GrabState(true, v, m.positions[v], supported ? 160.0 : 24.0))
    end
    _check_edge_strain(m, w)
    if supported
        _squeeze_support!(fingers, m, w)
        isfinite(_grip_strain!(
            nothing, nothing, m.positions, w.contact.edges, m.rest_uv)) || return false
    end
    # Freeze the footprint across the line search. The pad only loads the
    # sheet during this gesture; any memory comes from actual closing work.
    for step in 1:10
        load=RidgeLoad(fingers, edges, lengths, 0.04*step)
        springs=supported ? SupportedRidge(load, w.contact.edges, m.rest_uv) : load
        minimize!(m.positions, w, GrabState(), 10; springs, glide = supported,
            motion, min_gap = 1e-9, strain_uv = m.rest_uv)
    end
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    moved=false
    for e in indices
        initial=_bend_angle(b.mesh, e)
        theta=_bend_angle(m, e)
        sign(initial)*theta>abs(initial)+deg2rad(0.25) || continue
        moved=true
        abs(theta)>max(pi/2, sign(theta)*m.rest_angles[e]) || continue
        m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
        m.rest_angles[e]=theta
    end
    return moved
end
