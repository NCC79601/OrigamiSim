# Update the crease memory only where the material was actually folded
# in the scored direction. The two halves of a score can yield independently.
function imprint!(m, p)
    x=m.positions
    @inbounds for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        kind = m.crease_kinds[e]
        kind in (FLAT, BOUNDARY) && continue
        s=kind==PRESSED ? sign(m.rest_angles[e]) : kind==VALLEY ? 1.0 : -1.0
        θ=dihedral_angle(x[i], x[j], x[k], x[l])
        if s*θ>s*p.rest_angles[e]
            p.rest_angles[e]=θ
            m.rest_angles[e]=θ
        end
    end
end

struct PullDraft
    mesh::SheetMesh
    work::ShellWork
    op::Pull
    vertex::Int
    origin::Offset3
    peers::Vector{Int}
    starts::Vector{Offset3}
    springs::Vector{GrabState}
    saved::Vector{Offset3}
end

function begin_pull(
        b, at, refine = false, others = PointUV[]; quality = false, interactive = false)
    grouped=!isempty(others)
    (refine || grouped) && _check_pull_hit(b, at)
    for point in others
        _check_pull_hit(b, point)
    end
    m=refine ? refined_pull_mesh(b, at, others; quality) : deepcopy(b.mesh)
    v=refine || grouped ? _pull_vertex(m, at) : bench_node(m, at)
    m.pinned[v] &&
        throw(ArgumentError("That point is fixed. Pull a free part of the paper."))
    peers=Int[_pull_vertex(m, p) for p in others]
    (v in peers || !allunique(peers)) &&
        throw(ArgumentError("Pick farther inside each layer, away from the shared hinge."))
    return PullDraft(
        m, ShellWork(m, b), Pull(at, Offset3[], refine, others, quality, interactive),
        v, m.positions[v],
        peers, m.positions[peers], Vector{GrabState}(undef, length(peers)), similar(m.positions))
end

# Streaming samples continue from the last accepted step. Keep the
# complete solve at release and use the same schedule when replaying.
function _intermediate(d, finish)
    d.op.interactive && !finish && length(d.mesh.positions)>ADAPT_LIMIT
end

function pull_sample!(d, delta; finish = true)
    length(d.op.path)<MAX_SAMPLES ||
        throw(ArgumentError("End this pull and start another."))
    prev=isempty(d.op.path) ? zero(Offset3) : last(d.op.path)
    change=delta-prev
    n=clamp(ceil(Int, sqrt(sum(abs2, change))/0.008), 1, 24)
    dense=d.op.interactive && length(d.mesh.positions)>ADAPT_LIMIT
    budget=_intermediate(d, finish) ? 1 : 6
    for j in 1:n
        # Translate each spring from its own starting point. A common
        # target position would crush the gap between the layers.
        grip=GrabState(true, d.vertex, d.origin+prev+(j/n)*change, 6.0)
        for i in eachindex(d.peers)
            d.springs[i]=GrabState(true, d.peers[i], d.starts[i]+prev+(j/n)*change, 6.0)
        end
        springs=isempty(d.peers) ? () : d.springs
        if dense
            # A short element can concentrate strain even under a free
            # pull. Retry the increment from the last safe pose with a
            # stiffer membrane before it can imprint an artificial bend.
            _pressure_trial!(d.mesh, d.work, d.saved, Inf, springs,
                nothing; initial_steps = budget, grip) ||
                throw(ArgumentError("The sheet is taut. Move closer to the fixed points."))
        else
            minimize!(d.mesh.positions, d.work, grip, budget; springs)
            isempty(d.peers) || _check_edge_strain(d.mesh, d.work)
        end
        imprint!(d.mesh, d.work.p)
    end
    push!(d.op.path, delta)
    return nothing
end

function bench_result(b, m, w)
    measure_sheet(b.scores, b.anchors, m, true, w; back = b.back, bonds = b.bonds)
end
function measure_sheet(
        scores, anchors, m, moved, w, held = nothing;
        back = false, spread = !moved, bonds = FaceBond[])
    _, count, _=shell_terms!(
        w.gradient, nothing, m.positions, w, GrabState(), Inf, (), w.cache)
    r=sqrt(maximum(_normsq, w.gradient))
    isfinite(r) || throw(ArgumentError("Unstable sheet"))
    return BenchState(scores, anchors, m, moved, count, r, held, back, spread, bonds, w.gap)
end

function replay_pull(b, op)
    d=begin_pull(
        b, op.at, op.refine, op.others; quality = op.quality, interactive = op.interactive)
    for (i, delta) in pairs(op.path)
        pull_sample!(d, delta; finish = i==length(op.path))
    end
    return bench_result(b, d.mesh, d.work)
end

# Retry a rejected release one step at a time. A stiffer membrane can
# suggest a safer direction, but acceptance uses the original energy.
function _ease_release!(m, w, motion, budget)
    x=m.positions
    saved=similar(x)
    energy_at_rest() = first(shell_terms!(
        nothing, nothing, x, w, GrabState(), Inf, (), w.cache))
    cost=energy_at_rest()
    for _ in 1:budget
        copyto!(saved, x)
        accepted=false
        for gain in (1, 4, 16, 64)
            w.p.mem_stiffness .*= gain
            w.p.mem_compliance ./= gain
            try
                minimize!(x, w, GrabState(), 1)
            finally
                _restore_membrane!(w, gain)
            end
            if _edge_strain_ok(m, w) && _bonds_closed(m, w.bonds)
                next=energy_at_rest()
                if next<cost
                    cost=next
                    isnothing(motion) || sample_motion!(motion, x)
                    accepted=true
                    break
                end
            end
            copyto!(x, saved)
        end
        accepted || break
    end
    return nothing
end

function _relax_stack!(m, w, original, budget, motion)
    checkpoint=isnothing(motion) ? 0 : motion.used
    minimize!(m.positions, w, GrabState(), budget; motion)
    _edge_strain_ok(m, w) && _bonds_closed(m, w.bonds) && return
    # No rejected frames should enter a rendered path or a motion audit.
    copyto!(m.positions, original.positions)
    isnothing(motion) || (motion.used=checkpoint)
    _check_edge_strain(m, w)
    _check_bonds(m, w.bonds)
    _ease_release!(m, w, motion, budget)
end

function compress(b, press, motion = nothing, refine = false)
    m=press && refine ? refined_pressure_mesh(b) : deepcopy(b.mesh)
    if !isnothing(motion)
        # The transport buffer was created before the press picked its mesh.
        for frame in motion.frames
            resize!(frame, length(m.positions))
        end
    end
    w=ShellWork(m, b)
    if press
        height=maximum(x->x[3], m.positions)
        top=0.003
        for i in 1:24
            ceiling=max(top, height+(top-height)*i/24)
            minimize!(m.positions, w, GrabState(), 5; ceiling, motion)
            imprint!(m, w.p)
        end
    end
    # A freshly divided panel can unload through a large angle. Give
    # contact time to settle without changing existing document trajectories.
    budget=any(s->s.bounded, b.scores) ? 128 : (press ? 40 : 20)
    if !press && w.gap<=COMPACT_GAP && _edge_strain_ok(m, w) && _bonds_closed(m, w.bonds)
        _relax_stack!(m, w, b.mesh, budget, motion)
    else
        minimize!(m.positions, w, GrabState(), budget; motion)
    end
    return bench_result(b, m, w)
end
