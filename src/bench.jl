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

function layer_hits(raw, key, limit)
    hits=field(raw, key)
    hits isa AbstractVector && 1<=length(hits)<=limit ||
        throw(ArgumentError("Invalid layer selection"))
    points=PointUV[material_point(hit) for hit in hits]
    allunique(points) || throw(ArgumentError("Select distinct layers."))
    return points
end
function other_hits(raw, at)
    haskey(raw, "others") || return PointUV[]
    others=layer_hits(raw, "others", 7)
    at in others && throw(ArgumentError("Select distinct layers."))
    return others
end

function sampling_flags(raw)
    balanced=flag(raw, "balanced")
    isotropic=flag(raw, "isotropic")
    isotropic && !balanced &&
        throw(ArgumentError("Isotropic sampling requires balanced refinement."))
    return balanced, isotropic
end

function read_hand(raw, kind)
    kind in ("subdivide", "carry", "seat", "pinch") && return read_contact_tool(raw, kind)
    if kind=="fan"
        points=layer_hits(raw, "points", 3)
        length(points)==3 || throw(ArgumentError("Choose a centre and two endpoints."))
        return SupportFan(Tuple(points))
    end
    if kind=="span"
        points=layer_hits(raw, "points", 2)
        length(points)==2 || throw(ArgumentError("Choose two pins."))
        return SupportSpan(points...)
    end
    kind=="move" && return read_move(raw)
    if kind in ("dab", "iron", "squeeze")
        radius=number(field(raw, "radius"))
        path=field(raw, "path")
        path isa AbstractVector && 1<=length(path)<=MAX_SAMPLES && 0.004<=radius<=0.08 ||
            throw(ArgumentError("Invalid pressure footprint."))
        points=PointUV[material_point(x) for x in path]
        kind=="squeeze" && return Squeeze(points, radius, flag(raw, "bounded"))
        kind=="iron" && return Iron(points, radius, flag(raw, "keep"))
        return Dab(points, radius, sampling_flags(raw)...)
    end
    kind=="turn" && return read_turn(raw)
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
        release=flag(raw, "release")
        auto=flag(raw, "autoRelease")
        auto && release && throw(ArgumentError("Choose one release mode."))
        starts=get(raw, "breaks", Int[])
        starts isa AbstractVector && length(starts)<length(path) ||
            throw(ArgumentError("Invalid brush breaks"))
        breaks=Int[integer(i, 1, length(path)-1) for i in starts]
        issorted(breaks) && allunique(breaks) ||
            throw(ArgumentError("Unordered brush breaks"))
        return Sweep(PointUV[material_point(x) for x in path], release,
            flag(raw, "refine"), flag(raw, "directional"), auto, breaks)
    end
    kind=="palm" && return Palm()
    kind=="flip" && return Flip()
    kind=="unfold" && return Unfold(flag(raw, "quality"))
    if kind in ("lower", "press")
        adaptive=flag(raw, "adaptive")
        dense=flag(raw, "dense")
        dense && !adaptive &&
            throw(ArgumentError("Dense pressure requires adaptive contact."))
        quality=flag(raw, "quality")
        quality && !dense && throw(ArgumentError("Mesh quality requires dense pressure."))
        rework=flag(raw, "rework")
        balanced=flag(raw, "balanced")
        supported=flag(raw, "supported")
        supported && (!rework || balanced) &&
            throw(ArgumentError("Supported pressure requires a held rework pass."))
        balanced && !rework &&
            throw(ArgumentError("Balanced pressure requires reworking the sheet."))
        rework && !(kind=="press" && quality && flag(raw, "refine")) &&
            throw(ArgumentError("Reworking folds requires full pressure."))
        return kind=="lower" ?
               Lower(layer_hits(raw, "points", 8), adaptive, dense, quality) :
               Press(
            flag(raw, "refine"), adaptive, dense, quality, rework, balanced, supported)
    elseif kind in ("merge", "split") && haskey(raw, "points")
        (haskey(raw, "a") || haskey(raw, "b")) &&
            throw(ArgumentError("Use a single face selection."))
        points=layer_hits(raw, "points", 8)
        spot=flag(raw, "spot")
        span=flag(raw, "span")
        span && !(kind=="split" && spot) &&
            throw(ArgumentError("Only local splits accept a link path."))
        if kind=="split"
            group=flag(raw, "group")
            spot && (group || span!=(length(points)>1)) &&
                throw(ArgumentError("Choose one marker or a path of local links."))
            return SplitFaces(points, group, spot)
        end
        length(points)>=2 || throw(ArgumentError("Select at least two faces."))
        stack=flag(raw, "stack")
        spot && !stack && throw(ArgumentError("A local connection requires a stack."))
        return MergeFaces(points, stack, spot)
    elseif kind=="refine"
        values=field(raw, "points")
        points=values isa AbstractVector && isempty(values) ? PointUV[] :
               layer_hits(raw, "points", 8)
        quality=flag(raw, "quality")
        relax=flag(raw, "relax")
        balanced, isotropic=sampling_flags(raw)
        balanced && !quality &&
            throw(ArgumentError("Balanced sampling requires quality refinement."))
        relax && !quality &&
            throw(ArgumentError("Redistribution requires quality refinement."))
        if haskey(raw, "radius") || haskey(raw, "path")
            radius=number(field(raw, "radius"))
            path=field(raw, "path")
            quality && 0.004<=radius<=0.08 && path isa AbstractVector &&
            1<=length(path)<=MAX_SAMPLES ||
                throw(ArgumentError("Invalid mesh brush."))
            return RefineMesh(
                points, true, PointUV[material_point(v) for v in path],
                radius, relax, balanced, isotropic)
        end
        return RefineMesh(points, quality, PointUV[], 0.0, relax, balanced, isotropic)
    elseif kind in ("lift", "spread")
        progress=number(field(raw, "progress"))
        0<progress<=1 || throw(ArgumentError("Invalid grip travel."))
        return LipGrip(material_point(field(raw, "at")), progress, kind=="spread")
    end
    if kind in ("merge", "split", "angle")
        a, b=material_point(field(raw, "a")), material_point(field(raw, "b"))
        sum(abs2, a-b)>5e-8^2 ||
            throw(ArgumentError("Choose two distinct material locations."))
        if kind=="angle"
            theta=number(field(raw, "angle"))
            abs(theta)<=deg2rad(175.0)+1e-12 ||
                throw(ArgumentError("Keep the fold within 175 degrees."))
            return SetAngle(a, b, theta, flag(raw, "stack"))
        end
        (flag(raw, "spot") || flag(raw, "span")) &&
            throw(ArgumentError("A local connection requires a point list."))
        return FacePair(a, b, kind=="split")
    end
    kind=="unpin" && return Unpin(flag(raw, "raised"))
    kind=="letgo" && return LetGo(haskey(raw, "at") ? material_point(raw["at"]) : nothing)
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
        exact=flag(raw, "exact")
        exact && panel && throw(ArgumentError("Only point pins accept exact placement."))
        return Anchor(at, panel, PointUV[], exact)
    end
    path=field(raw, "path")
    path isa AbstractVector && 1<=length(path)<=MAX_SAMPLES ||
        throw(ArgumentError("Invalid pull path length"))
    deltas=Offset3[bench_delta(x) for x in path]
    interactive=flag(raw, "interactive")
    kind=="hold" && return Hold(at, deltas, interactive)
    return Pull(at, deltas, flag(raw, "refine"), other_hits(raw, at),
        flag(raw, "quality"), interactive)
