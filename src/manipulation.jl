# The grip profile belongs to the tool. It never changes the material
# parameters of the sheet on release or its plastic memory during a drag.
function read_touch(raw)
    t=field(raw, "touch")
    t=="soft" && return :soft
    t=="light" && return :light
    t=="fine" && return :fine
    t=="feather" && return :feather
    throw(ArgumentError("Choose a grip strength."))
end

function read_contact_tool(raw, kind)
    if kind=="carry"
        z=number(field(raw, "height"))
        0<=z<=0.2 || throw(ArgumentError("Keep the sheet within 200 mm of the table."))
        return CarrySheet(z)
    elseif kind=="subdivide"
        a=material_point(field(raw, "a"))
        b=material_point(field(raw, "b"))
        norm(a-b)>PIN_EPSILON ||
            throw(ArgumentError("Choose two different material points."))
        return MeshLine(a, b, flag(raw, "sites"))
    end
    gap=number(field(raw, "gap"))
    if kind=="seat"
        0.0005<=gap<=0.005 || throw(ArgumentError("Invalid platen height."))
        verified=flag(raw, "verified")
        touch=verified && field(raw, "touch")=="firm" ? :firm : read_touch(raw)
        transmit=flag(raw, "transmit")
        transmit && !verified &&
            throw(ArgumentError("Transmitted pressure requires a verified seat."))
        rework=flag(raw, "rework")
        rework && !transmit &&
            throw(ArgumentError("Reworking a crease requires transmitted pressure."))
        more=flag(raw, "continueSolve")
        more && !rework &&
            throw(ArgumentError("Extended descent requires a verified rework press."))
        return SeatSheet(touch, gap, verified, transmit, rework, more)
    end
    pairs=field(raw, "pairs")
    0.0002<=gap<=0.02 && pairs isa AbstractVector && 1<=length(pairs)<=MAX_FINGERS÷2 ||
        throw(ArgumentError("Choose one to four finger pairs and a spacing."))
    contacts=PointUV[]
    for pair in pairs
        pair isa AbstractVector && length(pair)==2 ||
            throw(ArgumentError("A pair needs two held points."))
        append!(contacts, material_point.(pair))
    end
    allunique(contacts) || throw(ArgumentError("Use each finger only once."))
    return Pinch(contacts, gap)
end
function record(op::MeshLine)
    data=(; op = "subdivide", a = Tuple(op.a), b = Tuple(op.b))
    return op.sites ? merge(data, (; sites = true)) : data
end
record(op::CarrySheet) = (; op = "carry", height = op.height)
function record(op::SeatSheet)
    data=(; op = "seat", touch = string(op.touch), op.gap)
    op.verified && (data=(; data..., verified = true))
    op.transmit && (data=(; data..., transmit = true))
    op.continue_solve && (data=(; data..., continueSolve = true))
    return op.rework ? (; data..., rework = true) : data
end
function record(op::Pinch)
    (; op = "pinch",
        pairs = [map(Tuple, p) for p in Iterators.partition(op.contacts, 2)], op.gap)
end

# The wire mesh uses Float32. An endpoint selected on an existing vertex
# can drift a few nanometres across an incident edge and create a sliver.
# Only retry failed cuts, so previously accepted paths replay unchanged.
function _sample_endpoint(m, p)
    q=m.rest_uv[bench_node(m, p)]
    return sum(abs2, q-p)<=PIN_EPSILON^2 ? q : p
end

# A pointer stroke can also graze an interior vertex, or end a few
# nanometres inside the rim. Omit cuts too close to an existing node
# and validate the entire remaining subdivision with the same altitude
# floor. This path is used only when both historical attempts failed.
function _retry_sample(m, a, c)
    size=PointUV(maximum(first, m.rest_uv), maximum(last, m.rest_uv))
    rim(x, bound) = x<=PIN_EPSILON ? 0.0 : bound-x<=PIN_EPSILON ? bound : x
    p=rim.(a, size)
    q=rim.(c, size)
    norm(p-q)>PIN_EPSILON || return m
    for clearance in (PIN_LOCAL_ALTITUDE, ADAPT_ALTITUDE)
        cut=_sample_chord(m, MeshLine(p, q), PIN_LOCAL_ALTITUDE; clearance)
        length(cut.positions)>length(m.positions) && return cut
    end
    return m
end

# A stroke starting inside a triangle would otherwise start at the first
# crossed edge. A shared material endpoint lets another stroke meet it
# without releasing a grip. Never slide a missed endpoint to a nearby fold.
function _line_site(m, p)
    length(m.rest_uv)>=DENSE_LIMIT && return m
    q=m.rest_uv[bench_node(m, p)]
    sum(abs2, q-p)<=PIN_EPSILON^2 && return m
    face=_hit_face(m, p)
    d, edge, t=minimum(_pin_candidates(m.rest_uv, face, p))
    out=if d<=PIN_EPSILON^2
        _adapt_edges(m, ContactData(m).edges, Dict(edge=>t);
            limit = DENSE_LIMIT, min_altitude = PIN_LOCAL_ALTITUDE)
    else
        _insert_face_pin(m, face, p; min_altitude = PIN_LOCAL_ALTITUDE)
    end
    return something(out, m)
