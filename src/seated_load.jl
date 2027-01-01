# These tolerances are forces in N, measured per free node under the
# actual load. Neither a failed line search nor a low energy certifies a seat.
const SEAT_RESIDUAL = 1e-4

# Count only simultaneous table and platen reactions at the hinge itself.
# An old contact elsewhere in the sheet cannot support a floating fold.
function _seated_memory!(m, top, residual)
    threshold=max(1e-5, 10residual)/TABLE_K
    for (e, ids) in pairs(m.hinge_edges)
        above=any(i->!m.pinned[i] && last(m.positions[i])>top+threshold, ids)
        above || continue
        any(i->!m.pinned[i] && last(m.positions[i]) < -threshold, ids) || continue
        theta=_bend_angle(m, e)
        abs(theta)>pi/2 && _brush_yields(m.crease_kinds[e], theta) || continue
        rest=theta-copysign(deg2rad(0.1), theta)
        sign(theta)*m.rest_angles[e]<abs(rest) || continue
        m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
        m.rest_angles[e]=rest
    end
end

# The low bit denotes pressure from above, the next bit from below.
_opposed_support(a, b) = (a&1!=0 && b&2!=0) || (a&2!=0 && b&1!=0)

function _seat_reactions(m, top, residual, w)
    threshold=max(1e-5, 10residual)/TABLE_K
    direct=[m.pinned[i] ? 0 : last(p)>top+threshold ? 1 : last(p)<-threshold ? 2 : 0
            for (i, p) in pairs(m.positions)]
    # Contact can back an interior layer only while both plates carry
    # load. Use the same signed Z gradient as the equilibrium solve.
    transmit=!isnothing(w) && 1 in direct && 2 in direct
    if transmit
        reaction=fill(zero(Offset3), length(m.positions))
        contact!(reaction, nothing, m.positions, w.contact, w.gap, CONTACT_K, w.cache,
            isempty(w.bonds.samples) ? nothing : w.bonds, w.gap<=COMPACT_GAP)
        for (i, f) in pairs(reaction)
            m.pinned[i] && continue
            abs(last(f))>threshold*TABLE_K || continue
            direct[i]|=last(f)>0 ? 1 : 2
        end
    end
    return direct, transmit
end

function _seat_neighbours(m, direct)
    near=copy(direct)
    for (i, j, k) in m.triangles
        load=direct[i]|direct[j]|direct[k]
        near[i]|=load
        near[j]|=load
        near[k]|=load
    end
    return near
end

# Opening a pocket under pressure can flatten an old ridge while
# closing a new one. Preserve its sign and the same bias as unfolding.
function _open_memory!(m, prior, direct)
    near=_seat_neighbours(m, direct)
    for (e, ids) in pairs(m.hinge_edges)
        m.crease_kinds[e]==PRESSED && abs(m.rest_angles[e])>pi/2 || continue
        abs(_bend_angle(m, e))<=0.32 || continue
        # A retry pad may have closed an unmarked bend temporarily.
        # If the platen opened it again, restore the original material.
        if prior.crease_kinds[e]==FLAT && iszero(prior.rest_angles[e])
            m.crease_kinds[e]=FLAT
            m.rest_angles[e]=0.0
            continue
        end
        prior.crease_kinds[e]==PRESSED && abs(prior.rest_angles[e])>pi/2 || continue
        any(i->direct[i]!=0, ids) || continue
        mapreduce(i->near[i], |, ids)==3 || continue
        m.rest_angles[e]=copysign(0.32, prior.rest_angles[e])
    end
end

function _rework_open!(m, prior, top, w, residual)
    direct, loaded=_seat_reactions(m, top, residual, w)
    loaded && _open_memory!(m, prior, direct)
    return nothing
end

# Tiny elements can span the full bend without touching both plates.
function _seat_zone(m, top, residual, w = nothing)
    direct, transmit=_seat_reactions(m, top, residual, w)
    near=_seat_neighbours(m, direct)
    indices=Int[]
    for (e, ids) in pairs(m.hinge_edges)
        # A short segment between supported faces may lack a direct
        # reaction at all four vertices. Require opposing signs on
        # opposite sides. Never flood across the entire folded panel.
        _, _, k, l=ids
        across=transmit && _opposed_support(near[k], near[l])
        any(i->direct[i]!=0, ids) || across || continue
        mapreduce(i->near[i], |, ids)==3 || continue
        theta=_bend_angle(m, e)
        abs(theta)>pi/2 && _brush_yields(m.crease_kinds[e], theta) && push!(indices, e)
    end
    return indices
end

