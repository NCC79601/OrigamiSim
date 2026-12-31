function read_turn(raw)
    a, b=material_point(field(raw, "a")), material_point(field(raw, "b"))
    scope=get(raw, "scope", "flap")
    scope in ("flap", "stack", "sheet") || throw(ArgumentError("Unknown turn scope."))
    picks=get(raw, "points", nothing)
    whole=scope=="sheet" &&
          (!haskey(raw, "points") || (picks isa AbstractVector && isempty(picks)))
    points=whole ? PointUV[] : layer_hits(raw, "points", 8)
    angle=number(field(raw, "angle"))
    1e-6<abs(angle)<=pi ||
        throw(ArgumentError("Choose a nonzero turn of at most 180 degrees."))
    inside=flag(raw, "inside")
    inside && (scope=="sheet" || abs(angle)<pi-1e-10) &&
        throw(ArgumentError("Tuck a flap with a full 180 degree turn."))
    return Turn(a, b, points, angle, Symbol(scope), flag(raw, "match"), inside)
end

function record(t::Turn)
    (; op = "turn", a = Tuple(t.a), b = Tuple(t.b),
        points = map(Tuple, t.points), t.angle,
        scope = string(t.scope), t.match, t.inside)
end

function can_turn(b)
    !isnothing(b.layout) || (!b.moved && b.spread && !b.back && isempty(b.scores) &&
     isempty(b.anchors) && isempty(b.grips) && isnothing(b.hand) && isnothing(b.held) &&
     isempty(b.bonds) && all(iszero, b.mesh.rest_angles) && isnothing(b.sampling))
end

function _layout(b)
    can_turn(b) ||
        throw(ArgumentError("Start Fold on blank paper or continue a previous Fold."))
    isnothing(b.layout) || return deepcopy(b.layout)
    m=_panel_mesh(Score[], paper_spec(stock(b.mesh)))
    return TurnLayout(m.rest_uv, m.positions, [[1, 2, 3, 4]], [Offset3(0, 0, 1)])
end

_turn_xy(p) = PointUV(p[1], p[2])

# Every cell remains an isometry. Locate material picks in its affine
# chart, independently of the thickness offset of the shell triangles.
function _turn_hit(l, p)
    for c in l.cells
        all(
            i->_pattern_distance((; a = l.uv[c[i]], b = l.uv[c[mod1(i+1, length(c))]]), p)>=-2e-8,
            eachindex(c)) || continue
        i, j=c[1], c[2]
        u=l.uv[j]-l.uv[i]
        k=argmax(s->abs(_cross2(u, l.uv[s]-l.uv[i])), c)
        v=l.uv[k]-l.uv[i]
        s=p-l.uv[i]
        return l.x[i]+(_cross2(s, v)*(l.x[j]-l.x[i])+_cross2(u, s)*(l.x[k]-l.x[i]))/_cross2(u, v)
    end
    throw(ArgumentError("Turn point outside paper."))
end

function _turn_axis(l, t)
    a, b=_turn_xy(_turn_hit(l, t.a)), _turn_xy(_turn_hit(l, t.b))
    axis=b-a
    len=sqrt(sum(abs2, axis))
    len>0.0001 || throw(ArgumentError("Pick two distinct positions for the axis."))
    axis/=len
    t.match && return (a+b)/2, PointUV(-axis[2], axis[1])
    return a, axis
end

# Flood only through material off the hinge. Two sheets sharing a point
# on the axis can turn independently, even if their projections coincide.
function _moving_cells(l, t, a, axis)
    distance(p) = _cross2(axis, _turn_xy(p)-a)
    signs=map(t.points) do p
        d=distance(_turn_hit(l, p))
        abs(d)>2e-7 || throw(ArgumentError("Pick a flap away from the fold line."))
        sign(d)
    end
    side=first(signs)
    all(==(side), signs) || throw(ArgumentError("Choose flaps on the same side."))
    d=map(l.x) do p
        s=side*distance(p)
        abs(s)<2e-7 ? 0.0 : s
    end
    moving=falses(length(l.cells))
    seen=falses(length(d))
    for (i, c) in pairs(l.cells)
        any(j->d[j]>0, c) || continue
        if t.scope==:stack || any(p->in_panel(l.uv[c], p), t.points)
            moving[i]=true
            for j in c
                d[j]>0 && (seen[j]=true)
            end
        end
    end
    changed=true
    while changed
        changed=false
        for (i, c) in pairs(l.cells)
            (moving[i] || !any(j->seen[j], c)) && continue
            moving[i]=changed=true
            for j in c
                d[j]>0 && (seen[j]=true)
            end
        end
    end
    any(seen) || throw(ArgumentError("Pick inside a layer."))
    return moving, seen, d, side
