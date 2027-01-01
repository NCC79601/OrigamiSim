# An old face may have gained an extra score. A bond still restrains
# its original material region. Use interior witnesses for the current
# cells to avoid joining two groups merely because they share a boundary.
function _bond_members(cells, bonds)
    centres=[sum(p)/length(p) for p in cells]
    group=collect(eachindex(cells))
    for t in bonds
        if t.site>0
            _bond_join!(group, _spot_owner(cells, t.a), _spot_owner(cells, t.b))
            continue
        end
        ids=findall(at->_spot_incident(cells, t, at), centres)
        for i in Iterators.drop(ids, 1)
            _bond_join!(group, first(ids), i)
        end
    end
    return centres, group
end

# Expose exactly the same material components used by Merge and Split.
# Order by material centroids so polygon traversal and bond order do not
# affect layer labels. Unattached sheets have no entry in this list.
function bond_groups(b, cells)
    stacks=Vector{Vector{PointUV}}[]
    isempty(b.bonds) && return stacks
    centres, group=_bond_members(cells, b.bonds)
    ids=sortperm(centres; by = Tuple)
    for key in unique(group[ids])
        members=[cells[i] for i in ids if group[i]==key]
        length(members)>1 && push!(stacks, members)
    end
    return stacks
end

function _bond_selection(b, points, cells)
    uv=sort(points; by = Tuple)
    panels=[locate_panel(b.scores, at, stock(b.mesh); cells) for at in uv]
    allunique(panels) || throw(ArgumentError("Choose each face only once."))
    return uv, panels
end

# Keep explicit picks as the interface witnesses where possible. Expand only
# the reach of the search. Unselected sheets are still real obstructions.
function _expand_selection(b, cells, uv, panels)
    centres, group=_bond_members(cells, b.bonds)
    selected=falses(length(cells))
    for (p, at) in zip(panels, uv)
        i=only(findall(==(p), cells))
        selected[group[i]]=true
        centres[i]=at
    end
    ids=findall(i->selected[group[i]], eachindex(cells))
    sort!(ids; by = i->Tuple(centres[i]))
    return centres[ids], cells[ids], group[ids]
end

"""
    split_bonds(b, points; group=false)

Detach the material faces selected by interior UVs. With `group=true`
remove every connection in each selected component. Return a new bond
list, preserving the order and material samples of unrelated pairs.
"""
function split_bonds(b, points; group = false)
    1<=length(points)<=8 || throw(ArgumentError("Choose one to eight faces."))
    cells=_bond_cells(b)
    uv, panels=_bond_selection(b, points, cells)
    for at in uv
        any(t->_spot_incident(cells, t, at), b.bonds) ||
            throw(ArgumentError("Select a merged face to split."))
    end
    targets=group ? first(_expand_selection(b, cells, uv, panels)) : uv
    return filter(b.bonds) do t
        !any(at->_spot_incident(cells, t, at), targets)
    end
end