# Ramp the opposing pads on the full shell without the fingertips. A
# thin, tightly folded region may seat at a lower load but lock at the
# strongest one. Retry from the balanced sheet, never the strained trial.
function _seat_pads!(m, work, top, edges, lengths, motion, continue_solve)
    x=m.positions
    start=continue_solve ? copy(x) : x
    checkpoint=isnothing(motion) ? 0 : motion.used
    levels=(0.4, 4.0, 40.0)
    for stop in reverse(eachindex(levels))
        for stage in 1:(stop - 1)
            load=RidgeLoad(GrabState[], edges, lengths, levels[stage])
            minimize!(x, work, GrabState(), 24; ceiling = top, springs = load, motion,
                strain_uv = m.rest_uv, glide = true)
        end
        load=RidgeLoad(GrabState[], edges, lengths, levels[stop])
        r=_plate_balance!(m, work, top, load, 200, motion, continue_solve)
        r<=SEAT_RESIDUAL && _in_seat(x, top) && return nothing
        continue_solve || break
        copyto!(x, start)
        isnothing(motion) || (motion.used=checkpoint)
    end
    throw(ArgumentError("The bend jammed under pressure. Ease the grip and try again."))
end

# Finish only the supported patch with opposed pads. Closing torque
# vanishes at full contact. Recheck under load before unloading the shell.
function _close_seated!(m, b, w, top, indices, motion, continue_solve = false)
    isempty(indices) && return w
    work=ShellWork(m, b; gap = min(w.gap, COMPACT_GAP))
    edges=m.hinge_edges[indices]
    lengths=[norm(m.rest_uv[i]-m.rest_uv[j]) for (i, j, _, _) in edges]
    start=[_bend_angle(m, e) for e in indices]
    _seat_pads!(m, work, top, edges, lengths, motion, continue_solve)
    _check_edge_strain(m, work)
    _check_bonds(m, work.bonds)
    for (e, initial) in zip(indices, start)
        theta=_bend_angle(m, e)
        sign(initial)*theta>abs(initial) && sign(theta)*m.rest_angles[e]<abs(theta) ||
            continue
        m.crease_kinds[e]==FLAT && (m.crease_kinds[e]=PRESSED)
        m.rest_angles[e]=theta
    end
    return work
end

# A short, stiff element may displace a compliant table appreciably
# even at equilibrium. Increase the contact penalty on both plates,
# keeping their physical separation and the acceptance tests fixed.
struct SeatPlates
    height::Float64
    stiffness::Float64
end
function table!(g, H, x, plates::SeatPlates)
    return table!(g, H, x, plates.height, plates.stiffness)
end

# Keep the original first solve and its load transfers. In a tight stack a
# closing hinge can keep the search step short long after contact is made.
# Continue only while the *same* potential still decreases. A change of
# platen or the release of a grip starts a new energy comparison.
function _plate_balance!(m, w, ceiling, springs, steps, motion, continue_solve = false;
        transfer_top = nothing)
    x=m.positions
    grip=GrabState()
    previous=continue_solve ?
             first(shell_terms!(nothing, nothing, x, w, grip, ceiling, springs, w.cache)) :
             Inf
    for budget in (steps, 160, 160, 160)
        minimize!(x, w, grip, budget; ceiling, springs,
            motion, strain_uv = m.rest_uv, glide = true)
        energy, _, _=shell_terms!(
            w.gradient, nothing, x, w, grip, ceiling, springs, w.cache)
        residual=sqrt(maximum(_normsq, w.gradient))
        !continue_solve && return residual
        residual<=SEAT_RESIDUAL && return residual
        energy<previous-1e-14 || return residual
        if !isnothing(transfer_top)
            _in_seat(x, transfer_top) && return residual
            ceiling isa Real && residual<0.01 && return residual
        end
        previous=energy
    end
    return sqrt(maximum(_normsq, w.gradient))
end

_in_seat(x, top) = all(p->-SEATED_GAP<=last(p)<=top+SEATED_GAP, x)

function _check_plate!(m, w, top, springs, motion, continue_solve = false)
    residual=_plate_balance!(
        m, w, top, springs, 200, motion, continue_solve; transfer_top = top)
    if residual<0.01 && !_in_seat(m.positions, top)
        residual=_plate_balance!(m, w, SeatPlates(top, 4TABLE_K), springs, 240,
            motion, continue_solve; transfer_top = top)
    end
    # Once the plates are carrying the sheet, let them take over from
    # a finger fighting the lid. Require equilibrium again without it.
    if residual>SEAT_RESIDUAL && _in_seat(m.positions, top)
        empty!(springs)
        residual=_plate_balance!(m, w, top, springs, 240, motion, continue_solve)
    end
    _in_seat(m.positions, top) && residual<=SEAT_RESIDUAL || return nothing
    return residual
end

