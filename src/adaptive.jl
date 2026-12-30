# Keep the original automatic split budget on replay. Dense loads and
# explicit material constraints can use the larger absolute budget.
const ADAPT_LIMIT = 180
const DENSE_LIMIT = 640
_auto_limit(m) = length(m.rest_uv)>ADAPT_LIMIT ? DENSE_LIMIT : ADAPT_LIMIT
const ADAPT_ALTITUDE = 0.001

# A fine local cut must not prevent refinement on another panel.
# Old faces stay exactly as they were; every new child meets its own bound.
function _children_safe(uv, triangles, old_count; min_altitude = ADAPT_ALTITUDE)
    return all(triangles) do tri
        maximum(tri)<=old_count ||
            _min_altitude((; rest_uv = uv, triangles = (tri,)))>=min_altitude-eps(1.0)
    end
end

# Each shared edge has one interpolation point, reused on both sides. The
# caller submits either straight cuts or isolated midpoint splits.
function _adapt_edges(m, edges, splits; limit = ADAPT_LIMIT, min_altitude = ADAPT_ALTITUDE)
    isempty(splits) && return deepcopy(m)
    length(m.rest_uv)+length(splits)<=min(limit, DENSE_LIMIT) ||
        throw(ArgumentError("This alignment would exceed the mesh budget."))
    uv, x, v, pins = copy(m.rest_uv), copy(m.positions), copy(m.velocities), copy(m.pinned)
    chains = Dict{NTuple{2, Int}, Vector{Int}}()
    for (i, j) in edges
        chain = [i]
        t = get(splits, (i, j), 0.0)
        if t > 0
            push!(uv, uv[i]+t*(uv[j]-uv[i]))
            push!(x, x[i]+t*(x[j]-x[i]))
            push!(v, v[i]+t*(v[j]-v[i]))
            push!(pins, pins[i] && pins[j])
            push!(chain, length(uv))
        end
        push!(chain, j)
        chains[(i, j)] = chain
    end
    triangles = NTuple{3, Int}[]
    for tri in m.triangles
        _score_triangle!(triangles, uv, chains, tri)
    end
    _children_safe(uv, triangles, length(m.rest_uv); min_altitude) || return nothing
    hinges = _extract_hinge_edges(triangles)
    rest, kinds = _inherit_memory(m, chains, hinges)
    return SheetMesh(uv, x, v, triangles, hinges, rest, kinds, pins)
end

# Bounded variation in material edge samples avoids repeating a single
# subdivision pattern. The same edge key recovers the parent at unload.
_split_fraction(i, j, quality) = quality ? 0.4+0.2*_radical_inverse(i+3j, 2) : 0.5

function _split_long_hinges(
        m, metric, threshold, cap = ADAPT_LIMIT; limit = _auto_limit(m), quality = false)
    count = min(cap, min(limit, DENSE_LIMIT)-length(m.rest_uv))
    count <= 0 && return m
    uv = m.rest_uv
    candidates = Tuple{Float64, Int}[]
    for (e, (i, j, k, l)) in pairs(m.hinge_edges)
        len = sqrt(sum(abs2, uv[j]-uv[i]))
        len > threshold || continue
        weight = metric(i, j, k, l)
        weight > 0 || continue
        triangles = ((i, j, k), (j, i, l))
        _min_altitude((; rest_uv = uv, triangles)) >= 2ADAPT_ALTITUDE || continue
        push!(candidates, (-weight*len, e))
    end
    isempty(candidates) && return m
    # Resolve competing bends by integrated angle. Allow only one midpoint
    # per face so that each child's altitude is at least half the parent's.
    splits = Dict{NTuple{2, Int}, Float64}()
    for (_, e) in sort!(candidates)
        i, j, k, l = m.hinge_edges[e]
        sides=(minmax(i, k), minmax(j, k), minmax(i, l), minmax(j, l))
        any(edge->haskey(splits, edge), sides) && continue
        splits[(i, j)] = _split_fraction(i, j, quality)
        length(splits) >= count && break
    end
    return something(_adapt_edges(m, ContactData(m).edges, splits; limit), m)
end

"""
    adapt_grip(m, at, target) -> SheetMesh

Refine the material bisector of two distinct registration points (metres).
Return a private mesh with the same piecewise linear state and hinge memory.
Registration makes no assumption about the face currently on the table.
"""
function adapt_grip(m::SheetMesh, at::PointUV, target::PointUV)::SheetMesh
    bench_node(m, at)
    bench_node(m, target)
    span = sqrt(sum(abs2, target-at))
    span > PATTERN_ON_LINE ||
        throw(ArgumentError("Choose two distinct points on the sheet."))
    normal = (target-at)/span
    centre = (at+target)/2
    distance(p) = sum(normal .* (p-centre))
    d = map(distance, m.rest_uv)
    edges = ContactData(m).edges
    # Try the exact bisector first. Each retry reuses nearby vertices only
    # if the previous cut left sub-millimetre slivers. Previously refined
    # faces can require up to 3 mm of clearance. Never move a UV point.
    for tolerance in (PATTERN_ON_LINE, 2ADAPT_ALTITUDE, 3ADAPT_ALTITUDE)
        splits = Dict{NTuple{2, Int}, Float64}()
        for (i, j) in edges
            if d[i]*d[j]<0 && min(abs(d[i]), abs(d[j]))>tolerance
                splits[(i, j)] = d[i]/(d[i]-d[j])
            end
        end
        cut = _adapt_edges(m, edges, splits; limit = DENSE_LIMIT)
        isnothing(cut) && continue
        on_line(i) = abs(distance(cut.rest_uv[i])) <= tolerance
        # Existing long edges deserve the same resolution as transverse cuts.
        return _split_long_hinges(cut, (i, j, k, l)->on_line(i)&&on_line(j), 0.032)
    end
    throw(ArgumentError("Alignment too close to a mesh vertex. Move the target slightly."))
end

"""
    adapt_bend(m) -> SheetMesh

Sample sharp bends on the deformed sheet before pressing or opening it.
Split up to sixteen hinges above 25 degrees per pass. Halving only segments
over 15 mm gives a local density bound under repeated calls.
"""
function adapt_bend(m::SheetMesh)::SheetMesh
    x = m.positions
    function bent(i, j, k, l)
        angle = abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        return angle > deg2rad(25.0) ? angle : 0.0
    end
    result = _split_long_hinges(m, bent, 0.015, 16)
    return result === m ? deepcopy(m) : result
end

include("free_refine.jl")
