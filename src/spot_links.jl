# A point restraint belongs to exactly one material cell on each side.
# A later crease can pass through a witness, so break boundary ties by
# centroid rather than relying on polygon enumeration order.
function _spot_owner(cells, at)
    best=0
    key=(Inf, Inf)
    for (i, p) in pairs(cells)
        in_panel(p, at) || continue
        here=Tuple(sum(p)/length(p))
        if here<key
            best=i
            key=here
        end
    end
    best>0 || throw(ArgumentError("Cannot locate a joined point on this sheet."))
    return best
end

function _spot_incident(cells, t, at)
    t.site==0 && return (in_panel(t.left, at) || in_panel(t.right, at))
    i=_spot_owner(cells, at)
    return i==_spot_owner(cells, t.a) || i==_spot_owner(cells, t.b)
end

# A ray parallel to a face has no unique plane intersection. Clip
# coplanar segments against all three material half-planes instead.
function _spot_overlap(x, tri, p, q, margin)
    n=_bond_normal(x, tri)
    a=x[first(tri)]
    max(abs(_dot3(n, p-a)), abs(_dot3(n, q-a)))<=1e-12 || return false
    u=_bond_project(x, tri, p, n)
    v=_bond_project(x, tri, q, n)
    (isnothing(u) || isnothing(v)) && return true
    lo, hi=margin, 1-margin
    for i in 1:3
        d=v[i]-u[i]
        if iszero(d)
            u[i]<0 && return false
        elseif d>0
            lo=max(lo, -u[i]/d)
        else
            hi=min(hi, -u[i]/d)
        end
        lo>hi && return false
    end
    return true
end

# Test the *open* segment in the current deformed sheet. Order in a
# selection list, or an existing path in the group graph, is insufficient
# evidence that two locations are adjacent in space.
function _spot_visible(m, p, q)
    x=m.positions
    l=norm(q-p)
    2e-10<l<0.001 || return false
    n=(q-p)/l
    for tri in m.triangles
        v=_bond_project(x, tri, p, n)
        if isnothing(v)
            _spot_overlap(x, tri, p, q, 1e-10/l) && return false
            continue
        end
        minimum(v)>=-1e-10 || continue
        h=_dot3(n, _bond_interp(x, tri, v)-p)
        1e-10<h<l-1e-10 && return false
    end
    return true
end

function _spot_position(m, p)
    t=_hit_face(m, p)
    return _bond_interp(m.positions, t, _bond_weights(m, t, p))
end

# The id is derived on replay. Only UV witnesses leave this state.
# An open chain needs one link per consecutive pair. Never weld nodes,
# connect through an unseen sheet or attach an entire overlapping panel.
function _attach_spot(b, points)
    2<=length(points)<=8 || throw(ArgumentError("Choose two to eight touching faces."))
    cells=_bond_cells(b)
    m=b.mesh
    panels=[locate_panel(b.scores, p, stock(m); cells) for p in points]
    allunique(panels) || throw(ArgumentError("Choose distinct material faces here."))
    length(b.bonds)+length(points)-1<=64 ||
        throw(ArgumentError("Split an existing connection before joining more layers."))
    for t in b.bonds
        t.site==0 && continue
        any(p->min(norm(t.a-p), norm(t.b-p))<1e-6, points) &&
            throw(ArgumentError("A connection already exists here. Split it first."))
    end
    hits=map(p->_spot_position(m, p), points)
    d=last(hits)-first(hits)
    span=norm(d)
    span>1e-10 || throw(ArgumentError("Pick through the touching layers."))
    n=d/span
    site=maximum(t->t.site, b.bonds; init = 0)+1
    bonds=copy(b.bonds)
    for i in 2:length(points)
        a, c=points[i - 1], points[i]
        p, q=hits[i - 1], hits[i]
        # The wire mesh is Float32. Allow small picking roundoff.
        norm(_cross3(n, q-first(hits)))<=1e-6 && _dot3(q-p, n)>0 &&
        _spot_visible(m, p, q) ||
            throw(ArgumentError("Pick consecutive touching layers at the same spot."))
        for t in b.bonds
            t.site==0 && continue
            r, _=_closest_pair(
                Val(:ee), p, q, _spot_position(m, t.a), _spot_position(m, t.b))
            _normsq(r)>1e-20 ||
                throw(ArgumentError("Choose a spot clear of existing connections."))
        end
        push!(bonds, FaceBond(
            a, c, [(a, c)], panels[i - 1], panels[i], PointUV[], PointUV[], site))
    end
    return _spot_result(b, bonds)
end

# Local picks are simple paths in UV. Two surviving fragments may
# belong to one pick even after a face split. Never infer a link from
# spatial proximity, a shared panel or another path through the stack.
function _detach_span(b, points)
    2<=length(points)<=8 && allunique(points) ||
        throw(ArgumentError("Choose a continuous set of local links."))
    keep=trues(length(b.bonds))
    site=0
    for (a, c) in zip(points, Iterators.drop(points, 1))
        owner=site
        i=findfirst(b.bonds) do t
            t.site>0 && (owner==0 || t.site==owner) &&
                ((t.a==a && t.b==c) || (t.a==c && t.b==a))
        end
        isnothing(i) && throw(ArgumentError("Select connected layers at one marker."))
        site=b.bonds[i].site
        keep[i]=false
    end
    return _spot_result(b, b.bonds[keep])
end

function _detach_spot(b, at)
    idx=findfirst(t->t.site>0 && (t.a==at || t.b==at), b.bonds)
    isnothing(idx) && throw(ArgumentError("Select a local connection to split."))
    site=b.bonds[idx].site
    return _spot_result(b, filter(t->t.site!=site, b.bonds))
end

function _spot_result(b, bonds)
    w=ShellWork(b.mesh, b; bonds)
    _check_bonds(b.mesh, w.bonds)
    state=measure_sheet(b.scores, b.anchors, b.mesh, b.moved, w;
        bonds, back = b.back, spread = b.spread)
    return _gripped(state, b.grips)
end

# The point spring has a logarithmic wall at the same separation as the
# independent acceptance check. A fixed stencil is affine in the positions,
# so its norm on a straight solver interval peaks at an endpoint.
function _spot_energy!(g, H, s, r)
    t=_normsq(r)/1e-6
    t<1 || return Inf
    k=12000.0
    scale=k/(1-t)
    curvature=2scale/(1e-6*(1-t))
    if !isnothing(g) || !isnothing(H)
        for i in 1:6
            a=s.nodes[i]
            u=s.weights[i]
            iszero(u) && continue
            isnothing(g) || (g[a]+=(scale*u)*r)
            isnothing(H) && continue
            for j in 1:6
                b=s.nodes[j]
                v=u*s.weights[j]
                iszero(v) && continue
                add_block!(H, a, b, (curvature*v)*r*transpose(r))
                for axis in 1:3
                    H[3a - 3 + axis, 3b - 3 + axis]+=scale*v
                end
            end
        end
    end
    return -0.5e-6*k*log1p(-t)
end
