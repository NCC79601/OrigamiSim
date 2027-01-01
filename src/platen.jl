# The work surface remains stiff. A compliant upper surface can keep
# moving while a nearly closed hinge redistributes load to its neighbours.
struct CompliantPlaten{T <: Union{Float64, Vector{Float64}}}
    height::Float64
    stiffness::T
    active::BitVector
end

function table!(g, H, x, platen::CompliantPlaten)
    cost=table!(g, H, x, Inf)
    @inbounds for i in eachindex(x)
        platen.active[i] || continue
        dz=x[i][3]-platen.height
        dz>0 || continue
        k=platen.stiffness isa Float64 ? platen.stiffness : platen.stiffness[i]
        cost+=0.5k*dz^2
        g===nothing || (g[i]+=Offset3(0, 0, k*dz))
        H===nothing || (H[3i, 3i]+=k)
    end
    return cost
end

# Junctions can be separated by long, unsampled triangles even when the
# adjacent creases are well resolved. Add a conforming strip of free nodes.
# No rest angle, edge classification or target position is prescribed.
function _raised_junctions(m)
    degree=zeros(Int, length(m.rest_uv))
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        abs(m.rest_angles[e])>=0.25 || m.crease_kinds[e] in (VALLEY, MOUNTAIN) || continue
        degree[i]+=1
        degree[j]+=1
    end
    width, height=maximum(first, m.rest_uv), maximum(last, m.rest_uv)
    return findall(eachindex(degree)) do i
        u, v=m.rest_uv[i]
        degree[i]>=3 && !m.pinned[i] && last(m.positions[i])>TABLE_SUPPORT_HEIGHT &&
            min(u, v, width-u, height-v)>PIN_LOCAL_ALTITUDE
    end
end

function _pressure_span(m)
    ids=_raised_junctions(m)
    length(ids)>=2 || return m
    uv=m.rest_uv
    closest=Inf
    pair=(0, 0)
    for i in ids, j in ids

        j>i || continue
        dist=norm(uv[i]-uv[j])
        if 2ADAPT_ALTITUDE<dist<closest
            closest=dist
            pair=(i, j)
        end
    end
    isfinite(closest) || return m
    i, j=pair
    return _sample_chord(m, (; a = uv[i], b = uv[j]), PIN_LOCAL_ALTITUDE;
        clearance = ADAPT_ALTITUDE, budget = 64)
end

function _restart_pressure!(motion, m)
    isnothing(motion) && return
    motion.used=0
    for frame in motion.frames
        resize!(frame, length(m.positions))
    end
end

function _platen_pass!(m, w, motion, loaded, z, k, steps, active)
    minimize!(m.positions, w, GrabState(), steps; ceiling = CompliantPlaten(z, k, active),
        motion, min_gap = 2e-7)
    _check_edge_strain(m, w)
    for i in eachindex(loaded)
        loaded[i] |= active[i] && last(m.positions[i])>z
    end
end

function _platen_work(m, b, gain)
    w=ShellWork(m, b; gap = min(b.gap, SEATED_GAP))
    w.p.mem_stiffness .*= gain
    w.p.mem_compliance ./= gain
    return w
end

# Retry from the unloaded state, without inheriting a failed solve's
# coordinates or plastic work. Only actual reactions can work the paper.
function _descend!(m, b, motion, active)
    _restart_pressure!(motion, m)
    w=_platen_work(m, b, 16.0)
    for e in eachindex(m.rest_angles)
        w.p.hinge_stiffness[e]*=m.crease_kinds[e]==FLAT ? 2.0 : 0.01
    end
    ids=findall(active)
    isempty(ids) && throw(ArgumentError("Widen the brush over free paper."))
    loaded=falses(length(m.positions))
    start=max(0.002, maximum(i->last(m.positions[i]), ids))
    n=ceil(Int, (start-0.002)/0.003)
    for z in range(start, 0.002; length = n+1)
        _platen_pass!(m, w, motion, loaded, z, 120.0, 8, active)
    end
    return w, loaded
end

# Like a pull, a point press leaves the last achieved pose for the next
# stroke. There is no persistent restraint. Relax and Flatten unload it.
function _point_press(b, op, motion)
    level=SamplingLevel(Vector{PointUV}[], op.path, op.radius, true, true, op.isotropic)
    fine=_sample_surface(_pressure_span(b.mesh), level; budget = 12)
    m=_private_patch(b, fine)
    active=BitVector([!m.pinned[i] && under_brush(m.rest_uv[i], op.path, op.radius)
                      for i in eachindex(m.rest_uv)])
    w, loaded=_descend!(m, b, motion, active)
    _platen_pass!(m, w, motion, loaded, 0.001, 500.0, 85, active)
    _check_bonds(m, w.bonds)
    _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded; footprint = op)
    return bench_result(b, m, ShellWork(m, b; gap = w.gap))
end

function _press_level(b, motion)
    m=_private_patch(b, _pressure_span(b.mesh))
    active=.!m.pinned
    w, loaded=_descend!(m, b, motion, active)
    _platen_pass!(m, w, motion, loaded, 0.002, 120.0, 150, active)
    maximum(last, m.positions)<=0.012 ||
        throw(ArgumentError("The stack is still raised. Open the pocket further before pressing."))
    # Work the bends in stages, restoring the natural bending modulus
    # before final seating and removing every temporary load at release.
    for _ in 1:2
        _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded)
        w=_platen_work(m, b, 12.0)
        _platen_pass!(m, w, motion, loaded, 0.0007, 500.0, 35, active)
    end
    _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded)
    w=ShellWork(m, b; gap = w.gap)
    return _unload_platen(b, m, w, 150, motion)
end

function _unload_platen(b, m, w, steps, motion)
    minimize!(m.positions, w, GrabState(), steps; motion)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    maximum(last, m.positions)<=0.012 ||
        throw(ArgumentError("The paper sprung back. Press the raised area locally first."))
    return bench_result(b, m, w)
end

# Consecutive brush refinements preserve the parent surface exactly.
# If they lock the descent, restart on that surface, apply the same UV
# requests to the seated shell and solve the free fine mesh again.
function _resample_press(b, motion, sampling)
    source=with_anchors(b, b.anchors, deepcopy(sampling.mesh))
    seated=_press_level(source, motion)
    fine=seated.mesh
    for level in sampling.levels
        next=_sample_surface(fine, level)
        next===fine && throw(ArgumentError("No space for the requested refinement."))
        fine=next
        apply_anchors!(fine, b.anchors)
    end
    _sample_frames!(seated.mesh, fine, motion)
    w=ShellWork(fine, b; gap = seated.gap)
    _check_edge_strain(fine, w)
    return _unload_platen(b, fine, w, 85, motion)
end

function _compliant_press(b, motion)
    try
        return _press_level(b, motion)
    catch err
        sampling=b.sampling
        err isa ArgumentError && !isnothing(sampling) && sampling.balanced || rethrow()
        return _resample_press(b, motion, sampling)
    end
end