end
record(b::Bench) = (; op = "bench", paper = string(b.paper))
function record(e::EdgeGrip)
    grip = (; op = "edge", at = Tuple(e.at), target = Tuple(e.target), e.progress)
    return e.alternating ? merge(grip, (; alternating = true)) : grip
end
function record(e::PointGrip)
    (; op = "point", at = Tuple(e.at), target = Tuple(e.target), e.progress)
end
record(::Palm) = (; op = "palm")
record(::Reopen) = (; op = "reopen")
record(::Flip) = (; op = "flip")
record(a::Unfold) = a.quality ? (; op = "unfold", quality = true) : (; op = "unfold")
function record(a::Lower)
    op=(; op = "lower", points = map(Tuple, a.points))
    a.quality && return merge(op, (; adaptive = true, dense = true, quality = true))
    a.dense && return merge(op, (; adaptive = true, dense = true))
    return a.adaptive ? merge(op, (; adaptive = true)) : op
end
_stack_op(op, stack) = stack ? merge(op, (; stack)) : op
function record(a::SetAngle)
    _stack_op((; op = "angle", a = Tuple(a.a), b = Tuple(a.b), a.angle), a.stack)
end
record(a::FacePair) = (; op = a.split ? "split" : "merge", a = Tuple(a.a), b = Tuple(a.b))
function record(s::Sweep)
    item=(; op = "sweep", path = map(Tuple, s.path), s.release, s.refine, s.directional)
    s.auto_release && (item=merge(item, (; autoRelease = true)))
    return isempty(s.breaks) ? item : merge(item, (; s.breaks))
