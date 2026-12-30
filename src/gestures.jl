# One private draft per socket. Geometry, velocities, and pin indices never enter a file.
mutable struct GrabDraft
    state::BendState
    op::Bend
    residual::Float64
    released::Int
end
function replay_bend(c, op::Bend, pins = ())
    state = start_bend(c, op.at, pins)
    residual = 0.0
    for delta in op.path
        residual = bend_step!(state, delta)
    end
    return GrabDraft(state, op, residual, 0)
end

function grab_frame(h, draft, cmd, id)
    start = time_ns()
    c = active(h)
    held(h) && throw(ArgumentError("Release the current bend first"))
    if haskey(cmd, "at")
        at = material_point(cmd["at"])
        draft = GrabDraft(start_bend(c, at, pinned_points(h)), Bend(at, Offset3[]), 0.0, 0)
    end
    (draft === nothing || draft.released > 0) && throw(ArgumentError("Start a new grab"))
    hold = get(cmd, "hold", false)
    hold isa Bool || throw(ArgumentError("Expected a boolean hold flag"))
    length(draft.op.path) < MAX_SAMPLES || throw(ArgumentError("Grab path is full"))
    delta = read_offset(field(cmd, "delta"))
    draft.residual = bend_step!(draft.state, delta)
    push!(draft.op.path, delta)
    # Once published, the sampled path is immutable. A new grab needs a new draft.
    next = hold ? append_op(h, draft.op) : h
    pair = render_pair(next, c, !hold, id, draft.state.mesh, draft.residual, start)
    return next, draft, pair
end

function relax_frame(h, draft, id)
    start = time_ns()
    c = active(h)
    if draft === nothing
        held(h) || throw(ArgumentError("No grab to relax"))
        draft = replay_bend(c, h.ops[h.cursor]::Bend, pinned_points(h))
    end
    for _ in 1:2
        draft.residual = release_step!(draft.state)
        draft.released += 1
    end
    if draft.released == 60
        next = held(h) ? append_op(h, Release()) : h
        return next, nothing, snapshot(next, c, false, id)
    end
    return h, draft, render_pair(h, c, true, id, draft.state.mesh, draft.residual, start)
end

function respond(h::History, draft::Union{Nothing, GrabDraft, PullDraft}, cmd, id::UInt32)
    kind = field(cmd, "type")
    kind=="pull" && return pull_frame(h, draft, cmd, id)
    draft isa PullDraft && (draft=nothing)
    kind == "bend" && return grab_frame(h, draft, cmd, id)
    kind == "relax" && return relax_frame(h, draft, id)
    start=time_ns()
    next, c, preview = transition(h, cmd)
    if c isa BenchState
        return next, nothing, render_pair(next, c, preview, id, c.mesh, c.residual, start)
    end
    # Reuse the reconstructed velocity state when releasing a loaded hold.
    if !preview && held(next)
        start = time_ns()
        restored = replay_bend(c, next.ops[next.cursor]::Bend, pinned_points(next))
        pair = render_pair(
            next, c, false, id, restored.state.mesh, restored.residual, start)
        return next, restored, pair
    end
    return next, nothing, snapshot(next, c, preview, id)
end
