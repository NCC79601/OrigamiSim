# A snapped grip's last preview often has exactly the same material
# input as the release event. Keep one private result per connection.
const ReusableGrip=Union{PointGrip, EdgeGrip, SetAngle, LipGrip}
struct GripPreview
    base::BenchState
    state::BenchState
    op::ReusableGrip
end

function respond(h::History, draft::Union{Nothing, PullDraft, HandDraft, GripPreview}, cmd, id::UInt32)
    kind=field(cmd, "type")
    kind=="pull" && return pull_frame(h, draft, cmd, id)
    start=time_ns()
    commit=kind=="commit"
    action=commit ? field(field(cmd, "op"), "op") : nothing
    if draft isa GripPreview && draft.base===active(h) &&
       action in ("point", "edge", "angle", "lift", "spread")
        op=read_op(field(cmd, "op"))
        if draft.op===op
            c=draft.state
            next=push_state(h, op, c)
            return next, nothing, render_pair(next, c, false, id, c.mesh, c.residual, start)
        end
    end
    motion=commit &&
           (!isnothing(active(h).held) ||
            action in
            ("palm", "reopen", "unfold", "flip", "press",
        "lower", "move", "carry", "pinch", "seat",
        "dab", "squeeze", "iron", "merge", "angle", "lift", "spread")) ?
           Motion(active(h).mesh.positions) : nothing
    next, c, preview=transition(h, cmd, motion)
    cached=nothing
    if preview &&
       field(field(cmd, "op"), "op") in ("point", "edge", "angle", "lift", "spread")
        trial=read_op(field(cmd, "op"))::ReusableGrip
        cached=GripPreview(active(h), c, trial)
    end
    return next, cached,
    render_pair(next, c, preview, id, c.mesh, c.residual, start, motion)
end