end
record(a::LipGrip) = (; op = a.spread ? "spread" : "lift", at = Tuple(a.at), a.progress)
function record(a::MergeFaces)
    r=_stack_op((; op = "merge", points = map(Tuple, a.points)), a.stack)
    return a.spot ? merge(r, (; spot = true)) : r
end
function record(a::SplitFaces)
    r=(; op = "split", points = map(Tuple, a.points), a.group)
    a.spot && length(a.points)>1 && return merge(r, (; spot = true, span = true))
    return a.spot ? merge(r, (; spot = true)) : r
end
function record(a::Hold)
    op=(; op = "hold", at = Tuple(a.at), path = map(Tuple, a.path))
    return a.interactive ? merge(op, (; interactive = true)) : op
end
record(op::SupportFan) = (; op = "fan", points = [Tuple(p) for p in op.points])
record(op::SupportSpan) = (; op = "span", points = [Tuple(op.a), Tuple(op.b)])
function record(op::MoveHands)
    r=(; op = "move", path = [map(Tuple, f) for f in op.path])
    op.steady && (r=merge(r, (; steady = true)))
    op.adaptive && (r=merge(r, (; adaptive = true)))
    op.swept && (r=merge(r, (; swept = true)))
    op.glide && (r=merge(r, (; glide = true)))
    op.force_only && (r=merge(r, (; forceOnly = true)))
    op.narrow && (r=merge(r, (; narrow = true)))
    op.packet && (r=merge(r, (; packet = true)))
    op.stack_grip && (r=merge(r, (; stackGrip = true)))
    op.align_samples && (r=merge(r, (; alignSamples = true)))
    return op.touch==:firm ? r : merge(r, (; touch = string(op.touch)))
end
function record(op::Squeeze)
    stroke=(; op = "squeeze", path = map(Tuple, op.path), radius = op.radius)
    return op.bounded ? (; stroke..., bounded = true) : stroke
end
function record(op::Iron)
    item=(; op = "iron", path = map(Tuple, op.path), radius = op.radius)
    return op.keep ? (; item..., keep = true) : item
end
function record(op::Dab)
    item=(; op = "dab", path = map(Tuple, op.path), radius = op.radius)
    op.isotropic && return merge(item, (; balanced = true, isotropic = true))
    return op.balanced ? merge(item, (; balanced = true)) : item
end
record(a::LetGo) = isnothing(a.at) ? (; op = "letgo") : (; op = "letgo", at = Tuple(a.at))
function record(a::RefineMesh)
    op=(; op = "refine", points = map(Tuple, a.points))
    a.quality || return op
    op=merge(op, (; quality = true))
    a.relax && (op=merge(op, (; relax = true)))
    a.balanced && (op=merge(op, (; balanced = true)))
    a.isotropic && (op=merge(op, (; isotropic = true)))
    return isempty(a.path) ? op : merge(op, (; path = map(Tuple, a.path), a.radius))
end
function record(p::Press)
    p.supported && return (;
        op = "press", p.refine, p.adaptive, p.dense, p.quality, p.rework, p.supported)
    p.balanced && return (;
        op = "press", p.refine, p.adaptive, p.dense, p.quality, p.rework, p.balanced)
    p.rework && return (; op = "press", p.refine, p.adaptive, p.dense, p.quality, p.rework)
    p.quality &&
        return (; op = "press", p.refine, adaptive = true, dense = true, quality = true)
    p.dense && return (; op = "press", p.refine, adaptive = true, dense = true)
    p.adaptive ? (; op = "press", p.refine, adaptive = true) : (; op = "press", p.refine)
end
record(a::Unpin) = a.raised ? (; op = "unpin", raised = true) : (; op = "unpin")
record(::Settle) = (; op = "settle")
function record(a::Anchor)
    op=(; op = "anchor", at = Tuple(a.at), a.panel)
    return a.exact ? merge(op, (; exact = true)) : op
end
function record(p::Pull)
    grip=(; op = "pull", at = Tuple(p.at), path = map(Tuple, p.path), p.refine)
    p.interactive && (grip=merge(grip, (; interactive = true)))
    p.quality && (grip=merge(grip, (; quality = true)))
    return isempty(p.others) ? grip : merge(grip, (; others = map(Tuple, p.others)))
