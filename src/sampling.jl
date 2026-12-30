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

function refine_sheet(b, points)
    m=b.mesh
    cells=bench_panels(b.scores, m)
    regions=[locate_panel(b.scores, p, stock(m); cells) for p in points]
    refined=_refine_level(m, regions)
    refined===m && throw(ArgumentError("No more safe subdivisions in this area."))
    apply_anchors!(refined, b.anchors)
    state=measure_sheet(b.scores, b.anchors, refined, b.moved, ShellWork(refined, b);
        back = b.back, spread = b.spread, bonds = b.bonds)
    parent=b.sampling
    levels=isnothing(parent) ? [regions] : push!(copy(parent.levels), regions)
    sampling=Sampling(isnothing(parent) ? m : parent.mesh, levels)
    return with_grip(state, nothing, sampling)
end

# Consecutive explicit midpoint refinements have a lossless parent.
# Use its basis to move the fingers without locking the bending mode.
# Rebuild the requested samples after each increment, including every
# transient frame. Pressure and release then solve on the full mesh.
function prolong_grip(m, levels, motion)
    fine=m
    for regions in levels
        fine=_refine_level(fine, regions)
    end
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
    return fine
end
