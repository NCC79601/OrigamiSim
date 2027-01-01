# A gripped material point and a stationary one can separate at most
# by their distance in the sheet. Sample across a taut patch where
# that constraint changes activity along a long hand stroke.
function _taut_band(m, v, path)
    length(m.positions)>=DENSE_LIMIT && return m
    # Band width is the tolerance for a stationary material witness.
    tol=0.0025
    x, uv=m.positions, m.rest_uv
    origin=x[v]
    lastoffset=only(last(path))
    travel=norm(lastoffset)
    travel>=8tol || return m
    sites=Int[]
    for i in eachindex(x)
        rest=norm(uv[i]-uv[v])
        rest>=travel/2-tol || continue
        d=x[i]-origin
        abs(norm(d)-rest)<tol || continue
        abs(norm(d-lastoffset)-rest)<tol || continue
        all(f->abs(norm(d-only(f))-rest)<=2tol, path) && push!(sites, i)
    end
    length(sites)>=2 || return _free_band(m, v, origin+lastoffset, tol)
    neighbours=[Int[] for _ in uv]
    for (i, j) in ContactData(m).edges
        push!(neighbours[i], j)
        push!(neighbours[j], i)
    end
    pairsites=Tuple{Float64, Int, Int}[]
    for (k, i) in pairs(sites), r in 1:(k - 1)

        j=sites[r]
        a, b=uv[i], uv[j]
        span=norm(a-b)
        span>=4tol || continue
        abs(norm(x[i]-x[j])-span)<=PIN_LOCAL_ALTITUDE || continue
        # Reject a nearly radial segment and a chord across an open pocket.
        abs(_cross2(a-uv[v], b-uv[v]))>=span*travel*0.35 || continue
        # Existing collinear hinge chains already let the two sides bend.
        any(
            k->abs(_cross2(b-a, uv[k]-a))<=span*PIN_EPSILON &&
               sum((b-a) .* (uv[k]-a))>0, neighbours[i]) && continue
        push!(pairsites, (-span, i, j))
    end
    # Longer spans resolve more material. Break ties by the original
    # vertex order and cap work even in a tightly folded stack.
    for (_, i, j) in sort!(pairsites)[1:min(end, 8)]
        axis=(; a = uv[i], b = uv[j])
        out=_sample_chord(
            m, axis, PIN_LOCAL_ALTITUDE; clearance = PIN_LOCAL_ALTITUDE, budget = 32)
        length(out.positions)>length(x) || continue
        all((length(x) + 1):length(out.positions)) do k
            d=out.positions[k]-origin
            rest=norm(out.rest_uv[k]-uv[v])
            abs(norm(d)-rest)<tol && abs(norm(d-lastoffset)-rest)<tol
        end || continue
        return out
    end
    return m
end

# When there is no pair of existing sites along the band, interpolate
# the zero of squared excess reach on each edge. A slack layer cannot
# transmit this load through a fold, even if it lies below the grip.
function _free_band(m, v, target, tol)
    x, uv=m.positions, m.rest_uv
    excess=[sum(abs2, x[i]-target)-sum(abs2, uv[i]-uv[v]) for i in eachindex(x)]
    splits=Dict{NTuple{2, Int}, Float64}()
    edges=ContactData(m).edges
    for (i, j) in edges
        a, b=excess[i], excess[j]
        a*b<0 || continue
        t=a/(a-b)
        min(t, 1-t)*norm(uv[i]-uv[j])>=ADAPT_ALTITUDE || continue
        p=x[i]+t*(x[j]-x[i])
        q=uv[i]+t*(uv[j]-uv[i])
        abs(norm(p-x[v])-norm(q-uv[v]))<=tol || continue
        splits[(i, j)]=t
    end
    2<=length(splits)<=min(32, DENSE_LIMIT-length(x)) || return m
    return something(
        _adapt_edges(
            m, edges, splits; limit = DENSE_LIMIT, min_altitude = PIN_LOCAL_ALTITUDE), m)
end

# Use squared excess reach, affine along an unstrained material edge.
# Existing tucks cannot take this load if the grip is slack across them.
function _reach_strip(m, v, path, narrow = false)
    x, uv=m.positions, m.rest_uv
    room=min(32, DENSE_LIMIT-length(x))
    offset=only(last(path))
    travel=norm(offset)
    travel>=0.02 && room>0 || return m
    target=x[v]+offset
    field=[(sum(abs2, x[i]-target)-sum(abs2, uv[i]-uv[v]))/(2travel) for i in eachindex(x)]
    edges=ContactData(m).edges
    # Prefer the zero set. Near an old vertex try the neighbouring
    # level through it, so both sides use the same point. Kinks from
    # dropping tiny cuts independently can lock an otherwise free bend.
    levels=sort!(unique([d for d in field if PIN_EPSILON<abs(d)<=ADAPT_ALTITUDE]); by = abs)
    pushfirst!(levels, 0.0)
    append!(levels, (ADAPT_ALTITUDE/2, -ADAPT_ALTITUDE/2, ADAPT_ALTITUDE, -ADAPT_ALTITUDE))
    height=narrow ? PIN_LOCAL_ALTITUDE/2 : PIN_LOCAL_ALTITUDE
    endpoint=narrow ? height : PIN_EPSILON
    for level in Iterators.take(levels, 12)
        cuts=Dict{NTuple{2, Int}, Float64}()
        for (i, j) in edges
            a, b=field[i]-level, field[j]-level
            a*b<0 && min(abs(a), abs(b))>endpoint || continue
            # Grazing edges in a tucked layer can pick up several
            # spurious intersections beside an existing junction.
            narrow && abs(a-b)<0.2*norm(uv[i]-uv[j]) && continue
            t=a/(a-b)
            p=x[i]+t*(x[j]-x[i])
            q=uv[i]+t*(uv[j]-uv[i])
            reach=norm(q-uv[v])
            abs(norm(p-x[v])-reach)<=0.0025 && abs(norm(p-target)-reach)<=0.0025 || continue
            cuts[(i, j)]=t
        end
        isempty(cuts) && return m
        length(cuts)<=room || continue
        out=_adapt_edges(
            m, edges, cuts; limit = DENSE_LIMIT, min_altitude = height)
        isnothing(out) || return out
    end
    return m
end

# Keep the normal resolution wherever it succeeds. A single thin
# triangle across an older bend can otherwise reject the entire band.
function _narrow_strip(m, v, path)
    out=_reach_strip(m, v, path)
    return out===m ? _reach_strip(m, v, path, true) : out
end
