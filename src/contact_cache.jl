# Buffer disjoint candidates in their original traversal order. Each row
# corresponds to one triangle followed by one row per undirected edge.
mutable struct ContactCache
    data::ContactData
    centre::Vector{Offset3}
    radius::Float64
    gap::Float64
    rows::Vector{Int}
    indices::Vector{Int32}
end

function ContactCache(x, data)
    n = length(x)
    f, e = length(data.faces), length(data.edges)
    # Reserve even the all-overlapping case outside the solve loop.
    return ContactCache(data, copy(x), -1.0, -1.0, zeros(Int, f+e+1),
        Vector{Int32}(undef, n*f+e*(e-1)÷2))
end

# A vertex remains inside the coordinate-wise buffer during a linear
# sweep whenever both endpoints are inside. An excluded pair therefore
# cannot reach the gap anywhere along a trial, including backtracking.
function _contact_candidates!(cache, x, dx, data, gap)
    centre = cache.centre
    radius = cache.radius
    data === cache.data && length(centre)==length(x) ||
        throw(DimensionMismatch("Contact cache belongs to another topology."))
    valid = gap <= cache.gap
    @inbounds for i in eachindex(x)
        p = x[i]
        if maximum(abs, p-centre[i])>radius ||
           (dx!==nothing && maximum(abs, p+dx[i]-centre[i])>radius)
            valid=false
            break
        end
    end
    valid && return nothing
    # A small skin amortizes rebuilds near equilibrium. A larger step
    # expands it to enclose the complete swept segment.
    radius = 0.003
    @inbounds for i in eachindex(x)
        p = x[i]
        if dx===nothing
            centre[i]=p
        else
            q=p+dx[i]
            c=(p+q)/2
            centre[i]=c
            radius=max(radius, maximum(abs, c-p), maximum(abs, c-q))
        end
    end
    cache.radius=radius
    cache.gap=gap
    limit=gap+2radius+_CCD_EPS
    indices, rows=cache.indices, cache.rows
    last=0
    rows[1]=1
    @inbounds for (row, (a, b, c)) in pairs(data.faces)
        lo=min.(centre[a], centre[b], centre[c])
        hi=max.(centre[a], centre[b], centre[c])
        for i in eachindex(centre)
            p=centre[i]
            maximum(max.(lo-p, p-hi))>limit && continue
            (i==a || i==b || i==c) && continue
            last+=1
            indices[last]=i
        end
        rows[row + 1]=last+1
    end
    f=length(data.faces)
    @inbounds for (i, (a, b)) in pairs(data.edges)
        lo, hi=min.(centre[a], centre[b]), max.(centre[a], centre[b])
        for j in 1:(i - 1)
            c, d=data.edges[j]
            lower=max.(lo-max.(centre[c], centre[d]), min.(centre[c], centre[d])-hi)
            maximum(lower)>limit && continue
            (a==c || a==d || b==c || b==d) && continue
            last+=1
            indices[last]=j
        end
        rows[f + i + 1]=last+1
    end
    return nothing
end

@inline _candidates(::Nothing, row, n) = 1:n
@inline function _candidates(cache::ContactCache, row, n)
    @inbounds return view(cache.indices, cache.rows[row]:(cache.rows[row + 1] - 1))
end
