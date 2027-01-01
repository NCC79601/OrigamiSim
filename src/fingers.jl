# A frame is relative to the achieved pickup positions. All its targets
# advance together. No hinge, panel or axis is inferred from these points.
function read_move(raw)
    frames=field(raw, "path")
    frames isa AbstractVector && 1<=length(frames)<=24 ||
        throw(ArgumentError("Expected 1 to 24 sets of fingertip targets."))
    path=Vector{Offset3}[]
    total=0.0
    for frame in frames
        frame isa AbstractVector && 1<=length(frame)<=MAX_FINGERS &&
        (isempty(path) || length(frame)==length(last(path))) ||
            throw(ArgumentError("Give each finger one target."))
        offsets=Offset3[bench_delta(v) for v in frame]
        total+=isempty(path) ? maximum(norm, offsets) : maximum(norm, offsets-last(path))
        total<=1.2+1e-12 || throw(ArgumentError("Move the fingers in shorter strokes."))
        push!(path, offsets)
    end
    touch=haskey(raw, "touch") ? read_touch(raw) : :firm
    steady=flag(raw, "steady")
    force_only=flag(raw, "forceOnly")
    steady && ((!force_only && touch!=:feather) || length(first(path))!=1) &&
        throw(ArgumentError("Steady a single supported grip."))
    adaptive=flag(raw, "adaptive")
    adaptive && !steady && throw(ArgumentError("Sampling needs a steady grip."))
    swept=flag(raw, "swept")
    glide=flag(raw, "glide")
    glide && !swept && throw(ArgumentError("Gliding requires a swept move."))
    force_only && !glide && throw(ArgumentError("Force-only moves require swept gliding."))
    narrow=flag(raw, "narrow")
    narrow && !(adaptive && force_only) &&
        throw(ArgumentError("Narrow sampling requires an adaptive force-only move."))
    packet=flag(raw, "packet")
    packet && !narrow &&
        throw(ArgumentError("Stack sampling requires a narrow adaptive move."))
    align_samples=flag(raw, "alignSamples")
    align_samples && !narrow &&
        throw(ArgumentError("Sample alignment needs a narrow adaptive move."))
    stack_grip=flag(raw, "stackGrip")
    stack_grip && (!force_only || length(first(path))<2) &&
        throw(ArgumentError("Grip a stack with at least two fingers in a swept force-only move."))
    return MoveHands(
        path, touch, steady, adaptive, swept, glide, force_only,
        narrow, packet, align_samples, stack_grip)
end

# Lower the *incremental* resistance of worked creases during manipulation.
# Neither the stored memory nor the unloaded shell parameters change.
function finger_work(m, b)
    w=ShellWork(m, b; gap = min(b.gap, SEATED_GAP))
    w.p.mem_stiffness .*= 12
    w.p.mem_compliance ./= 12
    for e in eachindex(m.rest_angles)
        if m.crease_kinds[e] in (PRESSED, FLAT) && abs(m.rest_angles[e])>=0.5
            w.p.hinge_stiffness[e]*=0.02
        end
    end
    return w
end

# A light fingertip can move a flap while the palm steadies the rest.
# A site cannot stay still if any target would pull it farther from the
# fingertip than its material distance. Fade out the temporary support
# across one drag increment, weighting by lumped area.
function _steady_palm!(springs, m, w, v, path, stride)
    weights=w.p.base_inv_mass
    areal_mass=BENCH_MATERIAL.density*BENCH_MATERIAL.bending_thickness
    grip=m.positions[v]
    for i in eachindex(m.positions)
        (i==v || m.pinned[i]) && continue
        delta=m.positions[i]-grip
        reach=norm(m.rest_uv[i]-m.rest_uv[v])
        excess=maximum(step->norm(delta-only(step))-reach, path)
        weight=clamp(2-excess/stride, 0.0, 1.0)
        weight>0 || continue
        push!(springs, GrabState(true, i, m.positions[i], 18000.0*weight/(weights[i]*areal_mass)))
    end
end

# Keep the same manipulation shell and timestep across grip strengths.
# Historical gestures keep their original compliance and sampling.
function _move_work(m, b, op)
    if op.force_only
        w, _, stride=soft_work(m, b, :light)
        drive=op.touch==:firm ? 160.0 : first(touch_profile(op.touch))
        return w, drive, stride
    end
    return op.touch==:firm ? (finger_work(m, b), 160.0, 0.005) : soft_work(m, b, op.touch)
end

