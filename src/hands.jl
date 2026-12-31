# Every drag has its own origin. An already placed hand supplies a
# Dirichlet constraint during the other hand's drag, never a stored pin.
struct HandDraft
    mesh::SheetMesh
    work::ShellWork
    op::Hold
    vertex::Int
    origin::Offset3
    grips::Vector{PointUV}
    saved::Vector{Offset3}
end

function _gripped(b, grips)
    BenchState(b.scores, b.anchors, b.mesh, b.moved, b.contacts, b.residual, nothing,
        b.back, b.spread, b.bonds, b.gap, nothing, nothing, grips)
end

function begin_hand(b, at; interactive = false)
    isnothing(b.held) || throw(ArgumentError("Release the alignment first."))
    _check_pull_hit(b, at)
    grips=copy(b.grips)
    old=findfirst(p->sum(abs2, p-at)<=PIN_EPSILON^2, grips)
    if isnothing(old)
        length(grips)<MAX_FINGERS ||
            throw(ArgumentError("Drag a hand, or tap it to let go first."))
        # A tight folded rim needs continuous elastic sampling on both
        # sides before the fingers start moving. No angle is prescribed.
        if isempty(grips)
            for site in lip_sites(b)
                _wedge(site, at) || continue
                parent=_cut_basis(b)
                m=_sample_fan(parent, site; min_altitude = 0.0004)
                if m!==parent
                    apply_anchors!(m, b.anchors)
                    b=bench_result(b, m, ShellWork(m, b))
                end
                break
            end
        end
        # If splitting would introduce a sliver, reuse a free corner
        # on the same material triangle.
        m=try
            pin_mesh(b, at)
        catch err
            err isa ArgumentError || rethrow()
            deepcopy(b.mesh)
        end
        v=bench_node(m, at)
        if sum(abs2, m.rest_uv[v]-at)>PIN_EPSILON^2
            v=_pull_vertex(m, at)
        end
        m.rest_uv[v] in grips && throw(ArgumentError("Choose a different grip site."))
        push!(grips, m.rest_uv[v])
    else
        m=deepcopy(b.mesh)
        v=bench_node(m, grips[old])
    end
    m.pinned[v] && throw(ArgumentError("That point is fixed."))
    for p in grips
        p==m.rest_uv[v] || (m.pinned[bench_node(m, p)]=true)
    end
    w=ShellWork(m, b)
    w.p.mem_stiffness .*= 12
    w.p.mem_compliance ./= 12
    w.bonds.stiffness=12000.0
    apply_anchors!(m, b.anchors)
    return HandDraft(
        m, w, Hold(at, Offset3[], interactive), v,
        m.positions[v], grips, similar(m.positions))
end

function hand_sample!(d, delta; finish = true)
    length(d.op.path)<MAX_SAMPLES || throw(ArgumentError("End this drag first."))
    prev=isempty(d.op.path) ? zero(Offset3) : last(d.op.path)
    step=delta-prev
    returning=finish && d.op.interactive && length(d.mesh.positions)>ADAPT_LIMIT &&
              any(!iszero, d.op.path)
    if !iszero(delta) || !iszero(prev) || returning
        # Seat a new hand before accelerating. The first increment can
        # choose which side of a loaded fold opens, even after idle samples.
        fast=_intermediate(d, finish)
        first_move=fast && iszero(prev) && all(iszero, d.op.path)
        n=max(1, ceil(Int, sqrt(_normsq(step))/0.006))
        for j in 1:n
            target=d.origin+prev+(j/n)*step
            grip=GrabState(true, d.vertex, target, 80.0)
            _pressure_trial!(d.mesh, d.work, d.saved, Inf, (grip,), nothing;
                initial_steps = fast && !(first_move && j==1) ? 1 : 5) ||
                throw(ArgumentError("The paper is taut. Move the other hand closer."))
        end
    end
    push!(d.op.path, delta)
end