end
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
    cells=isnothing(b.layout) ?
          (isempty(b.bonds) ? bench_panels(b.scores, b.mesh) : _bond_cells(b)) :
          [b.layout.uv[c] for c in b.layout.cells]
    return (; guided = can_turn(b), paper = string(stock(b.mesh)),
        scores = map(record, b.scores),
        grips = map(Tuple, b.grips), lips = isempty(b.grips) ? lip_sites(b) : LipSite[],
        hand = isnothing(b.hand) ? nothing :
               (;
            at = Tuple(b.hand.site.at), lift = b.hand.lift, spread = b.hand.spread),
        imprints = imprints(b.mesh), ridge = ridge(b), held = isnothing(b.held) ? nothing :
                                                              record(b.held),
        anchors = [anchor_info(b.mesh, a) for a in b.anchors], b.moved, b.back, b.spread, b.contacts,
        creases = [crease_info(b.mesh, es) for es in crease_runs(b.mesh)],
        bonds = [t.site==0 ? (; a = Tuple(t.a), b = Tuple(t.b)) :
                 (; a = Tuple(t.a), b = Tuple(t.b), spot = true, t.site) for t in b.bonds],
        panels = cells, stacks = bond_groups(b, cells), fixed = map(Tuple, b.mesh.rest_uv[b.mesh.pinned]),
        var"local" = any(s->s.bounded, b.scores))
end

function advance(_, op::Bench)
    return BenchState(
        Score[], Anchor[], scored_mesh(Score[], op.paper), false, 0, 0.0, nothing, false, true)
end
function free_sheet(b; allow_fingers = false)
    allow_fingers || isempty(b.grips) ||
        throw(ArgumentError("Release the hands before changing the sheet."))
    isnothing(b.hand) || throw(ArgumentError("Release the lifted fold first."))
    isnothing(b.held) || throw(ArgumentError("Release the grip first."))
    return b
end
advance(b::BenchState, a::Score) = add_score(free_sheet(b), a)
advance(b::BenchState, a::Mark) = mark_panel(free_sheet(b), a)
function advance(b::BenchState, a::Anchor)
    state=toggle_anchor(free_sheet(b; allow_fingers = true), a)
    isempty(b.grips) && return state
    m=state.mesh
    any(p->m.pinned[bench_node(m, p)], b.grips) &&
        throw(ArgumentError("That would pin a held point. Release the finger or choose another spot."))
    length(m.positions)>length(b.mesh.positions) &&
        _check_edge_strain(m, (; contact = ContactData(m)))
    return _gripped(state, b.grips)
end
advance(b::BenchState, a::Pull) = replay_pull(free_sheet(b), a)
advance(b::BenchState, a::PointGrip) = hold_point(free_sheet(b), a)
function advance(b::BenchState, a::Unfold, motion = nothing)
    unfold(free_sheet(b), motion, a.quality)
end
function advance(b::BenchState, a::MergeFaces, motion = nothing)
    free_sheet(b; allow_fingers = a.spot)
    a.spot && return _attach_spot(b, a.points)
    m, bonds=a.stack ? apply_bonds(b, a.points, motion; stack = true) :
             apply_bonds(b, a.points, motion)
    return measure_sheet(b.scores, b.anchors, m, true,
        ShellWork(m, b; bonds, gap = min(b.gap, SEATED_GAP)); back = b.back, bonds)
end
function advance(b::BenchState, op::SplitFaces)
    free_sheet(b; allow_fingers = op.spot)
    if op.spot
        op.group && throw(ArgumentError("Select a local connection or a whole stack."))
        return length(op.points)==1 ? _detach_spot(b, only(op.points)) :
               _detach_span(b, op.points)
    end
    bonds=split_bonds(b, op.points; group = op.group)
    return measure_sheet(b.scores, b.anchors, b.mesh, true,
        ShellWork(b.mesh, b; bonds); back = b.back, bonds)
end
function advance(b::BenchState, op::RefineMesh)
    free_sheet(b; allow_fingers = op.isotropic)
    return refine_sheet(
        b, op.points; quality = op.quality, path = op.path,
        radius = op.radius, relax = op.relax, balanced = op.balanced, isotropic = op.isotropic)
end
advance(b::BenchState, op::LipGrip, motion = nothing) = move_lips(b, op, motion)
function advance(b::BenchState, a::Lower, motion = nothing)
    !isempty(b.grips) && a.dense && return press_hands(b, motion)
    if !isnothing(b.hand) && a.dense && length(a.points)==1 &&
       first(a.points)==b.hand.site.at
        return seat_hand(b, motion)
    end
    lower_layers(free_sheet(b), a.points, motion; adaptive = a.adaptive,
        dense = a.dense, quality = a.quality)