function advance(b::BenchState, op::MoveHands, motion = nothing)
    ids=[bench_node(b.mesh, at) for at in b.grips]
    !isempty(ids) && all(f->length(f)==length(ids), op.path) ||
        throw(ArgumentError("Set one target for each held point."))
    glide=op.glide && b.gap<=COMPACT_GAP
    steady=op.steady && (op.force_only || op.touch==:feather) && length(ids)==1 &&
           !isempty(b.anchors)
    surface=b.mesh
    if steady && op.adaptive
        sample=op.narrow ? _narrow_strip : op.force_only ? _reach_strip : _taut_band
        surface=sample(b.mesh, only(ids), op.path)
        if op.align_samples && surface!==b.mesh && isempty(b.bonds) &&
           all(a->!a.panel, b.anchors)
            surface=_align_reach(b.mesh, only(ids), op.path, surface)
        end
        if op.packet && surface===b.mesh
            surface=_packet_strip(b, only(ids), op.path)
        end
    end
    m=_private_patch(b, surface)
    surface===b.mesh || _restart_pressure!(motion, m)
    w, drive, stride=_move_work(m, b, op)
    saved=similar(m.positions)
    origins=m.positions[ids]
    prev=origins
    springs=Vector{GrabState}(undef, length(ids))
    steady && _steady_palm!(springs, m, w, only(ids), op.path, stride)
    load=op.stack_grip ? _stack_grip(m, w, ids, springs) : springs
    for offsets in op.path
        dest=origins+offsets
        steps=max(1, ceil(Int, maximum(norm, dest-prev)/stride))
        for j in 1:steps
            for (i, v) in pairs(ids)
                target=prev[i]+(j/steps)*(dest[i]-prev[i])
                springs[i]=GrabState(true, v, target, drive)
            end
            _pressure_trial!(
                m, w, saved, Inf, load, motion;
                initial_steps = 7, swept = op.swept, glide) ||
                throw(ArgumentError("The paper is taut. Bring the targets closer."))
        end
        prev=dest
    end
    if op.stack_grip
        minimize!(m.positions, w, GrabState(), 180; springs = load,
            strain_uv = m.rest_uv, glide, motion)
        _check_edge_strain(m, w)
    elseif steady
        _pressure_trial!(
            m, w, saved, Inf, springs, motion; initial_steps = 50, swept = op.swept, glide) ||
            throw(ArgumentError("The paper is taut. Bring the targets closer."))
    end
    _check_bonds(m, w.bonds)
    return _gripped(bench_result(b, m, ShellWork(m, b; gap = w.gap)), b.grips)
end

# A narrow brush can fall entirely between coarse vertices. Give it a
# conforming load site without moving a finger or inventing a crease.
function _held_patch(b, op, motion)
    m=b.mesh
    level=SamplingLevel(Vector{PointUV}[], op.path, op.radius, true, true, true)
    covered(i) = !m.pinned[i] && under_brush(m.rest_uv[i], op.path, op.radius)
    count(covered, eachindex(m.rest_uv))>=3 && return deepcopy(m)
    fine=_sample_surface(m, level; budget = 12)
    if !any(i->!fine.pinned[i] && under_brush(fine.rest_uv[i], op.path, op.radius),
        eachindex(fine.rest_uv))
        fine, _=_pin_site(b, first(op.path), true)
    end
    patch=_private_patch(b, fine)
    _restart_pressure!(motion, patch)
    return patch
end

# A stroke addresses a material neighbourhood. A lower layer under
# the same pixel can react through contact but cannot acquire a mark.
function advance(b::BenchState, op::Dab, motion = nothing)
    isnothing(b.held) && isnothing(b.hand) ||
        throw(ArgumentError("Finish the lifted fold before pressing locally."))
    m=b.mesh
    any(p->any(i->p[i]<0 || p[i]>maximum(v->v[i], m.rest_uv)+5e-8, 1:2), op.path) &&
        throw(ArgumentError("Press within the sheet."))
    op.balanced && isempty(b.grips) && return _point_press(b, op, motion)
    m=op.isotropic ? _held_patch(b, op, motion) : deepcopy(m)
    inside=map(p->under_brush(p, op.path, op.radius), m.rest_uv)
    for at in b.grips
        v=bench_node(m, at)
        inside[v] || (m.pinned[v]=true)
    end
    ids=findall(inside .& .!m.pinned)
    isempty(ids) && throw(ArgumentError("Widen the brush over free paper."))
    loaded=falses(length(inside))
    w=finger_work(m, b)
    press_patch!(m, w, ids; motion, loaded, top = 0.001)
    _set_pressure!(m, m.pinned, Int[], loaded; footprint = op)
    for at in b.grips
        m.pinned[bench_node(m, at)]=true
    end
    w=ShellWork(m, b; gap = w.gap)
    minimize!(m.positions, w, GrabState(), 35; motion)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    apply_anchors!(m, b.anchors)
    return _gripped(bench_result(b, m, ShellWork(m, b; gap = w.gap)), b.grips)
end

