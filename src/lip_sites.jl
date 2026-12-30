# A free lip ends where a folded run reaches two overlapping raw
# boundaries. Keep the shorter common length, even with unequal panels.
_lip_len(v) = sqrt(sum(abs2, v))
_lip_dir(v) = v/max(_lip_len(v), eps(Float64))
_lip_at(m, p) = m.positions[bench_node(m, p)]
_lip_flat(p) = Offset3(p[1], p[2], 0)
function _lip_ends(panels, tip, root, w, h)
    ends=PointUV[]
    for panel in panels
        i=findfirst(p->_lip_len(p-tip)<PATTERN_ON_LINE, panel)
        isnothing(i) && continue
        in_panel(panel, root) || continue
        for j in (-1, 1)
            q=panel[mod1(i+j, length(panel))]
            any(k->(tip[k]==0 || tip[k]==(k==1 ? w : h)) && tip[k]==q[k], 1:2) || continue
            q in ends || push!(ends, q)
        end
    end
    return ends
end

# The pinch rises along the table normal, independently of the camera.
# At overlapping tips, a ray on the boundary itself can miss a covering
# layer by a fraction of a millimetre. Test the inside of each leaf.
function _open_above(m, site, side)
    uv=(site.at+site.root+side)/3
    x=m.positions
    p=_pin_sample(m.rest_uv, x, _hit_face(m, uv), uv)
    for tri in m.triangles
        w=_bond_project(x, tri, p, LIP_UP)
        (isnothing(w) || minimum(w)<-1e-8) && continue
        _bond_interp(x, tri, w)[3]>p[3]+1e-7 && return false
    end
    return true
end

function lip_sites(b)
    sites=LipSite[]
    !isnothing(b.hand) && return [b.hand.site]
    (b.spread || !isnothing(b.held)) && return sites
    m=b.mesh
    panels=bench_panels(b.scores, m)
    spec=paper_spec(stock(m))
    for es in crease_runs(m)
        c=crease_info(m, es)
        abs(c.angle)>deg2rad(135.0) || continue
        for (at, root) in ((PointUV(c.a), PointUV(c.b)), (PointUV(c.b), PointUV(c.a)))
            m.pinned[bench_node(m, at)] && continue
            ends=_lip_ends(panels, at, root, spec.width, spec.height)
            length(ends)==2 || continue
            len=minimum(p->_lip_len(p-at), ends)
            len>0.012 || continue
            left, right=(at+len*_lip_dir(p-at) for p in ends)
            (m.pinned[bench_node(m, left)] || m.pinned[bench_node(m, right)]) && continue
            a, d=_lip_at(m, left), _lip_at(m, right)
            _lip_len(a-d)<0.20len || continue
            axis=_lip_flat((a+d)/2-_lip_at(m, root))
            _lip_len(axis)>0.01 || continue
            radial=_lip_flat(_lip_at(m, at)-_lip_at(m, root))
            _lip_len(_cross3(_lip_dir(axis), radial))>0.01 || continue
            side, other=a[3]>d[3] ? (left, right) : (right, left)
            # A folded sheet with no remaining backing has nothing to
            # brace against. Retain an ordinary grab for that case.
            site=LipSite(at, root, side, other)
            any(t->!_wedge(site, sum(i->m.rest_uv[i], t)/3), m.triangles) || continue
            (_open_above(m, site, side) || _open_above(m, site, other)) || continue
            push!(sites, site)
        end
    end
    return sites
end
