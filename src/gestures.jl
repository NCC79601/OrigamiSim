function respond(h::History, draft::Union{Nothing, PullDraft}, cmd, id::UInt32)
    field(cmd, "type")=="pull" && return pull_frame(h, draft, cmd, id)
    start=time_ns()
    motion=field(cmd, "type")=="commit" && !isnothing(active(h).held) ?
           Motion(active(h).mesh.positions) : nothing
    next, c, preview=transition(h, cmd, motion)
    return next, nothing,
    render_pair(next, c, preview, id, c.mesh, c.residual, start, motion)
end