end

function _turn_split!(l, moving, d)
    cuts=Dict{Tuple{Int, Int}, Int}()
    cells=Vector{Int}[]
    flipped=Bool[]
    normals=Offset3[]
    for (k, c) in pairs(l.cells)
        if !moving[k] || !any(i->d[i]<0, c)
            push!(cells, c)
            push!(flipped, moving[k])
            push!(normals, l.normals[k])
            continue
        end
        left, right=Int[], Int[]
        for r in eachindex(c)
            i, j=c[r], c[mod1(r+1, length(c))]
            d[i]>=0 && push!(left, i)
            d[i]<=0 && push!(right, i)
            if d[i]*d[j]<0
                v=get!(cuts, minmax(i, j)) do
                    f=d[i]/(d[i]-d[j])
                    push!(l.uv, l.uv[i]+f*(l.uv[j]-l.uv[i]))
                    push!(l.x, l.x[i]+f*(l.x[j]-l.x[i]))
                    push!(d, 0.0)
                    length(l.uv)
                end
                push!(left, v)
                push!(right, v)
            end
        end
        push!(cells, right, left)
        push!(flipped, false, true)
        push!(normals, l.normals[k], l.normals[k])
    end
    length(cells)<=128 || throw(ArgumentError("This turn would exceed the panel budget."))
    return TurnLayout(l.uv, l.x, cells, normals), flipped
end

function _turn_rotate(p, u, angle)
    s, c=sincos(angle)
    c*p+s*_cross3(u, p)+(1-c)*_dot3(u, p)*u
end

function _turn_order(l, flipped, t)
    fixed=findall(!, flipped)
    packet=findall(flipped)
    if t.inside
        # In a reverse fold the two outside layers enclose the packet.
        length(packet)>=2 && length(fixed)>=2 ||
            throw(ArgumentError("Inside needs a folded edge with two layers."))
        seam=Int[]
        for i in eachindex(fixed)
            c=l.cells[fixed[i]]
            any(k->count(j->j in c, l.cells[k])>=2, packet) && push!(seam, i)
        end
        length(seam)>=2 || throw(ArgumentError("Choose both layers of the fold."))
        lastlow=seam[length(seam) ÷ 2]
        firsthigh=seam[length(seam) ÷ 2 + 1]
        mid=(lastlow+firsthigh)÷2
        half=length(packet)÷2
        return [fixed[1:mid]; reverse(packet[1:half]); reverse(packet[(half + 1):end]);
                fixed[(mid + 1):end]]
    end
    reverse!(packet)
    return t.angle>0 ? [fixed; packet] : [packet; fixed]
end

function _turn_layout!(l, t)
    a, axis=_turn_axis(l, t)
    center=Offset3(a[1], a[2], 0)
    u=Offset3(axis[1], axis[2], 0)
    if t.scope==:sheet
        for p in t.points
            _turn_hit(l, p)
        end
        l.x .= [center+_turn_rotate(x-center, u, t.angle) for x in l.x]
        l.normals .= [_turn_rotate(n, u, t.angle) for n in l.normals]
        if all(n->n[3]<-1+1e-10, l.normals)
            reverse!(l.cells)
            fill!(l.normals, Offset3(0, 0, 1))
        end
        return l
    end
    moving, seen, d, side=_moving_cells(l, t, a, axis)
    all(i->!moving[i] || all(j->abs(l.x[j][3])<=1e-8, l.cells[i]), eachindex(moving)) ||
        throw(ArgumentError("Turn a flat flap before standing it up."))
    any(<(0), d) || throw(ArgumentError("The line must divide the paper."))
    layout, flipped=_turn_split!(l, moving, d)
    any(!, flipped) && any(c->count(i->iszero(d[i]), c)>=2, layout.cells[flipped]) ||
        throw(ArgumentError("The axis must meet the flap."))
    for i in findall(seen)
        layout.x[i]=center+_turn_rotate(layout.x[i]-center, u, t.angle*side)
    end
    if abs(t.angle)<pi-1e-10
        for k in findall(flipped)
            layout.normals[k]=_turn_rotate(layout.normals[k], u, t.angle*side)
        end
        return layout
    end
    ord=_turn_order(layout, flipped, t)
    return TurnLayout(layout.uv, layout.x, layout.cells[ord], layout.normals[ord])
end
