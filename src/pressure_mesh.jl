# Allocate resolution across a loaded bend. Its wrap angle divided by
# the transverse distance between face centroids estimates curvature.
function _pressure_metric(b, m, points)
    n=length(b.mesh.positions)
    selected=trues(n)
    if !isempty(points)
        fill!(selected, false)
        selected[pressure_patch(b, points)].=true
    end
    metric=Dict{NTuple{2, Int}, Float64}()
    uv, x=m.rest_uv, m.positions
    for (i, j, k, l) in m.hinge_edges
        max(i, j, k, l)<=n || continue
        theta=abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        theta>deg2rad(15.0) || continue
        axis=uv[j]-uv[i]
        normal=PointUV(-axis[2], axis[1])/sqrt(sum(abs2, axis))
        span=abs(sum(normal .* (uv[k]-uv[l])))/3
        for a in (i, j), c in (k, l)

            selected[a] && selected[c] || continue
            edge=uv[c]-uv[a]
            # The squared projection favours edges across, not along,
            # the hinge. A long tangent has no directional error here.
            weight=theta/span*sum(normal .* edge)^2/sum(abs2, edge)
            key=minmax(a, c)
            metric[key]=max(get(metric, key, 0.0), weight)
        end
    end
    return metric
end

function _pressure_shape(uv, i, j, k, l, fraction = 0.5)
    nodes=(uv[i], uv[j], uv[k], uv[l],
        fraction==0.5 ? (uv[i]+uv[j])/2 : uv[i]+fraction*(uv[j]-uv[i]))
    for (a, b, c) in ((1, 5, 3), (5, 2, 3), (2, 5, 4), (5, 1, 4))
        sine, h=_face_shape(nodes, a, b, c)
        sine>=sind(10.0) && h>=ADAPT_ALTITUDE || return false
    end
    return true
end

# Pressure passes only touch original edges whose two faces have not
# already been subdivided. Each added midpoint has a unique inverse.
function _pressure_parents(original; quality = false)
    uv=original.rest_uv
    return Dict(uv[i]+_split_fraction(i, j, quality)*(uv[j]-uv[i])=>(i, j)
    for (i, j, _, _) in original.hinge_edges)
end

function pressure_pass(
        b, m, points::Vector{PointUV}; motion = nothing,
        dense = false, quality = false)::SheetMesh
    isnothing(b.held) || return m
    metric=_pressure_metric(b, m, points)
    n=length(b.mesh.positions)
    for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        if max(i, j, k, l)>n || m.crease_kinds[e]!=FLAT || !iszero(m.rest_angles[e]) ||
           m.pinned[i] || m.pinned[j]
            delete!(metric, (i, j))
        end
    end
    function weight(i, j, k, l)
        w=get(metric, (i, j), 0.0)
        w>0 && _pressure_shape(m.rest_uv, i, j, k, l, _split_fraction(i, j, quality)) ? w :
        0.0
    end
    # Subdivide in bounded batches. A second pass can use the curvature
    # measured under load, without spending the full budget at pickup.
    out=quality ? _split_long_hinges(m, weight, 0.010, 18; quality, limit = DENSE_LIMIT) :
        dense ? _split_long_hinges(m, weight, 0.012, 16; limit = DENSE_LIMIT) :
        _split_long_hinges(m, weight, 0.018, 6)
    out===m && return m
    apply_anchors!(out, b.anchors)
    out.pinned[eachindex(m.pinned)].=m.pinned
    if !isnothing(motion)
        parents=_pressure_parents(b.mesh; quality)
        for (step, frame) in pairs(motion.frames)
            resize!(frame, length(out.positions))
            step>motion.used && continue
            for v in (length(m.positions) + 1):length(out.positions)
                i, j=parents[out.rest_uv[v]]
                frame[v]=quality ?
                         frame[i]+_split_fraction(i, j, true)*(frame[j]-frame[i]) :
                         (frame[i]+frame[j])/2
            end
        end
    end
    return out
end

"""Create a private mesh before a free press. Empty points load the whole sheet."""
function adaptive_pressure(b, points::Vector{PointUV}; dense = false,
        motion = nothing, quality = false)::SheetMesh
    m=pressure_pass(b, b.mesh, points; dense, motion, quality)
    return m===b.mesh ? deepcopy(m) : m
end

