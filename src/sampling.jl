include("mesh_brush.jl")
include("isotropic.jl")
include("balanced.jl")

function _sample_surface(m, level; budget = 64)
    return level.isotropic ? _balanced_refine(m, level; budget) :
           _isotropic_refine(m, level; budget)
end

# Refine on the material chart. The longest unconstrained edges receive
# midpoints, with at most one split per triangle in each pass.
function _refine_level(m, regions)
    for _ in 1:3
        uv=m.rest_uv
        metric(i, j, k, l) = _pressure_shape(uv, i, j, k, l) && (isempty(regions) ||
                              any(p->in_panel(p, (uv[i]+uv[j])/2), regions))
        m=_split_long_hinges(m, metric, 0.009, 32; limit = DENSE_LIMIT)
    end
    return m
end

"""Refine the requested material panels or a finite-radius stroke inside a panel."""
function refine_sheet(
        b, points; quality = false, path = PointUV[],
        radius = 0.0, relax = false, balanced = false, isotropic = false)
    m=b.mesh
    cells=bench_panels(b.scores, m)
    regions=[locate_panel(b.scores, p, stock(m); cells) for p in points]
    if !isempty(path)
        quality && 0.004<=radius<=0.08 || throw(ArgumentError("Invalid mesh brush radius."))
        foreach(at->bench_node(m, at), path)
        if balanced && isempty(regions)
            append!(regions, filter(p->in_panel(p, first(path)), cells))
            isempty(regions) && throw(ArgumentError("Start on the paper."))
        elseif isempty(regions)
            push!(regions, locate_panel(b.scores, first(path), stock(m); cells))
        end
    end
    level=SamplingLevel(regions, path, radius, quality, false, isotropic)
    width=maximum(first, m.rest_uv)
    registered=isempty(b.bonds) && all(eachindex(m.rest_uv)) do i
        u, v=m.rest_uv[i]
        # Interpolation at a pin can round the in-plane coordinates.
        # Even a tiny out-of-plane displacement still disables retessellation.
        p=m.positions[i]
        expected=Offset3(b.back ? width-u : u, v, 0)
        planar=relax && iszero(p[3]) && maximum(abs, p-expected)<=8eps(width)
        (p==expected || planar) && iszero(m.velocities[i])
    end
    if balanced && (!registered || !isempty(b.grips))
        # New vertices are part of the physical basis. Projecting the next
        # grip through the old parent would remove their bending modes.
        fine=_sample_surface(m, level)
        fine===m && throw(ArgumentError("No more safe subdivisions in this area."))
        state=_sampled_state(b, fine, level; balanced = true)
        # Held vertices must survive even on a completely flat sheet.
        return isempty(b.grips) ? state : _gripped(state, b.grips)
    end
    refined=relax && registered ? _quality_level(m, level; retile = true, relax = true) :
            quality ? _quality_level(m, level; retile = registered) :
            _refine_level(m, regions)
    refined===m && throw(ArgumentError("No more safe subdivisions in this area."))
    state=_sampled_state(b, refined, level)
    # A redistributed flat mesh is a new basis. Its faces can cross
    # parent edges and cannot be prolonged from a folded parent.
    return relax && registered ? with_grip(state, nothing, nothing) : state
end

function _sampled_state(b, refined, level; balanced = false)
    m=b.mesh
    apply_anchors!(refined, b.anchors)
    state=measure_sheet(b.scores, b.anchors, refined, b.moved, ShellWork(refined, b);
        back = b.back, spread = b.spread, bonds = b.bonds)
    parent=b.sampling
    !isnothing(parent) && parent.balanced!=balanced && (parent=nothing)
    levels=isnothing(parent) ? [level] : push!(copy(parent.levels), level)
    sampling=Sampling(isnothing(parent) ? m : parent.mesh, levels, balanced)
    return with_grip(state, nothing, sampling)
end

# Balanced levels are a fallback for pressure only. A drag always acts
# directly on their fine nodes, including the new bending modes.
_grip_sampling(b) = isnothing(b.sampling) || b.sampling.balanced ? nothing : b.sampling

# Consecutive explicit material refinements have a lossless parent.
# Use its basis to move the fingers without locking the bending mode.
# Rebuild the requested samples after each increment, including every
# transient frame. Pressure and release then solve on the full mesh.
function prolong_grip(m, levels, motion)
    fine=m
    for level in levels
        fine=level.quality ? _quality_level(fine, level) :
             _refine_level(fine, level.regions)
    end
    _sample_frames!(m, fine, motion)
    return fine
end

function _sample_frames!(m, fine, motion)
    if fine!==m && !isnothing(motion)
        n=length(m.positions)
        for frame in motion.frames
            resize!(frame, length(fine.positions))
        end
        for i in (n + 1):length(fine.positions)
            p=fine.rest_uv[i]
            face=_hit_face(m, p)
            for j in 1:motion.used
                frame=motion.frames[j]
                frame[i]=_pin_sample(m.rest_uv, frame, face, p)
            end
        end
    end
    return nothing
end

# Keep the support of a loaded crease on its conforming parent basis.
# Rebuild local samples only after springback, as for an explicit stroke.
function _sample_seated_panel(state, points, motion)
    m=state.mesh
    cells=bench_panels(state.scores, m)
    regions=[locate_panel(state.scores, p, stock(m); cells) for p in points]
    level=SamplingLevel(regions, PointUV[], 0.0, true, true)
    refined=_quality_level(m, level)
    refined===m && return state
    _sample_frames!(m, refined, motion)
    return _sampled_state(state, refined, level)
end
