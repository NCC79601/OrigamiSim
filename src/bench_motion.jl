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
end

function begin_pull(b, at, refine = false)
    refine && _check_pull_hit(b, at)
    m=refine ? refined_pull_mesh(b, at) : deepcopy(b.mesh)
    v=refine ? _pull_vertex(m, at) : bench_node(m, at)
    m.pinned[v] &&
        throw(ArgumentError("That point is fixed. Pull a free part of the paper."))
    return PullDraft(m, ShellWork(m), Pull(at, Offset3[], refine), v, m.positions[v])
end

function pull_sample!(d, delta)
    length(d.op.path)<MAX_SAMPLES ||
        throw(ArgumentError("End this pull and start another."))
    prev=isempty(d.op.path) ? zero(Offset3) : last(d.op.path)
    change=delta-prev
    n=clamp(ceil(Int, sqrt(sum(abs2, change))/0.008), 1, 24)
    for j in 1:n
        grip=GrabState(true, d.vertex, d.origin+prev+(j/n)*change, 6.0)
        minimize!(d.mesh.positions, d.work, grip, 6)
        imprint!(d.mesh, d.work.p)
    end
    push!(d.op.path, delta)
    return nothing
end

bench_result(b, m, w) = measure_sheet(b.scores, b.anchors, m, true, w; back = b.back)
function measure_sheet(
        scores, anchors, m, moved, w, held = nothing; back = false, spread = !moved)
    _, count, _=shell_terms!(w.gradient, nothing, m.positions, w, GrabState(), Inf)
    r=sqrt(maximum(_normsq, w.gradient))
    isfinite(r) || throw(ArgumentError("Unstable sheet"))
    return BenchState(scores, anchors, m, moved, count, r, held, back, spread)
end

function replay_pull(b, op)
    d=begin_pull(b, op.at, op.refine)
    for delta in op.path
        pull_sample!(d, delta)
    end
    return bench_result(b, d.mesh, d.work)
end

function compress(b, press, motion = nothing, refine = false)
    m=press && refine ? refined_pressure_mesh(b) : deepcopy(b.mesh)
    if !isnothing(motion)
        # The transport buffer was created before the press picked its mesh.
        for frame in motion.frames
            resize!(frame, length(m.positions))
        end
    end
    w=ShellWork(m)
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
    minimize!(m.positions, w, GrabState(), budget; motion)
    return bench_result(b, m, w)
end