# A pressure pass can reverse an existing imprint, including opening
# it flat. Only hinges in the actual platen reaction zone can yield.
function _load_fingers(b, motion, min_gap)
    m=deepcopy(b.mesh)
    ids=findall(!, m.pinned)
    isempty(ids) && throw(ArgumentError("Release a support before pressing."))
    w=finger_work(m, b)
    springs=GrabState[]
    for p in b.grips
        i=bench_node(m, p)
        x=m.positions[i]
        push!(springs, GrabState(true, i, Offset3(x[1], x[2], 0.001), 160.0))
    end
    loaded=falses(length(m.positions))
    press_patch!(m, w, ids; motion, springs, loaded, top = 0.001, min_gap)
    return m, w, ids, springs, loaded
end

function seat_contacts(b, motion; min_gap = 0.0)
    m, w, ids, _, loaded=_load_fingers(b, motion, min_gap)
    maximum(i->last(m.positions[i]), ids)<=0.012 ||
        throw(ArgumentError("A fold is blocked. Move the grips or free a raised pin."))
    _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded)
    w=ShellWork(m, b; gap = w.gap)
    # Unload the fingers first. A second pass seats the layers
    # which the fingertips shielded from the initial compression.
    minimize!(m.positions, w, GrabState(), 25; motion)
    _check_edge_strain(m, w)
    fill!(loaded, false)
    press_patch!(m, w, ids; motion, loaded, top = 0.001, min_gap)
    _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded)
    w=ShellWork(m, b; gap = w.gap)
    minimize!(m.positions, w, GrabState(), 150; motion)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    return bench_result(b, m, w)
end

# A lower layer can be worked against the table without ever touching
# the lid. Keep the fingers on the sheet through a second compression
# and update memory only near nodes with an actual normal reaction.
function _supported_retry(b, motion)
    m, w, ids, springs, loaded=_load_fingers(b, motion, 2e-7)
    top=0.001
    saved=similar(m.positions)
    for pass in 1:2
        _pressure_trial!(
            m, w, saved, top, springs, motion; initial_steps = 35, min_gap = 2e-7) ||
            throw(ArgumentError("The sheet is taut. Ease the bend before pressing."))
        maximum(last, m.positions)<=0.012 ||
            throw(ArgumentError("A fold is blocked. Move the grips or free a raised pin."))
        for i in ids
            z=last(m.positions[i])
            loaded[i] |= z<0 || z>top
        end
        _set_pressure!(m, m.pinned, eachindex(m.hinge_edges), loaded)
        pass==1 && (w=finger_work(m, b))
    end
    w=ShellWork(m, b; gap = w.gap)
    return _unload_platen(b, m, w, 150, motion)
end

function supported_press(b, motion)
    isempty(b.grips) && throw(ArgumentError("Hold the paper before pressing."))
    any(i->b.mesh.pinned[i] && last(b.mesh.positions[i])>TABLE_SUPPORT_HEIGHT, eachindex(b.mesh.positions)) &&
        return seat_contacts(b, motion)
    # Stop loading before near-coincident contacts stall later steps.
    # The floor matches the compliant platen. Older operations keep zero.
    normal=try
        seat_contacts(b, motion; min_gap = 2e-7)
    catch err
        err isa ArgumentError || rethrow()
        nothing
    end
    if !isnothing(normal) && maximum(last, normal.mesh.positions)<=0.012
        return normal
    end
    _restart_pressure!(motion, b.mesh)
    return _supported_retry(b, motion)
end

# Keep successful adaptive seats. If old memory reopens the stack,
# restart from the pre-load mesh, never from the rejected candidate.
function press_contacts(b, motion; balanced = false)
    isnothing(b.hand) && isnothing(b.held) ||
        throw(ArgumentError("Finish the lifted fold first."))
    !isempty(b.grips) && return seat_contacts(b, motion)
    retry=balanced && all(i->!b.mesh.pinned[i] ||
                 last(b.mesh.positions[i])<=TABLE_SUPPORT_HEIGHT,
        eachindex(b.mesh.positions))
    early=retry && length(_raised_junctions(b.mesh))>=2
    # Start with the compliant surface at a lifted junction. Elsewhere,
    # try it only if the ordinary adaptive pass stalls or rebounds.
    for soft in (early, !early)
        soft && !retry && continue
        trial=try
            soft ? _compliant_press(b, motion) :
            lower_layers(
                b, PointUV[], motion; adaptive = true, dense = true, quality = true)
        catch err
            err isa ArgumentError || rethrow()
            nothing
        end
        if !isnothing(trial) && maximum(last, trial.mesh.positions)<=0.012
            return trial
        end
        _restart_pressure!(motion, b.mesh)
    end
    seated=seat_contacts(b, motion)
    if balanced && maximum(last, seated.mesh.positions)>0.012
        throw(ArgumentError("The paper sprung back. Hold the raised area and press again."))
    end
    return seated
end
