# A published BenchState belongs to exactly one operation prefix. A draft
# owns a private mesh, including its evolving plastic rest angles.
function bench_delta(x)
    x isa AbstractVector && length(x)==3 || throw(ArgumentError("Expected a 3D pull"))
    v=Offset3(number(x[1]), number(x[2]), number(x[3]))
    sum(abs2, v)<=(0.4+1e-12)^2 || throw(ArgumentError("Pull exceeds 400 mm"))
    return v
end

function flag(raw, key)
    value=get(raw, key, false)
    value isa Bool || throw(ArgumentError("Invalid $key flag"))
    return value
end

function read_hand(raw, kind)
    kind=="bench" && return Bench(paper_name(get(raw, "paper", "a4")))
    if kind in ("edge", "point")
        progress=number(field(raw, "progress"))
        0<progress<=1 || throw(ArgumentError("Invalid grip progress"))
        at = material_point(field(raw, "at"))
        target = material_point(field(raw, "target"))
        return kind=="edge" ? EdgeGrip(at, target, progress, flag(raw, "alternating")) :
               PointGrip(at, target, progress)
    elseif kind=="sweep"
        path=field(raw, "path")
        path isa AbstractVector && 1<=length(path)<=MAX_SAMPLES ||
            throw(ArgumentError("Invalid pressure path"))
        return Sweep(PointUV[material_point(x) for x in path], flag(raw, "release"),
            flag(raw, "refine"), flag(raw, "directional"))
    end
    kind=="flip" && return Flip()
    kind=="unfold" && return Unfold()
    kind=="press" && return Press(flag(raw, "refine"))
    kind=="unpin" && return Unpin()
    kind=="settle" && return Settle()
    if kind in ("score", "mark")
        sign=field(raw, "kind")
        sign in ("valley", "mountain") || throw(ArgumentError("Select valley or mountain"))
        a, b=material_point(field(raw, "a")), material_point(field(raw, "b"))
        k=sign=="valley" ? VALLEY : MOUNTAIN
        kind=="score" && return Score(a, b, k)
        mode=field(raw, "guide")
        mode in ("align", "through") || throw(ArgumentError("Unknown crease guide"))
        return Mark(material_point(field(raw, "inside")), a, b, k, mode=="align")
    end
    at=material_point(field(raw, "at"))
    if kind=="anchor"
        panel=field(raw, "panel")
        panel isa Bool || throw(ArgumentError("Expected a panel flag"))
        return Anchor(at, panel)
    end
    path=field(raw, "path")
    path isa AbstractVector && 1<=length(path)<=MAX_SAMPLES ||
        throw(ArgumentError("Invalid pull path length"))
    return Pull(at, Offset3[bench_delta(x) for x in path], flag(raw, "refine"))
end
record(b::Bench) = (; op = "bench", paper = string(b.paper))
function record(e::EdgeGrip)
    grip = (; op = "edge", at = Tuple(e.at), target = Tuple(e.target), e.progress)
    return e.alternating ? merge(grip, (; alternating = true)) : grip
end
function record(e::PointGrip)
    (; op = "point", at = Tuple(e.at), target = Tuple(e.target), e.progress)
end
record(::Flip) = (; op = "flip")
record(::Unfold) = (; op = "unfold")
function record(s::Sweep)
    (; op = "sweep", path = map(Tuple, s.path), s.release, s.refine, s.directional)
end
record(p::Press) = (; op = "press", p.refine)
record(::Unpin) = (; op = "unpin")
record(::Settle) = (; op = "settle")
record(a::Anchor) = (; op = "anchor", at = Tuple(a.at), a.panel)
record(p::Pull) = (; op = "pull", at = Tuple(p.at), path = map(Tuple, p.path), p.refine)
function record(s::Mark)
    return (; op = "mark", inside = Tuple(s.inside), a = Tuple(s.a), b = Tuple(s.b),
        guide = s.align ? "align" : "through", kind = s.kind==VALLEY ? "valley" :
                                                      "mountain")
end
function record(s::Score)
    return (; op = "score", a = Tuple(s.a), b = Tuple(s.b),
        kind = s.kind==VALLEY ? "valley" : "mountain")
end
function bench_info(b::BenchState)
    return (; paper = string(stock(b.mesh)), scores = map(record, b.scores),
        imprints = imprints(b.mesh), held = isnothing(b.held) ? nothing : record(b.held),
        anchors = [a.panel ? merge(record(a), (; region = map(Tuple, a.region))) :
                   record(a) for a in b.anchors], b.moved, b.back, b.spread, b.contacts,
        panels = bench_panels(b.scores, b.mesh), fixed = map(Tuple, b.mesh.rest_uv[b.mesh.pinned]),
        var"local" = any(s->s.bounded, b.scores))
end

function advance(_, op::Bench)
    return BenchState(
        Score[], Anchor[], scored_mesh(Score[], op.paper), false, 0, 0.0, nothing, false, true)
end
function free_sheet(b)
    isnothing(b.held) || throw(ArgumentError("Release the grip first."))
    return b
end
advance(b::BenchState, a::Score) = add_score(free_sheet(b), a)
advance(b::BenchState, a::Mark) = mark_panel(free_sheet(b), a)
advance(b::BenchState, a::Anchor) = toggle_anchor(free_sheet(b), a)
advance(b::BenchState, a::Pull) = replay_pull(free_sheet(b), a)
advance(b::BenchState, a::PointGrip) = hold_point(free_sheet(b), a)
advance(b::BenchState, ::Unfold, motion = nothing) = unfold(free_sheet(b), motion)
advance(b::BenchState, ::Flip, motion = nothing) = flip_sheet(free_sheet(b), motion)
function advance(b::BenchState, a::Press, motion = nothing)
    compress(free_sheet(b), true, motion, a.refine)
end
advance(b::BenchState, ::Unpin) = with_anchors(free_sheet(b), Anchor[])
function advance(b::BenchState, ::Settle, motion = nothing)
    isnothing(b.held) ? compress(b, false) : unload_edge(b, b.held, motion)
end
advance(b::BenchState, a::EdgeGrip) = hold_edge(free_sheet(b), a)
function advance(b::BenchState, a::Sweep, motion = nothing)
    state=sweep(b, a)
    if !isnothing(motion) && length(state.mesh.positions)!=length(b.mesh.positions)
        for frame in motion.frames
            resize!(frame, length(state.mesh.positions))
        end
    end
    return a.release ? advance(state, Settle(), motion) : state
end

function pull_frame(h, draft, cmd, id)
    start=time_ns()
    b=active(h)
    free_sheet(b)
    if haskey(cmd, "at")
        draft=begin_pull(b, material_point(cmd["at"]), flag(cmd, "refine"))
    end
    draft isa PullDraft || throw(ArgumentError("Start a new pull"))
    finish=get(cmd, "finish", false)
    finish isa Bool || throw(ArgumentError("Invalid finish flag"))
    pull_sample!(draft, bench_delta(field(cmd, "delta")))
    state=bench_result(b, draft.mesh, draft.work)
    next=finish ? push_state(h, draft.op, state) : h
    pair=render_pair(next, state, !finish, id, state.mesh, state.residual, start)
    return next, finish ? nothing : draft, pair
end