end

function _line_cuts(base, op)
    m=_sample_chord(base, op, PIN_LOCAL_ALTITUDE)
    length(m.positions)>length(base.positions) && return m
    a=_sample_endpoint(base, op.a)
    c=_sample_endpoint(base, op.b)
    if (a!=op.a || c!=op.b) && norm(a-c)>PIN_EPSILON
        m=_sample_chord(base, MeshLine(a, c), PIN_LOCAL_ALTITUDE)
        length(m.positions)>length(base.positions) && return m
    end
    return _retry_sample(base, a, c)
end

function advance(b::BenchState, op::MeshLine)
    free_sheet(b; allow_fingers = op.sites)
    for pt in (op.a, op.b)
        _hit_face(b.mesh, pt)
    end
    base=op.sites ? _line_site(_line_site(b.mesh, op.a), op.b) : b.mesh
    m=_line_cuts(base, op)
    length(m.positions)>length(b.mesh.positions) ||
        throw(ArgumentError("No safe splits here. Draw across a wider patch."))
    state=with_anchors(b, b.anchors, m)
    isempty(b.grips) && return state
    _check_edge_strain(m, (; contact = ContactData(m)))
    return _gripped(state, b.grips)
end

function shift_height!(m, height, motion)
    shift=Offset3(0, 0, height-minimum(last, m.positions))
    m.positions .+= Ref(shift)
    isnothing(motion) || sample_motion!(motion, m.positions)
end

function advance(b::BenchState, op::CarrySheet, motion = nothing)
    free_sheet(b)
    isempty(b.anchors) || throw(ArgumentError("Release pins before lifting the sheet."))
    m=deepcopy(b.mesh)
    isnothing(motion) || sample_motion!(motion, m.positions)
    shift_height!(m, op.height, motion)
    return bench_result(b, m, ShellWork(m, b))
end

# Smaller tools work over shorter increments. The stiffness ratio
# regulates elastic deflection relative to the user's spring load.
function touch_profile(t)
    t==:soft && return (40.0, 3.0, 0.02, 0.0004, 0.0006, 0.004)
    t==:light && return (20.0, 1.5, 0.02, 0.0004, 0.0004, 0.004)
    t==:fine && return (10.0, 0.5, 0.005, 0.001, 0.0001, 0.0018)
    t==:feather && return (8.0, 0.55, 0.005, 0.002, 0.0001, 0.004)
    throw(ArgumentError("Unknown touch profile."))
end

function soft_work(m, b, touch)
    k, gain, bend, fold, gap, step=touch_profile(touch)
    w=ShellWork(m, b; gap = b.gap<=COMPACT_GAP ? b.gap : gap)
    w.p.mem_stiffness .*= gain
    w.p.mem_compliance ./= gain
    for e in eachindex(m.rest_angles)
        w.p.hinge_stiffness[e]*=abs(m.rest_angles[e])>0.5 ? fold : bend
    end
    return w, k, step
end

# Release the desk support, keeping the world positions of the fingers.
# A light grip allows tangential sliding as the platen comes down.
function advance(b::BenchState, op::SeatSheet, motion = nothing)
    op.verified && return verified_seat(b, op, motion)
    isempty(b.grips) && throw(ArgumentError("Hold the paper first."))
    isempty(b.anchors) ||
        throw(ArgumentError("Release the pins before lowering the paper."))
    m=deepcopy(b.mesh)
    w, k, _=soft_work(m, b, op.touch)
    springs=GrabState[]
    for at in b.grips
        v=bench_node(m, at)
        push!(springs, GrabState(true, v, m.positions[v], k))
    end
    shift_height!(m, 0.0, motion)
    ids=findall(!, m.pinned)
    shared=findall(==(PRESSED), m.crease_kinds)
    for pass in 1:2
        loaded=falses(length(ids))
        press_patch!(m, w, ids; springs, loaded, motion, top = op.gap, min_gap = 1e-8)
        _set_pressure!(m, m.pinned, shared, loaded)
        w=ShellWork(m, b; gap = b.gap<=COMPACT_GAP ? b.gap : SEATED_GAP)
        minimize!(m.positions, w, GrabState(), pass==1 ? 25 : 150; motion)
        _check_edge_strain(m, w)
        empty!(springs)
    end
    _check_bonds(m, w.bonds)
    return bench_result(b, m, w)
end