end
function advance(b::BenchState, op::SetAngle, motion = nothing)
    op.stack ? turn_crease(free_sheet(b), op, motion; stack = true) :
    turn_crease(free_sheet(b), op, motion)
end
function advance(b::BenchState, op::FacePair, motion = nothing)
    free_sheet(b)
    if op.split
        pair=findfirst(t->t.site==0 && ((t.a==op.a && t.b==op.b)||(t.b==op.a && t.a==op.b)), b.bonds)
        isnothing(pair) && throw(ArgumentError("Select a merged pair to split."))
        bonds=deleteat!(copy(b.bonds), pair)
        m=b.mesh
    else
        length(b.bonds)<64 && count(t->t.site==0, b.bonds)<16 ||
            throw(ArgumentError("Split a merged pair before adding another."))
        m, bonds=apply_bond(b, op.a, op.b, motion)
    end
    return measure_sheet(
        b.scores, b.anchors, m, true, ShellWork(m, b; bonds); back = b.back, bonds)
end
advance(b::BenchState, ::Flip, motion = nothing) = flip_sheet(free_sheet(b), motion)
function advance(b::BenchState, a::Press, motion = nothing)
    a.supported && return supported_press(b, motion)
    a.rework && return press_contacts(b, motion; balanced = a.balanced)
    !isempty(b.grips) && a.dense && return press_hands(b, motion)
    !isnothing(b.hand) && a.dense && return seat_hand(b, motion)
    a.adaptive && return lower_layers(
        free_sheet(b), PointUV[], motion; adaptive = true, dense = a.dense, quality = a.quality)
    compress(free_sheet(b), true, motion, a.refine)
end
function advance(b::BenchState, op::Unpin)
    isempty(b.grips) && free_sheet(b)
    retained=op.raised ?
             filter(a->anchor_height(b.mesh, a)<=TABLE_SUPPORT_HEIGHT, b.anchors) : Anchor[]
    state=with_anchors(b, retained)
    return isempty(b.grips) ? state : _gripped(state, b.grips)
end
function advance(b::BenchState, ::Settle, motion = nothing)
    isempty(b.grips) || return release_hand(b, motion)
    isnothing(b.hand) || return release_hand(b, motion)
    isnothing(b.held) ? compress(b, false) : unload_edge(b, b.held, motion)
end
advance(b::BenchState, a::EdgeGrip) = hold_edge(free_sheet(b), a)
function advance(b::BenchState, a::Sweep, motion = nothing)
    isnothing(b.hand) && isempty(b.grips) ||
        throw(ArgumentError("Press down or release the lifted fold first."))
    state=sweep(b, a)
    if !isnothing(motion) && length(state.mesh.positions)!=length(b.mesh.positions)
        for frame in motion.frames
            resize!(frame, length(state.mesh.positions))
        end
    end
    release=a.release || (a.auto_release && bend_finished(b, state.mesh))
    return release ? advance(state, Settle(), motion) : state
end

function pull_frame(h, draft, cmd, id)
    start=time_ns()
    b=active(h)
    !haskey(cmd, "at") && haskey(cmd, "interactive") &&
        throw(ArgumentError("Choose the solver schedule at pickup."))
    if draft isa HandDraft && !haskey(cmd, "at") || flag(cmd, "hold")
        return hand_frame(h, draft, cmd, id, start)
    end
    haskey(cmd, "via") && throw(ArgumentError("Only a hand can follow a release path."))
    free_sheet(b)
    if haskey(cmd, "at")
        at=material_point(cmd["at"])
        draft=begin_pull(
            b, at, flag(cmd, "refine"), other_hits(cmd, at);
            quality = flag(cmd, "quality"), interactive = flag(cmd, "interactive"))
    elseif haskey(cmd, "others")
        throw(ArgumentError("Choose layers when starting a pull."))
    end
    draft isa PullDraft || throw(ArgumentError("Start a new pull"))
    finish=get(cmd, "finish", false)
    finish isa Bool || throw(ArgumentError("Invalid finish flag"))
    pull_sample!(draft, bench_delta(field(cmd, "delta")); finish)
    state=bench_result(b, draft.mesh, draft.work)
    next=finish ? push_state(h, draft.op, state) : h
    pair=render_pair(next, state, !finish, id, state.mesh, state.residual, start)
    return next, finish ? nothing : draft, pair
end
