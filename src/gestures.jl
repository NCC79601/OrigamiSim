function respond(h::History, draft::Union{Nothing, PullDraft}, cmd, id::UInt32)
    field(cmd, "type")=="pull" && return pull_frame(h, draft, cmd, id)
    start=time_ns()
    commit = field(cmd, "type")=="commit"
    action = commit ? field(field(cmd, "op"), "op") : nothing
    motion=commit && (!isnothing(active(h).held) || action in ("unfold", "flip", "press")) ?
           Motion(active(h).mesh.positions) : nothing
    next, c, preview=transition(h, cmd, motion)
    return next, nothing,
    render_pair(next, c, preview, id, c.mesh, c.residual, start, motion)
end
