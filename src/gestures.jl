# A snapped grip's last preview often has exactly the same material
# input as the release event. Keep one private result per connection.
struct GripPreview
    base::BenchState
    state::BenchState
end

function respond(h::History, draft::Union{Nothing, PullDraft, GripPreview}, cmd, id::UInt32)
    kind=field(cmd, "type")
    kind=="pull" && return pull_frame(h, draft, cmd, id)
    start=time_ns()
    commit=kind=="commit"
    action=commit ? field(field(cmd, "op"), "op") : nothing
    if draft isa GripPreview && draft.base===active(h) && action in ("point", "edge")
        op=read_op(field(cmd, "op"))
        if draft.state.held===op
            c=draft.state
            next=push_state(h, op, c)
            return next, nothing, render_pair(next, c, false, id, c.mesh, c.residual, start)
        end
    end
    motion=commit &&
           (!isnothing(active(h).held) || action in ("unfold", "flip", "press", "lower")) ?
           Motion(active(h).mesh.positions) : nothing
    next, c, preview=transition(h, cmd, motion)
    reuse=preview && field(field(cmd, "op"), "op") in ("point", "edge")
    return next, reuse ? GripPreview(active(h), c) : nothing,
    render_pair(next, c, preview, id, c.mesh, c.residual, start, motion)
end
