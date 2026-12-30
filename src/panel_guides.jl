# A score splits whole convex cells in the initial layout, or just one
# selected cell in a later edit. Its supporting line never cuts a neighbour.
_panel_side(p, i) = (; a = p[i], b = p[mod1(i+1, length(p))])
function in_panel(p, at; strict = false)
    return all(
        i -> _pattern_distance(_panel_side(p, i), at) >=
             (strict ? PATTERN_ON_LINE : 0.0), eachindex(p))
end

function material_panels(scores, paper = :a4)
    spec=paper_spec(paper)
    w, h=spec.width, spec.height
    uv=PointUV[(0, 0), (w, 0), (w, h), (0, h)]
    cells=[[1, 2, 3, 4]]
    for s in scores
        if s.bounded
            mid=(s.a+s.b)/2
            i=findfirst(c->in_panel(uv[c], mid; strict = true), cells)
            isnothing(i) && throw(ArgumentError("Choose a crease within a single panel."))
            children=_cut_panels!(uv, [cells[i]], s)
            length(children)==2 || throw(ArgumentError("The crease must split the panel."))
            splice!(cells, i, children)
        else
            cells=_cut_panels!(uv, cells, s)
        end
    end
    return [uv[c] for c in cells]
end

function locate_panel(scores, at, paper = :a4; cells = material_panels(scores, paper))
    selected=filter(p->in_panel(p, at), cells)
    length(selected)==1 || throw(ArgumentError("Pick a point inside a single panel."))
    return only(selected)
end

function _guide_edge(p, at)
    hits=filter(i->iszero(_pattern_distance(_panel_side(p, i), at)), eachindex(p))
    length(hits)==1 || throw(ArgumentError("Choose the middle of a panel edge."))
    return _panel_side(p, only(hits))
end

# Intersect an affine zero set with the boundary, counting a vertex once.
function _clip_guide(p, d)
    minimum(d)<0<maximum(d) || throw(ArgumentError("Choose a line across the panel."))
    ends=PointUV[]
    for i in eachindex(p)
        j=mod1(i+1, length(p))
        iszero(d[i]) && push!(ends, p[i])
        if d[i]*d[j]<0
            push!(ends, p[i]+(p[j]-p[i])*(d[i]/(d[i]-d[j])))
        end
    end
    length(ends)==2 || throw(ArgumentError("Ambiguous guide. Try two different points."))
    return ends[1], ends[2]
end

# Reflection in the bisector must map a positive length of the first
# finite edge onto the second. A line intersection outside both is insufficient.
function _check_overlap(e, f, a, b)
    tangent=(b-a)/sqrt(sum(abs2, b-a))
    axis=(f.b-f.a)/sqrt(sum(abs2, f.b-f.a))
    function project(x)
        reflected=a+2sum(tangent .* (x-a))*tangent-(x-a)
        return sum(axis .* (reflected-f.a))
    end
    lo, hi=minmax(project(e.a), project(e.b))
    min(hi, sqrt(sum(abs2, f.b-f.a)))-max(lo, 0.0)>PATTERN_ON_LINE ||
        throw(ArgumentError("These edges would not overlap. Choose another pair."))
end

function resolve_mark(scores, m, paper = :a4; cells = material_panels(scores, paper))
    p=locate_panel(scores, m.inside, paper; cells)
    in_panel(p, m.inside; strict = true) ||
        throw(ArgumentError("Choose the inside of a panel."))
    m.kind in (MOUNTAIN, VALLEY) && in_panel(p, m.a) && in_panel(p, m.b) ||
        throw(ArgumentError("Choose both points on the selected panel."))
    sum(abs2, m.b-m.a)>PATTERN_ON_LINE^2 ||
        throw(ArgumentError("Choose two different points."))
    if m.align
        e, f=_guide_edge(p, m.a), _guide_edge(p, m.b)
        d=[_pattern_distance(e, x)-_pattern_distance(f, x) for x in p]
        a, b=_clip_guide(p, [abs(x)<=PATTERN_ON_LINE ? 0.0 : x for x in d])
        _check_overlap(e, f, a, b)
    else
        a, b=_clip_guide(p, [_pattern_distance(m, x) for x in p])
    end
    return Score(a, b, m.kind, true)
end

# Post-seating samples are affine copies of the relaxed material chart
# until the next load. Cut the parent before a grip or mark can freeze
# a temporary sample near a later chord. An explicit refinement or brush
# stroke owns its samples and must survive that cut.
function _cut_basis(b)
    parent=b.sampling
    if !isnothing(parent) && length(parent.levels)==1 && only(parent.levels).automatic
        return parent.mesh
    end
    return b.mesh
end

function mark_panel(b, mark)
    length(b.scores)<16 || throw(ArgumentError("Use up to 16 scores."))
    s=resolve_mark(b.scores, mark, stock(b.mesh); cells = bench_panels(b.scores, b.mesh))
    m=refine_score(_cut_basis(b), s)
    apply_anchors!(m, b.anchors)
    return measure_sheet([b.scores; s], b.anchors, m, b.moved,
        ShellWork(m, b); back = b.back, spread = b.spread, bonds = b.bonds)
end
