# Local material frame for a pinch. Only the tools follow prescribed
# trajectories. The sheet sees finite springs, backing support and contact.
const LIP_UP=Offset3(0, 0, 1)
function lip_hand(b, site)
    m=b.mesh
    root, tip, side, other=(_lip_at(m, p) for p in (site.root, site.at, site.side, site.other))
    axis=_lip_dir(_lip_flat((side+other)/2-root))
    delta=_lip_flat(root-tip)
    across=delta-axis*_dot3(delta, axis)
    return LipHand(site, 0.0, 0.0, tip, axis, _lip_dir(across), _lip_len(across))
end

function _wedge(s, p)
    a=s.at-s.root
    v=p-s.root
    for t in (s.side, s.other)
        b=t-s.root
        det=_cross2(a, b)
        abs(det)>1e-12 || continue
        u=_cross2(v, b)/det
        w=_cross2(a, v)/det
        u>1e-7 && w>=-1e-7 && u+w<=1+1e-7 && return true
    end
    return false
end

# Angular bisection samples a bent fan. Every added edge is elastic
# and carries the interpolated 3D surface without any angular bias.
function _sample_fan(m, s; min_altitude = ADAPT_ALTITUDE)
    p=s.root
    for t in (s.side, s.other)
        ray=_lip_dir(s.at-p)+_lip_dir(t-p)
        chord=t-s.at
        den=_cross2(ray, chord)
        abs(den)>1e-10 || continue
        axis=(; a = p, b = p+ray*(_cross2(s.at-p, chord)/den))
        m=_sample_chord(m, axis, min_altitude)
    end
    return m
end

function _sample_chord(m, axis, min_altitude; clearance = 0.0, budget = DENSE_LIMIT)
    edges=ContactData(m).edges
    splits=Dict{Tuple{Int, Int}, Float64}()
    for (i, j) in edges
        params=_score_parameters(axis, m.rest_uv[i], m.rest_uv[j])
        length(params)==1 || continue
        t=only(params)
        min(t, 1-t)*norm(m.rest_uv[i]-m.rest_uv[j])<clearance && continue
        splits[(i, j)]=t
    end
    length(splits)>budget && return m
    length(m.positions)+length(splits)>DENSE_LIMIT && return m
    cut=_adapt_edges(m, edges, splits; limit = DENSE_LIMIT, min_altitude)
    return isnothing(cut) ? m : cut
end

function _lip_work(b, m, h, gain)
    for (i, p) in pairs(m.rest_uv)
        _wedge(h.site, p) || (m.pinned[i]=true)
    end
    w=ShellWork(m, b)
    w.p.mem_stiffness .*= gain
    w.p.mem_compliance ./= gain
    return w
end

function _lift!(m, b, h, progress, motion)
    w=_lip_work(b, m, h, 6.0)
    x=m.positions
    origin=copy(x)
    tip=bench_node(m, h.site.at)
    x0=h.origin
    # Hold the edges under the fingers with a distributed spring load.
    ids=filter(
        i->any(t->_within_score((; a = h.site.at, b = t), m.rest_uv[i]), (
            h.site.side, h.site.other)),
        findall(!, m.pinned))
    springs=GrabState[]
    for step in 1:ceil(Int, 20 * (progress - h.lift))
        t=min(progress, h.lift+step/20)
        empty!(springs)
        for i in ids
            dx=_dot3(origin[i]-x0, h.across)
            r=h.radius-dx
            theta=(t-h.lift)*pi/2
            dz=origin[i][3]-x0[3]
            target=origin[i]+(r*(1-cos(theta))+dz*sin(theta))*h.across+(r*sin(theta)+dz*(cos(theta)-1))*LIP_UP
            push!(springs, GrabState(true, i, target, i==tip ? 85.0 : 1800/length(ids)))
        end
        minimize!(x, w, GrabState(), 6; springs, motion)
        _check_edge_strain(m, w)
    end
    return w
end
function _lip_tongs(m, h, t, strength; distribute = true)
    s=h.site
    centre=h.origin+h.across*h.radius
    springs=GrabState[]
    for (uv, sign) in ((s.side, 1), (s.other, -1))
        d=uv-s.at
        strip=(; a = s.at+0.38d, b = s.at+0.75d)
        ids=distribute ? findall(p->_within_score(strip, p), m.rest_uv) : Int[]
        isempty(ids) && push!(ids, bench_node(m, s.at+0.6d))
        for i in ids
            u=sum((m.rest_uv[i]-s.at) .* d)/sum(abs2, d)
            target=centre+h.radius*(sign*0.5*sinpi(t/2)*h.across+(1-u)*cospi(t/2)*LIP_UP)
            push!(springs, GrabState(true, i, target, strength/length(ids)))
        end
    end
    tip=bench_node(m, s.at)
    target=centre+h.radius*(0.50*sinpi(t/2)*h.forward+cospi(t/2)*LIP_UP)
    push!(springs, GrabState(true, tip, target, 0.55strength))
    return springs
end
function _lip_hinges(m, h)
    line=(; a = h.site.at, b = h.site.root)
    uv=m.rest_uv
    return findall(eachindex(m.hinge_edges)) do e
        i, j=m.hinge_edges[e]
        _within_score(line, uv[i]) && _within_score(line, uv[j])
    end
end
function _spread!(m, b, h, amount, motion)
    w=_lip_work(b, m, h, 12.0)
    shared=_lip_hinges(m, h)
    w.p.hinge_stiffness[shared].*=25.0
    for step in 1:ceil(Int, 20 * (amount - h.spread))
        t=min(amount, h.spread+step/20)*0.78
        w.p.rest_angles[shared].=(1-t) .* m.rest_angles[shared]
        springs=_lip_tongs(m, h, t, 85.0)
        minimize!(m.positions, w, GrabState(), 6; springs, motion)
        _check_edge_strain(m, w)
    end
    return w
end
function _seat!(m, b, h, motion, loaded)
    w=_lip_work(b, m, h, 12.0)
    shared=_lip_hinges(m, h)
    w.p.hinge_stiffness[shared].*=62.5
    w.p.rest_angles[shared].=0.0
    springs=_lip_tongs(m, h, 1.0, 40.0; distribute = false)
    press_patch!(m, w, findall(!, m.pinned); motion, springs, loaded, top = 0.003)
    return w
end
