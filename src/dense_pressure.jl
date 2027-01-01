# Retry a rejected load on the last safe configuration. The caller may
# already be using a stiffer membrane for a simultaneous hand constraint.
function _pressure_trial!(
        m, w, saved, lid, springs, motion; initial_steps = 5,
        grip = GrabState(), min_gap = 0.0, swept = false, glide = false)
    x=m.positions
    copyto!(saved, x)
    checkpoint=isnothing(motion) ? 0 : motion.used
    gain=1
    try
        for trial in 1:4
            safe=minimize!(x, w, grip, trial==1 ? initial_steps : 12;
                ceiling = lid, springs, motion, min_gap, glide, retry_uv = swept ?
                                                                           m.rest_uv :
                                                                           nothing)
            safe && _edge_strain_ok(m, w) && return true
            copyto!(x, saved)
            isnothing(motion) || (motion.used=checkpoint)
            trial==4 && return false
            w.p.mem_stiffness .*= 4.0
            w.p.mem_compliance ./= 4.0
            gain*=4
        end
    finally
        _restore_membrane!(w, gain)
    end
    return false
end

# Keep a single horizontal platen. A local change to the lid over a
# stalled corner would otherwise twist the flap on the next increment.
function _pressure_interval!(
        m, w, saved, lid, ids, start, stop, springs, motion; min_gap = 0.0)
    z=start
    target=stop
    for _ in 1:12
        lid[ids].=target
        if _pressure_trial!(m, w, saved, lid, springs, motion; min_gap)
            target==stop && return nothing
            z=target
            target=stop
        else
            target=(target+z)/2
        end
    end
    throw(ArgumentError("The platen is blocked. Release a high pin or open the fold farther."))
end

"""
    press_patch!(m, w, ids; motion=nothing, springs=(), top=0.003)

Seat the selected free vertices against a horizontal platen, retaining
any hand springs. Leave the result loaded for the caller to measure or
imprint. Top is in metres. An optional bit mask accumulates nodes with
positive normal reaction on accepted steps. No remeshing or changes to crease memory.
"""
function press_patch!(
        m, w, ids; motion = nothing, springs = (),
        top = 0.003, loaded = nothing, min_gap = 0.0)
    free=filter(i->!m.pinned[i], ids)
    isempty(free) && throw(ArgumentError("Choose a free part of the sheet to press."))
    x=m.positions
    saved=similar(x)
    lid=fill(Inf, length(x))
    height=max(top, maximum(i->x[i][3], free))
    steps=clamp(ceil(Int, (height-top)/0.004), 1, 48)
    previous=height
    for step in 1:steps
        z=step==steps ? top : height+(top-height)*step/steps
        _pressure_interval!(m, w, saved, lid, free, previous, z, springs, motion; min_gap)
        if !isnothing(loaded)
            for i in free
                loaded[i] |= x[i][3]>z
            end
        end
        previous=z
    end
    return nothing
end

# Once a flap leans away from a support, pure vertical pressure can
# simply unfold it. Carry the raised part of the picked panel back over
# the support before lowering it. Use a distributed temporary grip so
# clicking near one end of a long edge does not twist the whole panel.
function _carry_flap!(m, w, ids, motion)
    x=m.positions
    base=findall(i->m.pinned[i] && x[i][3]<=TABLE_SUPPORT_HEIGHT, eachindex(x))
    isempty(base) && return
    high=maximum(i->x[i][3], ids)
    high>0.030 || return
    active=filter(i->x[i][3]>0.35high, ids)
    support=sum(i->x[i], base)/length(base)
    focus=sum(i->x[i], active)/length(active)
    delta=support-focus
    shift=Offset3(delta[1], delta[2], 0.0)
    span=sqrt(_normsq(shift))
    # Do not slide a shallow patch sideways to reach a remote pin.
    0.001<span<=2.5high || return
    n=ceil(Int, span/0.006)
    start=x[active]
    saved=similar(x)
    springs=Vector{GrabState}(undef, length(active))
    for step in 1:(n + 10)
        move=shift*min(1.0, step/n)
        for j in eachindex(active)
            drop=start[j][3]*max(0, step-n)/11
            target=start[j]+move-Offset3(0, 0, drop)
            springs[j]=GrabState(true, active[j], target, 80/length(active))
        end
        _pressure_trial!(m, w, saved, Inf, springs, motion) ||
            throw(ArgumentError("This flap cannot turn freely. Release a support or ease the bend."))
    end
    return nothing
end
