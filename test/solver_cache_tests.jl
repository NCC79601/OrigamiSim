@testitem "Contact candidates match exhaustive evaluation and swept crossing bounds" tags=[:unit] begin
    using OrigamiSim: ContactData, ContactCache, Offset3, contact!, contact_limit

    function compare(x, dx, data, cache, gap = 0.001)
        g, shortened = zero(x), zero(x)
        H = zeros(3length(x), 3length(x))
        K = zero(H)
        energy, count, closest = contact!(g, H, x, data, gap, 1e4)
        capped = (energy, count, min(gap, closest))
        @test contact!(shortened, K, x, data, gap, 1e4, cache) == capped
        @test shortened == g
        @test K == H
        fill!(K, 0.0)
        @test contact!(nothing, K, x, data, gap, 1e4, cache) == capped
        @test K == H
        @test contact!(nothing, nothing, x, data, gap, 1e4, cache) == capped
        @test contact_limit(x, dx, data, gap, cache) == contact_limit(x, dx, data, gap)
    end

    # The first static query discards the only pair. A later trial moves
    # right through it, ending just as far away on the opposite side.
    x = Offset3[(0, 0, 0), (0.1, 0, 0), (0, 0.1, 0), (0.02, 0.03, 0.04)]
    dx = zero(x)
    dx[4] = Offset3(0, 0, -0.08)
    faces = ContactData([(1, 2, 3)], NTuple{2, Int}[])
    vf = ContactCache(x, faces)
    compare(x, dx, faces, vf)
    @test 0.49 < contact_limit(x, dx, faces, 0.001, vf) < 0.5
    # Increasing the penalty gap at fixed positions must refresh the list.
    wide = ContactCache(x, faces)
    compare(x, zero(x), faces, wide)
    compare(x, zero(x), faces, wide, 0.05)
    edges = ContactData(NTuple{3, Int}[], [(1, 2), (3, 4)])
    @test_throws DimensionMismatch contact_limit(x, dx, edges, 0.001, vf)
    x[3:4] = Offset3[(0.03, -0.03, 0.01), (0.07, 0.03, 0.01)]
    dx[3:4] .= Ref(Offset3(0, 0, -0.04))
    ee = ContactCache(x, edges)
    compare(x, dx, edges, ee)
    @test 0.24 < contact_limit(x, dx, edges, 0.001, ee) < 0.25

    # Exercise both stencil types together, cache reuse and rebuilds.
    m=create_rect_mesh(paper_spec(:square); nx = 4, ny = 4)
    data=ContactData(m)
    cache=ContactCache(m.positions, data)
    x=copy(m.positions)
    dx=[Offset3(0, 0, 0.001sin(i)) for i in eachindex(x)]
    compare(x, dx, data, cache)
    @test last(cache.rows)-1 < length(cache.indices)÷2
    for h in (0.009, 0.002, 0.0004, 0.0003, -0.0005, 0.06)
        for (i, (u, v)) in pairs(m.rest_uv)
            u>0.1 && (x[i]=Offset3(0.2-u, v, h))
        end
        compare(x, dx, data, cache)
    end

    function allocations(x, dx, data, cache)
        g=zero(x)
        cache.radius=-1
        contact!(g, nothing, x, data, 0.001, 1e4, cache)
        contact_limit(x, dx, data, 0.001, cache)
        cache.radius=-1
        @test (@allocated contact!(g, nothing, x, data, 0.001, 1e4, cache))==0
        cache.radius=-1
        @test (@allocated contact_limit(x, dx, data, 0.001, cache))==0
    end
    allocations(x, dx, data, cache)
end

@testitem "Packed free degrees of freedom match a full constrained solve" tags=[:unit] begin
    using OrigamiSim: Offset3, ShellWork, direction!, shell_terms!, Symmetric, cholesky!,
                      ldiv!

    m=create_rect_mesh(paper_spec(:square); nx = 4, ny = 4)
    w=ShellWork(m)
    x=copy(m.positions)
    x[12]+=Offset3(0.0002, -0.0002, 0.004)
    grip=GrabState(true, 12, x[12]+Offset3(0.003, 0.0001, 0.001), 4.0)
    springs=[GrabState(true, 7, x[7]+Offset3(0, 0, 0.003), 8.0)]
    damping=0.12
    for mask in (falses(length(x)), BitVector(isodd(i) for i in eachindex(x)),
        trues(length(x)), falses(length(x)))
        w.p.pinned .= mask
        E, count, _ = shell_terms!(w.gradient, w.H, x, w, grip, 0.0035, springs)
        trial = shell_terms!(nothing, nothing, x, w, grip, 0.0035, springs, w.cache)
        @test trial[1]==E
        @test trial[2]==count
        A=copy(w.H)
        rhs = -collect(Iterators.flatten(w.gradient))
        for row in eachindex(rhs)
            if mask[cld(row, 3)]
                A[row, :].=0
                A[:, row].=0
            end
            A[row, row]+=damping
        end
        ldiv!(cholesky!(Symmetric(A, :L)), rhs)
        full=[Offset3(rhs[j - 2], rhs[j - 1], rhs[j]) for j in 3:3:length(rhs)]
        full .*= min(1.0, 0.015/max(1e-15, maximum(p->sqrt(sum(abs2, p)), full)))
        direction!(w, damping)
        @test all(iszero, w.step[mask])
        @test isapprox(w.step, full; atol = 1e-12, rtol = 1e-9)
    end
end

@testitem "A preloaded brush keeps independent table and ceiling reactions" tags=[:unit] begin
    using OrigamiSim: Offset3, TABLE_K, table!

    top = -2*0.4/TABLE_K
    point(z) = Offset3[(0, 0, z)]
    E(z) = table!(nothing, nothing, point(z), top)
    for z in (2top, 0.75top, 0.5top, 0.25top, -top)
        H, g = zeros(3, 3), zero(point(z))
        @test table!(g, H, point(z), [top]) == E(z)
        h = 1e-9
        @test g[1][3] ≈ (E(z+h)-E(z-h))/(2h) atol=1e-10
        @test H[3, 3] == (top<z<0 ? 2TABLE_K : TABLE_K)
        if z==top/2
            @test iszero(g[1])
            @test E(z) ≈ 0.4^2/TABLE_K
        end
    end
end
