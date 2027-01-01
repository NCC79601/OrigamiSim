# A bent hinge has a preferred closing direction even before its flap
# passes vertical. The difference of the oriented normals points across
# its opening. Unrelated panels use the nearer common projection instead.
function _approach_pair(m, pa, pb, a, b; retry = false)
    x=m.positions
    na, nb=_bond_normal(x, _hit_face(m, a)), _bond_normal(x, _hit_face(m, b))
    dot=_dot3(na, nb)
    shared=count(p->in_panel(pa, p) && in_panel(pb, p), m.rest_uv)>=2
    across=dot<0 || (shared && dot<1-1e-10)
    n=across ? na-nb : na+nb
    return _bond_region(m, pa, pb, a, b, n/sqrt(_normsq(n)), Inf; retry)
end

function _bond_join!(group, i, j)
    a, b=group[i], group[j]
    a==b && return false
    replace!(group, b=>a)
    return true
end

# Solve on the adjacent layers, never across a third one. A minimum spanning
# tree chooses the least travel among unobstructed overlaps. Sorting the input
# by material position fixes the tie order independently of click order.
function _bond_tree(b, points; stack = false, retry = false)
    2<=length(points)<=8 || throw(ArgumentError("Choose two to eight faces."))
    m=b.mesh
    cells=_bond_cells(b)
    uv, panels=_bond_selection(b, points, cells)
    group=collect(eachindex(uv))
    if stack && !isempty(b.bonds)
        uv, panels, group=_expand_selection(b, cells, uv, panels)
    end
    edges=Tuple{Float64, Int, Int, FaceBond}[]
    for i in eachindex(uv), j in (i + 1):length(uv)

        a, c=uv[i], uv[j]
        stack && group[i]==group[j] && continue
        if !stack && any(t->_bond_matches(t, a, c), b.bonds)
            _bond_join!(group, i, j)
            continue
        end
        pa, pb=panels[i], panels[j]
        face=_approach_pair(m, pa, pb, a, c; retry = stack && (retry || length(uv)==2))
        if face isa ArgumentError
            length(uv)==2 && throw(face)
            continue
        end
        samples=bond_work(m, [face]).samples
        cost=sum(s->_normsq(_bond_delta(m.positions, s)), samples)/length(samples)
        push!(edges, (cost, i, j, face))
    end
    selected=FaceBond[]
    for (_, i, j, face) in sort!(edges; by = first)
        _bond_join!(group, i, j) && push!(selected, face)
    end
    # Preserve the existing tree and click order on all successful replays.
    # New candidate interfaces are considered only after a disconnected pass.
    if !allequal(group) && stack && !retry
        return _bond_tree(b, points; stack, retry = true)
    end
    allequal(group) ||
        throw(ArgumentError("Choose one stack of overlapping faces, including the layers between them."))
    isempty(selected) && throw(ArgumentError("These faces are already merged."))
    length(b.bonds)+length(selected)<=64 &&
    count(t->t.site==0, b.bonds)+length(selected)<=16 ||
        throw(ArgumentError("Split an existing pair before merging more faces."))
    return selected
end

"""
    apply_bonds(b, points, motion=nothing; stack=false)

Close a connected selection of material faces on a private sheet. Soft
stitches bring the layers into reach under the same contact and pin
constraints as a pull. Register the seated overlap before tightening
the permanent stitches, leaving hinge memory and prior bonds untouched.
"""
function apply_bonds(b, points, motion = nothing; stack = false)
    guide=_bond_tree(b, points; stack)
    m=deepcopy(b.mesh)
    trial=isnothing(motion) ? nothing : Motion(m.positions)
    isnothing(trial) || sample_motion!(trial, m.positions)
    gap=min(b.gap, SEATED_GAP)
    w=ShellWork(m, b; gap, bonds = [b.bonds; guide])
    start=sum(t->length(t.samples), b.bonds; init = 0)+1
    w.bonds.start=start
    _close_bonds!(m, w, trial, (0.15, 0.8, 3.0, 12.0))
    bonds=copy(b.bonds)
    for g in guide
        face=_approach_pair(m, g.left, g.right, g.a, g.b; retry = stack)
        face isa ArgumentError && throw(face)
        push!(bonds, face)
    end
    # Only the material stencils change. Reuse the solve buffers and
    # contact cache, which depend on topology and position only.
    w.bonds.bonds=bonds
    _bond_stencils!(m, w.bonds)
    _close_bonds!(m, w, trial, (20.0, 100.0, BOND_STIFFNESS))
    _check_bonds(m, w.bonds)
    if !isnothing(trial)
        for i in 1:trial.used
            sample_motion!(motion, trial.frames[i])
        end
    end
    return m, bonds
end

include("bond_groups.jl")
