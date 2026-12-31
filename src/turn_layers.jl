# Concentric rims need lateral clearance. Move the outside rim away
# from the overlapping faces, the contained rim towards their interiors.
function _wrap!(x, l, midpoint, depth)
    panels=Dict{Tuple{Int, Int}, Int}()
    folds=Tuple{Int, Int, Int, Int, Offset3}[]
    for (k, c) in pairs(l.cells), r in eachindex(c)

        i, j=c[r], c[mod1(r+1, length(c))]
        edge=minmax(i, j)
        other=get(panels, edge, 0)
        if other==0
            panels[edge]=k
            continue
        end
        a, b=l.x[i], l.x[j]
        ab=b-a
        n=ab/sqrt(sum(abs2, ab))
        u=sum(l.x[c])/length(c)-a
        v=sum(l.x[l.cells[other]])/length(l.cells[other])-a
        u-=_dot3(u, n)*n
        v-=_dot3(v, n)*n
        _dot3(u, v)>0 || continue
        push!(folds, (i, j, other, k, u/sqrt(sum(abs2, u))))
    end
    for (i, j, left, w, n) in folds, (s, t, right, q, d) in folds

        _dot3(n, d)>0.99 && left<right && q<w || continue
        if sum(abs2, l.x[i]-l.x[t])<1e-14
            s, t=t, s
        end
        max(sum(abs2, l.x[i]-l.x[s]), sum(abs2, l.x[j]-l.x[t]))<1e-14 || continue
        delta=depth*n
        x[midpoint[minmax(i, j)]]-=delta
        x[midpoint[minmax(s, t)]]+=delta
        if i!=s
            x[i]-=delta
            x[s]+=delta
        end
        if j!=t
            x[j]-=delta
            x[t]+=delta
        end
    end
end

function _lift_layers!(base, x, tris, ns; tol)
    # Contact pairs on coincident panels use their stack order.
    constraints=Tuple{NTuple{4, Int}, NTuple{4, Float64}, Offset3}[]
    for j in eachindex(tris), i in 1:(j - 1)

        _dot3(ns[i], ns[j])>0.99999 || continue
        a, b=tris[i], tris[j]
        n=ns[i]
        for (A, B, normal) in ((a, b, -n), (b, a, n))
            for v in A
                v in B && continue
                r, w=_closest_pair(Val(:vf), base[v], base[B[1]], base[B[2]], base[B[3]])
                _dot3(r, r)<1e-15 || continue
                push!(constraints, ((v, B...), w, normal))
            end
        end
        for k in 1:3, l in 1:3

            p, q=a[k], a[mod1(k+1, 3)]
            s, t=b[l], b[mod1(l+1, 3)]
            r, w=_closest_pair(Val(:ee), base[p], base[q], base[s], base[t])
            _dot3(r, r)<1e-15 && minimum(abs, w)>1e-6 || continue
            push!(constraints, ((p, q, s, t), w, -n))
        end
    end
    for step in 1:40
        for (ids, w, n) in constraints
            d=tol
            for k in 1:4
                d-=w[k]*_dot3(x[ids[k]], n)
            end
            d>0 || continue
            correction=n*(d/sum(abs2, w))
            for k in 1:4
                x[ids[k]]+=w[k]*correction
            end
        end
    end
end
