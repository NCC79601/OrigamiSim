# Backing supports belong to a gesture. Only explicit clamps survive.
function with_grip(state, hand, sampling)
    return BenchState(state.scores, state.anchors, state.mesh, state.moved,
        state.contacts, state.residual, state.held, state.back,
        state.spread, state.bonds, state.gap, hand, sampling)
end
function _held_result(b, m, hand, motion)
    apply_anchors!(m, b.anchors)
    sampling=_grip_sampling(b)
    if !isnothing(sampling)
        sampling=Sampling(m, sampling.levels)
        m=prolong_grip(m, sampling.levels, motion)
        apply_anchors!(m, b.anchors)
    end
    return with_grip(bench_result(b, m, ShellWork(m, b)), hand, sampling)
end

function move_lips(b, op, motion)
    isempty(b.grips) || throw(ArgumentError("Release the hands first."))
    isnothing(b.held) || throw(ArgumentError("Release the previous grip first."))
    hand=b.hand
    sampling=_grip_sampling(b)
    m=deepcopy(isnothing(sampling) ? b.mesh : sampling.mesh)
    if isnothing(hand)
        op.spread && throw(ArgumentError("Lift the folded edge before opening it."))
        sites=lip_sites(b)
        i=findfirst(s->_lip_len(s.at-op.at)<5e-8, sites)
        isnothing(i) && throw(ArgumentError("Pick a free end where two folded edges meet."))
        site=sites[i]
        hand=lip_hand(b, site)
        m=_sample_fan(m, site)
        apply_anchors!(m, b.anchors)
    end
    if !isnothing(motion)
        for frame in motion.frames
            resize!(frame, length(m.positions))
        end
    end
    s=hand.site
    _lip_len(s.at-op.at)<5e-8 || throw(ArgumentError("Release the current tip first."))
    any(i->m.pinned[i] && _wedge(s, m.rest_uv[i]), eachindex(m.pinned)) &&
        throw(ArgumentError("Release the pin inside the flap before lifting it."))
    any(pair->any(uv->_wedge(s, uv), pair.patchA) || any(uv->_wedge(s, uv), pair.patchB), b.bonds) &&
        throw(ArgumentError("Split the attached faces before opening them."))
    lift, spread=hand.lift, hand.spread
    if op.spread
        op.progress>spread || throw(ArgumentError("Open the edges a little further."))
        lift>=1 || throw(ArgumentError("Raise the grip before opening the layers."))
        _spread!(m, b, hand, op.progress, motion)
        spread=op.progress
    else
        op.progress>lift && spread==0 || throw(ArgumentError("Continue lifting or let go."))
        _lift!(m, b, hand, op.progress, motion)
        # The fingers use springs. Their full travel can leave a caught
        # tip on the table, in which case opening the grip is unsafe.
        if op.progress==1 && _lip_at(m, s.at)[3]-hand.origin[3]<hand.radius/2
            throw(ArgumentError("Another layer is holding the tip down. Lift the covering flap first."))
        end
        lift=op.progress
    end
    return _held_result(
        b, m, LipHand(s, lift, spread, hand.origin, hand.forward, hand.across, hand.radius),
        motion)
end

# Only an actual compression pass can create new material memory.
# An old fold actively opened by the fingers may relax in either direction.
function _set_pressure!(m, backed, shared, loaded; footprint = nothing)
    x=m.positions
    for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        all(v->backed[v], (i, j, k, l)) && continue
        mid=(m.rest_uv[i]+m.rest_uv[j])/2
        isnothing(footprint) || under_brush(mid, footprint.path, footprint.radius) ||
            continue
        (loaded[i] || loaded[j] || loaded[k] || loaded[l] ||
         any(n->loaded[n] && sum(abs2, mid-m.rest_uv[n])<=BRUSH_RADIUS^2, eachindex(x))) ||
            continue
        theta=dihedral_angle(x[i], x[j], x[k], x[l])
        if abs(theta)>deg2rad(80.0) && _brush_yields(m.crease_kinds[e], theta)
            m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
            m.rest_angles[e]=theta-copysign(deg2rad(0.1), theta)
        elseif e in shared && m.crease_kinds[e]==PRESSED && abs(theta)<pi/2
            m.rest_angles[e]=theta
        end
    end
end

function seat_hand(b, motion)
    hand=b.hand
    isnothing(hand) && throw(ArgumentError("Choose a raised fold."))
    if hand.spread==0
        s=hand.site
        inside=(s.root+s.at+s.side)/3
        return lower_layers(b, [inside], motion; adaptive = true, dense = true)
    end
    m=adaptive_pressure(b, PointUV[]; dense = true, motion)
    loaded=falses(length(m.positions))
    _seat!(m, b, hand, motion, loaded)
    backed=copy(m.pinned)
    ids=findall(!, backed)
    # Do not accept a jammed upright sheet as a pressure imprint.
    maximum(i->m.positions[i][3], ids)<max(0.012, 0.18hand.radius) ||
        throw(ArgumentError("The fold is still raised. Open the edges farther or release a pin."))
    shared=_lip_hinges(m, hand)
    apply_anchors!(m, b.anchors)
    w=ShellWork(m, b)
    for pass in 0:2
        if pass>0
            press_patch!(m, w, ids; motion, loaded, top = 0.0015)
        end
        _set_pressure!(m, backed, shared, loaded)
        w=ShellWork(m, b)
        minimize!(m.positions, w, GrabState(), 60; motion)
        _check_edge_strain(m, w)
    end
    maximum(i->m.positions[i][3], ids)<max(0.018, 0.22hand.radius) ||
        throw(ArgumentError("The fold sprung back. Open the edges farther or release a pin."))
    return bench_result(b, m, w)
end
function release_hand(b, motion)
    m=deepcopy(b.mesh)
    w=ShellWork(m, b)
    if w.gap<=COMPACT_GAP
        _relax_stack!(m, w, b.mesh, 96, motion)
    else
        minimize!(m.positions, w, GrabState(), 96; motion)
        _check_edge_strain(m, w)
    end
    return bench_result(b, m, w)
end