function _seat_load!(m, b, op, motion)
    x=m.positions
    w=ShellWork(m, b; gap = min(b.gap, SEATED_GAP))
    _check_edge_strain(m, w)
    any(i->m.pinned[i] && last(x[i])>op.gap+SEATED_GAP, eachindex(x)) &&
        throw(ArgumentError("Release the raised pins before pressing."))
    any(m.pinned) || shift_height!(m, 0.0, motion)
    ids=[bench_node(m, p) for p in b.grips]
    starts=x[ids]
    springs=Vector{GrabState}(undef, length(ids))
    k=op.touch==:firm ? 160.0 : first(touch_profile(op.touch))
    top=op.gap
    height=maximum(last, x)
    steps=max(1, ceil(Int, (height-top)/0.002))
    # During descent a free sheet needs more damping to limit sliding.
    # It changes the search metric only. The held targets follow the lid
    # vertically without a spurious pull back towards their airborne height.
    active=.!m.pinned
    anchored=any(m.pinned)
    saved=similar(x)
    for j in 1:steps
        ceiling=j==steps ? top : height+(top-height)*j/steps
        for t in eachindex(ids)
            a=starts[t]
            target=Offset3(a[1], a[2], min(a[3], ceiling))
            springs[t]=GrabState(true, ids[t], target, k)
        end
        pad=CompliantPlaten(ceiling, 300.0, active)
        if anchored
            # Retry from the start of this increment instead of shortening
            # the descent until one short edge stalls the whole sheet.
            _pressure_trial!(
                m, w, saved, pad, springs, motion; swept = true, glide = true) ||
                throw(ArgumentError("The stack is taut. Open the bend before pressing."))
        else
            minimize!(
                x, w, GrabState(), 5; ceiling = pad, springs, motion, damping = 100.0,
                strain_uv = m.rest_uv, glide = true)
        end
    end
    # A compliant pad yields as the sheet moves. Establish the full
    # platen stiffness before reading pressure or committing any memory.
    for stiffness in (300.0, 1000.0, 3500.0, 10000.0)
        minimize!(x, w, GrabState(), 18; ceiling = CompliantPlaten(top, stiffness, active),
            springs, motion, strain_uv = m.rest_uv, glide = true)
    end
    residual=_check_plate!(m, w, top, springs, motion, op.continue_solve)
    isnothing(residual) && return nothing
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    _seated_memory!(m, top, residual)
    indices=_seat_zone(m, top, residual, op.transmit ? w : nothing)
    w=_close_seated!(m, b, w, top, indices, motion, op.continue_solve)
    if op.rework
        loaded=isempty(indices) ? residual : sqrt(maximum(_normsq, w.gradient))
        _rework_open!(m, b.mesh, top, w, loaded)
    end

    # Rebuild all hinge data from the accepted memory. The unloaded solve
    # has no finger or lid forces and uses the same material and clearance.
    free=ShellWork(m, b; gap = w.gap)
    if op.continue_solve
        _plate_balance!(m, free, Inf, (), 300, motion, true)
    else
        minimize!(x, free, GrabState(), 300; motion, strain_uv = m.rest_uv, glide = true)
    end
    _check_edge_strain(m, free)
    _check_bonds(m, free.bonds)
    result=bench_result(b, m, free)
    # Elastic rebound is legitimate once the released paper is balanced.
    result.residual<=SEAT_RESIDUAL ||
        throw(ArgumentError("The paper jammed on release. Squeeze the bend before pressing."))
    return result
end

# A vertical platen cannot always finish rolling an overhanging bend.
# Only squeeze fresh, already sharp hinges in the original held shape.
# Failed trial geometry must never determine the retry's footprint.
function _rolling_bends(m, bonds)
    indices=Int[]
    for (e, ids) in pairs(m.hinge_edges)
        m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) || continue
        all(i->m.pinned[i], ids) && continue
        abs(_bend_angle(m, e))>pi/2 || continue
        !isempty(bonds) && _clamped_turn(m, e, bonds) && continue
        push!(indices, e)
    end
    return indices
end

function verified_seat(b::BenchState, op::SeatSheet, motion = nothing)
    isempty(b.grips) && throw(ArgumentError("Hold the paper first."))
    checkpoint=isnothing(motion) ? 0 : motion.used
    try
        result=_seat_load!(deepcopy(b.mesh), b, op, motion)
        if isnothing(result) && op.rework
            indices=_rolling_bends(b.mesh, b.bonds)
            if !isempty(indices)
                isnothing(motion) || (motion.used=checkpoint)
                m=_squeeze_patch!(b, deepcopy(b.mesh), indices, motion)
                result=_seat_load!(m, b, op, motion)
            end
        end
        isnothing(result) &&
            throw(ArgumentError("The paper has not settled under pressure. Move a grip or release a pin."))
        return result
    catch
        isnothing(motion) || (motion.used=checkpoint)
        rethrow()
    end
end
