# A path in the desk plane is a request for sampling, not a crease.
# Only intersect the two finite segments. A turn through the interior
# of a face can require two cuts on one edge or three on one face.
# Try each arm separately when one pass would be ambiguous.
_fan_xy(x) = PointUV(x[1], x[2])

function _fan_cuts(m, origin, arms, edges; tips = true)
    cuts=Dict{NTuple{2, Int}, Float64}()
    xy=map(x->_fan_xy(x)-origin, m.positions)
    for (i, j) in edges
        a, b=xy[i], xy[j]
        for d in arms
            len=norm(d)
            u, v=_cross2(d, a)/len, _cross2(d, b)/len
            u*v<0 && min(abs(u), abs(v))>PIN_LOCAL_ALTITUDE || continue
            t=u/(u-v)
            margin=tips ? 0.0 : min(2PIN_SPATIAL_RADIUS, 0.075len)
            0<=sum((a+t*(b-a)) .* d)<=sum(abs2, d)-margin*len || continue
            haskey(cuts, (i, j)) && return nothing
            cuts[(i, j)]=t
        end
    end
    for (i, j, k) in m.triangles
        haskey(cuts, minmax(i, j)) && haskey(cuts, minmax(j, k)) &&
            haskey(cuts, minmax(k, i)) && return nothing
    end
    return cuts
end

function _fan_near(x, origin, arms)
    q=_fan_xy(x)-origin
    return any(arms) do d
        t=clamp(sum(q .* d)/sum(abs2, d), 0.0, 1.0)
        norm(q-t*d)<=PIN_LOCAL_ALTITUDE
    end
end

# Group independent intersections first. Discard every cut incident to
# a sliver, then recheck because removing one changes both neighbours.
# The child indices follow the sorted edge order used by _adapt_edges.
function _fan_split(m, edges, cuts, h)
    n=length(m.positions)
    pending=Set{NTuple{2, Int}}()
    for _ in 1:12
        isempty(cuts) && break
        sheet=_adapt_edges(m, edges, cuts; limit = DENSE_LIMIT, min_altitude = 0.0)
        isnothing(sheet) && break
        owners=filter(e->haskey(cuts, e), edges)
        count=length(cuts)
        for tri in sheet.triangles
            maximum(tri)>n && last(_face_shape(sheet.rest_uv, tri...))<h || continue
            for v in tri
                v>n || continue
                edge=owners[v - n]
                delete!(cuts, edge)
                push!(pending, edge)
            end
        end
        count==length(cuts) && return sheet, pending
    end
    return nothing
end

# Only change an unworked, almost flat spoke. Keep all fixed vertices
# and their incident fans, and certify the surface swept by the swap.
function _fan_flip(m, e, h)
    i, j, k, l=m.hinge_edges[e]
    any(v->m.pinned[v], (i, j, k, l)) && return nothing
    m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) || return nothing
    abs(_bend_angle(m, e))<0.01 || return nothing
    uv=m.rest_uv
    min(last(_face_shape(uv, k, l, j)), last(_face_shape(uv, l, k, i)))>=h || return nothing
    length(uv)<DENSE_LIMIT && _stack_flip_safe(m, i, j, k, l) || return nothing
    faces=copy(m.triangles)
    faces[findfirst(t->i in t && j in t && k in t, faces)]=(k, l, j)
    faces[findfirst(t->i in t && j in t && l in t, faces)]=(l, k, i)
    return _mesh_rebuild(m, faces)
end