# Test all proximity pairs affected by removing the midpoint. The extra
# clearance exceeds its admissible travel back to the original segment.
function _pressure_contact(m, edges, v, gap = CONTACT_GAP)
    x=m.positions
    pad=(gap+0.0001)^2
    for (i, j, k) in m.triangles
        if v in (i, j, k)
            for p in eachindex(x)
                p in (i, j, k) && continue
                r, _=_closest_pair(Val(:vf), x[p], x[i], x[j], x[k])
                _normsq(r)<pad && return true
            end
        else
            r, _=_closest_pair(Val(:vf), x[v], x[i], x[j], x[k])
            _normsq(r)<pad && return true
        end
    end
    for (i, j) in edges
        v in (i, j) || continue
        for (k, l) in edges
            (k in (i, j) || l in (i, j)) && continue
            r, _=_closest_pair(Val(:ee), x[i], x[j], x[k], x[l])
            _normsq(r)<pad && return true
        end
    end
    return false
end

# Samples used to bind two faces must retain their interpolation stencil.
function _bonded_patch(b, m, v)
    isempty(b.bonds) && return false
    for tri in m.triangles
        v in tri || continue
        uv=map(i->m.rest_uv[i], tri)
        for bond in b.bonds, pair in bond.samples, p in pair
            in_panel(uv, p) && return true
        end
    end
    return false
end

function _relaxed_midpoint(b, m, edges, v, i, j, quality = false)
    (m.pinned[v] || _bonded_patch(b, m, v)) && return false
    x=m.positions
    t=_split_fraction(i, j, quality)
    sample(y) = quality ? y[i]+t*(y[j]-y[i]) : (y[i]+y[j])/2
    _normsq(x[v]-sample(x))<=(quality ? 0.00004 : 0.000025)^2 || return false
    iszero(m.velocities[v]-sample(m.velocities)) || return false
    x[v][3]>=-1e-8 || return false
    for (e, (a, b, c, d)) in pairs(m.hinge_edges)
        v in (a, b) || continue
        m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) || return false
        abs(dihedral_angle(x[a], x[b], x[c], x[d]))<deg2rad(3.0) || return false
    end
    return !_pressure_contact(m, edges, v, quality ? min(b.gap, SEATED_GAP) : CONTACT_GAP)
end

"""
    compact_pressure(b,m,original;motion=nothing)

Undo only pressure subdivisions that have relaxed since insertion.
Preserve the actual end state and memory of all remaining material nodes.
"""
function compact_pressure(
        b, m, original::SheetMesh; motion = nothing, quality = false)::SheetMesh
    n=length(original.positions)
    length(m.positions)>n || return m
    parents=_pressure_parents(original; quality)
    edges=ContactData(m).edges
    keep=Dict{NTuple{2, Int}, Float64}()
    for v in (n + 1):length(m.positions)
        key=get(parents, m.rest_uv[v], nothing)
        isnothing(key) && return m
        _relaxed_midpoint(b, m, edges, v, key..., quality) ||
            (keep[key]=_split_fraction(key..., quality))
    end
    n+length(keep)==length(m.positions) && return m
    out=_adapt_edges(original, ContactData(original).edges, keep; limit = DENSE_LIMIT)
    isnothing(out) && return m
    source=Dict(p=>i for (i, p) in pairs(m.rest_uv))
    ids=[source[p] for p in out.rest_uv]
    out.positions .= m.positions[ids]
    out.velocities .= m.velocities[ids]
    out.pinned .= m.pinned[ids]
    _edge_strain_ok(out, (; contact = ContactData(out))) || return m
    # Pressure may have updated neighbouring rest angles. Recover them
    # from the loaded mesh, not the pre-press snapshot.
    for (e, (i, j, _, _)) in pairs(out.hinge_edges)
        a, c=minmax(ids[i], ids[j])
        f=searchsortedfirst(m.hinge_edges, (a, c, 0, 0))
        if f<=length(m.hinge_edges) && m.hinge_edges[f][1:2]==(a, c)
            out.crease_kinds[e]=m.crease_kinds[f]
            out.rest_angles[e]=m.rest_angles[f]
        end
    end
    if !isnothing(motion)
        for (step, frame) in pairs(motion.frames)
            step<=motion.used && copyto!(frame, frame[ids])
            resize!(frame, length(ids))
        end
    end
    return out
end