hand_result(b, d) = _gripped(bench_result(b, d.mesh, d.work), d.grips)
function advance(b::BenchState, op::Hold)
    d=begin_hand(b, op.at; interactive = op.interactive)
    for (i, sample) in pairs(op.path)
        hand_sample!(d, sample; finish = i==length(op.path))
    end
    return hand_result(b, d)
end
function advance(b::BenchState, op::LetGo)
    isempty(b.grips) && throw(ArgumentError("Choose a hand to release."))
    if !isnothing(op.at)
        i=findfirst(p->sum(abs2, p-op.at)<=PIN_EPSILON^2, b.grips)
        isnothing(i) && throw(ArgumentError("Choose an active hand."))
        length(b.grips)>1 && return _gripped(b, deleteat!(copy(b.grips), i))
    end
    return release_hand(b, nothing)
end

function hand_frame(h, draft, cmd, id, start)
    b=active(h)
    haskey(cmd, "others") && throw(ArgumentError("Hold one point at a time."))
    if haskey(cmd, "at")
        draft=begin_hand(b, material_point(cmd["at"]); interactive = flag(cmd, "interactive"))
    end
    draft isa HandDraft || throw(ArgumentError("Place a hand first."))
    finish=flag(cmd, "finish")
    delta=bench_delta(field(cmd, "delta"))
    if haskey(cmd, "via")
        via=cmd["via"]
        finish && via isa AbstractVector && 1<=length(via)<=8 &&
        length(draft.op.path)+length(via)<MAX_SAMPLES ||
            throw(ArgumentError("Invalid hand release path."))
        for sample in map(bench_delta, via)
            hand_sample!(draft, sample; finish = false)
        end
    end
    hand_sample!(draft, delta; finish)
    state=hand_result(b, draft)
    next=finish ? push_state(h, draft.op, state) : h
    pair=render_pair(next, state, !finish, id, state.mesh, state.residual, start)
    return next, finish ? nothing : draft, pair
end

# Only a pressed fold crossing the grip span may relax its old memory.
# Its unloaded angle is measured after loading, just like a new imprint.
function _opening_edges(m, grips)
    result=Int[]
    length(grips)==2 || return result
    for edges in crease_runs(m)
        c=crease_info(m, edges)
        axis=(; a = PointUV(c.a), b = PointUV(c.b))
        isempty(_score_parameters(axis, grips...)) || append!(result, edges)
    end
    return result
end

# The platen lowers both fingertips without inventing lateral travel.
function press_hands(b, motion)
    m=deepcopy(b.mesh)
    shared=_opening_edges(m, b.grips)
    gap=min(b.gap, SEATED_GAP)
    w=ShellWork(m, b; gap)
    w.bonds.stiffness=16000.0
    w.p.mem_stiffness .*= 4
    w.p.mem_compliance ./= 4
    loaded=falses(length(m.positions))
    ids=findall(!, m.pinned)
    springs=GrabState[]
    for at in b.grips
        v=bench_node(m, at)
        x=m.positions[v]
        push!(springs, GrabState(true, v, Offset3(x[1], x[2], 0.0015), 120.0))
    end
    initial=maximum(i->last(b.mesh.positions[i]), ids)
    for pass in 1:2
        press_patch!(m, w, ids; motion, loaded, springs, top = 0.0015)
        maximum(i->last(m.positions[i]), ids)<=max(0.012, 0.20initial) ||
            throw(ArgumentError("The paper is still raised. Spread the grips or release a raised pin."))
        _set_pressure!(m, m.pinned, shared, loaded)
        w=ShellWork(m, b; gap)
        minimize!(m.positions, w, GrabState(), 60; motion)
        _check_edge_strain(m, w)
    end
    height=maximum(i->last(m.positions[i]), ids)
    height>max(0.018, initial*0.30) &&
        throw(ArgumentError("The fold sprang back. Spread the grips or move a raised pin."))
    _check_bonds(m, w.bonds)
    return bench_result(b, m, w)
end