# Sometimes the opposite side of the fan is much shorter than a spoke.
# Project its midpoint to a neighbouring edge on the sampling path and
# exchange the internal diagonal. Never publish the provisional sliver.
function _fan_support(m, tri, origin, arms, h)
    uv=m.rest_uv
    k=tri[argmin(ntuple(j->norm(uv[tri[mod1(j+1, 3)]]-uv[tri[mod1(j+2, 3)]]), 3))]
    i, j=filter(v->v!=k, tri)
    for a in (i, j)
        edge=minmax(k, a)
        e=findfirst(t->t[1:2]==edge, m.hinge_edges)
        isnothing(e) && continue
        _, _, c, d=m.hinge_edges[e]
        l=c in tri ? d : c
        u, v=minmax(k, l)
        line=uv[v]-uv[u]
        goal=sum(((uv[i]+uv[j])/2-uv[u]) .* line)/sum(abs2, line)
        # Try the projection before moving a little along the same edge.
        # Every candidate stays within the requested sampling corridor.
        for shift in (0.0, 0.02, -0.02, 0.05, -0.05, 0.10, -0.10, 0.16, -0.16)
            t=goal+shift
            0<t<1 || continue
            x=m.positions[u]+t*(m.positions[v]-m.positions[u])
            _fan_near(x, origin, arms) || continue
            piece=_adapt_edges(m, ContactData(m).edges, Dict((u, v)=>t);
                limit = DENSE_LIMIT, min_altitude = h)
            isnothing(piece) && continue
            f=findfirst(t->t[1:2]==edge, piece.hinge_edges)
            isnothing(f) && continue
            repaired=_fan_flip(piece, f, h)
            isnothing(repaired) || return repaired
        end
    end
    return nothing
end

# Route blocked crossings to a sampled neighbour. Bound the number
# of continuous collision tests even on a heavily refined sheet.
function _fan_retile(sheet, pending, origin, arms, h)
    attempts=0
    while !isempty(pending)
        changed=false
        for (e, (i, j, k, l)) in pairs(sheet.hinge_edges)
            (i, j) in pending || continue
            any(v->_fan_near(sheet.positions[v], origin, arms), (k, l)) || continue
            attempts+=1
            attempts<=24 || return nothing
            next=_fan_flip(sheet, e, h/4)
            isnothing(next) && continue
            sheet=next
            delete!(pending, (i, j))
            changed=true
            break
        end
        changed || return nothing
    end
    for _ in 1:8
        uv=sheet.rest_uv
        idx=findfirst(t->last(_face_shape(uv, t...))<h, sheet.triangles)
        isnothing(idx) && return sheet
        length(uv)+2<=DENSE_LIMIT || return nothing
        sheet=_fan_support(sheet, sheet.triangles[idx], origin, arms, h)
        isnothing(sheet) && return nothing
    end
    return nothing
end

# A chord joining intersections on different arms would cut across
# the corner if it fell inside a coarse face on a second layer. Require
# an actual sample near the turn on every face covering its projection.
function _fan_turn_supported(m, origin)
    xy=map(x->_fan_xy(x)-origin, m.positions)
    return all(m.triangles) do (i, j, k)
        a, b, c=xy[i], xy[j], xy[k]
        sides=(_cross2(a, b), _cross2(b, c), _cross2(c, a))
        minimum(sides)<0<maximum(sides) ||
            min(norm(a), norm(b), norm(c))<=PIN_LOCAL_ALTITUDE
    end
end

# Orthographic picking of the turn on each material ply. Interpolate
# in that face only, including velocities. Coincident material hits
# arise on a shared edge and are consumed once.
function _fan_hits(m, origin)
    hits=PointUV[]
    xy=map(x->_fan_xy(x)-origin, m.positions)
    for (i, j, k) in m.triangles
        a, b, c=xy[i], xy[j], xy[k]
        min(norm(a), norm(b), norm(c))<=PIN_LOCAL_ALTITUDE && continue
        det=_cross2(b-a, c-a)
        abs(det)>1e-15 || continue
        u, v=_cross2(c, a)/det, _cross2(a, b)/det
        min(1-u-v, u, v)>=-1e-9 || continue
        uv=m.rest_uv
        at=uv[i]+u*(uv[j]-uv[i])+v*(uv[k]-uv[i])
        any(q->norm(q-at)<PIN_EPSILON, hits)||push!(hits, at)
    end
    return hits
end

function _fan_pivot(m, origin, h)
    targets=_fan_hits(m, origin)
    length(targets)<=16 && length(m.positions)+length(targets)<=DENSE_LIMIT ||
        return nothing
    for at in targets
        face=_hit_face(m, at)
        any(i->norm(_fan_xy(m.positions[i])-origin)<=PIN_LOCAL_ALTITUDE, face) && continue
        piece=_insert_face_pin(m, face, at; min_altitude = h)
        if isnothing(piece)
            for (d, (i, j), t) in sort(collect(_pin_candidates(m.rest_uv, face, at)))
                0<t<1 && d<=PIN_LOCAL_ALTITUDE^2 || continue
                x=m.positions[i]+t*(m.positions[j]-m.positions[i])
                norm(_fan_xy(x)-origin)<=PIN_LOCAL_ALTITUDE || continue
                piece=_adapt_edges(m, ContactData(m).edges, Dict((i, j)=>t);
                    limit = DENSE_LIMIT, min_altitude = h)
                isnothing(piece) || break
            end
        end
        isnothing(piece) && return nothing
        piece.pinned[end]=false
        m=piece
    end
    return m
end

# At an acute tip, two crossings can be closer than the safe altitude.
# Keep every feasible cut. If an intersection would form a sliver, an
# endpoint pin can support the end of its span without that extra cut.
# The central part of each span still needs uninterrupted sampling.
function _fan_span(m, origin, arms, h; tips = true)
    edges=ContactData(m).edges
    cuts=_fan_cuts(m, origin, arms, edges)
    isnothing(cuts) && return nothing
    isempty(cuts) && return m
    n=length(m.positions)
    length(cuts)+n<=DENSE_LIMIT || return nothing
    split=_fan_split(m, edges, cuts, h)
    isnothing(split) && return nothing
    sheet, pending=split
    if !tips && !isempty(pending)
        interior=_fan_cuts(m, origin, arms, edges; tips = false)
        isnothing(interior) && return nothing
        filter!(key->haskey(interior, key), pending)
    end
    out=_fan_retile(sheet, pending, origin, arms, h)
    isnothing(out) && return nothing
    # Two point pins on a split edge are not a clamp.
    out.pinned[(n + 1):end].=false
    return out
end

function _fan_certified(out, origin, arms; tips = true)
    _fan_turn_supported(out, origin) || return false
    final=ContactData(out).edges
    residual=_fan_cuts(out, origin, arms, final; tips)
    !isnothing(residual) && isempty(residual) || return false
    return _swept_strain_ok(out.positions, out.positions, out.rest_uv, final)
end

function _sample_fan(m, a::Int, p::Int, b::Int)
    n=length(m.positions)
    n<DENSE_LIMIT && !isempty(m.triangles) || return nothing
    a!=p && p!=b && a!=b || return nothing
    count(m.pinned)==3 && all(i->1<=i<=n && m.pinned[i], (a, p, b)) || return nothing
    _in_seat(m.positions, 0.001) || return nothing
    h=PIN_LOCAL_ALTITUDE/2
    _min_altitude(m)>=h || return nothing
    origin=_fan_xy(m.positions[p])
    u, v=_fan_xy(m.positions[a])-origin, _fan_xy(m.positions[b])-origin
    abs(_cross2(u, v))>PIN_LOCAL_ALTITUDE*max(norm(u), norm(v)) || return nothing
    arms=isless(Tuple(v), Tuple(u)) ? (u, v) : (v, u)
    direct=_fan_span(m, origin, arms, h)
    direct===m && return nothing
    !isnothing(direct) && _fan_certified(direct, origin, arms) && return direct
    sheet=_fan_pivot(m, origin, h)
    isnothing(sheet) && return nothing
    for arm in arms
        sheet=_fan_span(sheet, origin, (arm,), h; tips = false)
        isnothing(sheet) && return nothing
    end
    length(sheet.positions)>n && _fan_certified(sheet, origin, arms; tips = false) ||
        return nothing
    return sheet
end

function advance(b::BenchState, op::SupportFan)
    free_sheet(b)
    all(t->t.site>0, b.bonds) ||
        throw(ArgumentError("Split merged layers before sampling across them."))
    length(b.anchors)==3 && all(a->!a.panel, b.anchors) &&
    all(p->any(a->a.at==p, b.anchors), op.points) && allunique(op.points) ||
        throw(ArgumentError("Pin a centre and two endpoints."))
    _in_seat(b.mesh.positions, 0.001) ||
        throw(ArgumentError("Use Hold flat before placing the three pins."))
    pivot, a, c=map(p->bench_node(b.mesh, p), op.points)
    sheet=_sample_fan(b.mesh, a, pivot, c)
    isnothing(sheet) &&
        throw(ArgumentError("No safe extra samples along both arms. Try moving a pin."))
    isempty(b.bonds) || _check_bonds(sheet, bond_work(sheet, b.bonds))
    return with_anchors(b, b.anchors, sheet)
end
