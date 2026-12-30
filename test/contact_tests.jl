@testitem "Contact energy, gradient and Gauss-Newton matrix" tags=[:unit] begin
    using OrigamiSim: ContactData, Offset3, contact!, contact_limit

    function check_allocations(g, H, x, data, dx)
        contact!(g, H, x, data, 0.001, 1e4)
        contact!(g, nothing, x, data, 0.001, 1e4)
        contact_limit(x, dx, data, 0.001)
        @test (@allocated contact!(g, H, x, data, 0.001, 1e4)) == 0
        @test (@allocated contact!(g, nothing, x, data, 0.001, 1e4)) == 0
        @test (@allocated contact_limit(x, dx, data, 0.001)) == 0
    end

    function verify(x, data, distance)
        gap, k = 0.001, 1e4
        g, H = zero(x), zeros(12, 12)
        e, count, d = contact!(g, H, x, data, gap, k)
        @test count == 1
        @test d ≈ distance
        @test e ≈ 0.5*k*(gap-d)^2
        @test maximum(abs, sum(g)) < 1e-12
        @test H ≈ transpose(H)
        # For one active primitive pair the Gauss-Newton matrix has rank one.
        v = collect(Iterators.flatten(g))
        @test H ≈ v*transpose(v)/(2e)
        g0, H0 = copy(g), copy(H)
        @test contact!(g, H, x, data, gap, k) == (e, count, d)
        @test g == 2g0
        @test H == 2H0

        function potential(y)
            return first(contact!(zero(y), nothing, y, data, gap, k))
        end
        for i in eachindex(x), j in 1:3

            dx = zero(x)
            h = 1e-8
            dx[i] = Base.setindex(dx[i], h, j)
            fd = (potential(x+dx)-potential(x-dx))/(2h)
            @test isapprox(g0[i][j], fd; atol = 2e-8)
        end
        rotate(p) = Offset3(p[3], p[1], p[2])
        y = [rotate(p)+Offset3(0.2, -0.1, 0.05) for p in x]
        gy = zero(y)
        @test first(contact!(gy, nothing, y, data, gap, k)) ≈ e
        @test gy ≈ rotate.(g0)
        check_allocations(g, H, x, data, -2g0)
    end

    vf = ContactData([(1, 2, 3)], NTuple{2, Int}[])
    ee = ContactData(NTuple{3, Int}[], [(1, 2), (3, 4)])
    x = Offset3[(0, 0, 0), (0.1, 0, 0), (0, 0.1, 0), (0.02, 0.03, 0.0004)]
    verify(x, vf, 0.0004)
    x[4] = Offset3(0.01, -0.0003, 0.0004)
    verify(x, vf, 0.0005)
    x[4] = Offset3(-0.0003, -0.0004, 0)
    verify(x, vf, 0.0005)
    x[3:4] = Offset3[(0.03, -0.03, 0.0004), (0.07, 0.03, 0.0004)]
    verify(x, ee, 0.0004)
    x[3] = Offset3(0.03, 0.0003, 0.0004)
    verify(x, ee, 0.0005)
end

@testitem "Swept contact with closed features and tangential slip" tags=[:unit] begin
    using OrigamiSim: ContactData, Offset3, contact!, contact_limit

    vf = ContactData([(1, 2, 3)], NTuple{2, Int}[])
    ee = ContactData(NTuple{3, Int}[], [(1, 2), (3, 4)])
    gap = 0.001
    x = Offset3[(0, 0, 0), (0.1, 0, 0), (0, 0.1, 0), (0.02, 0.03, 0.04)]
    dx = zero(x)
    dx[4] = Offset3(0.02, -0.01, -0.08)
    @test 0.49 < contact_limit(x, dx, vf, gap) < 0.5
    # The triangle also moves. Both endpoints of the trial motion are clear.
    dx[1:3] .= Ref(Offset3(0, 0, 0.02))
    @test 0.39 < contact_limit(x, dx, vf, gap) < 0.4
    @test contact_limit(x, -dx, vf, gap) == 1.0
    # A lateral coplanar sweep reaches an edge of the closed face.
    x[4] = Offset3(-0.01, 0.03, 0)
    dx = zero(x)
    dx[4] = Offset3(0.10, 0, 0)
    @test 0.09 < contact_limit(x, dx, vf, gap) < 0.1
    x[4] = Offset3(0.02, 0.03, 1e-7)
    @test contact_limit(x, dx, vf, gap) == 1.0
    dx[4] = Offset3(0, 0, -2e-7)
    @test 0.45 < contact_limit(x, dx, vf, gap) < 0.5

    # Tilt the face so its box overlaps the gliding point in all axes.
    tilted = Offset3[(0, 0, 0), (0.1, 0, 0.1), (0, 0.1, 0.1), (0.02, 0.03, 0.0500001)]
    slide = zero(tilted)
    slide[4] = Offset3(0.03, -0.02, 0.01)
    @test contact_limit(tilted, slide, vf, gap) == 1.0

    # Both edge interiors meet even though all four endpoints stay far apart.
    x[3:4] = Offset3[(0.05, -0.01, 0.01), (0.05, 0.01, 0.01)]
    dx[3:4] .= Ref(Offset3(0, 0, -0.04))
    @test 0.24 < contact_limit(x, dx, ee, gap) < 0.25
    # Prescribe a time of impact, then move every endpoint independently
    # in both directions from that impact configuration.
    velocity = Offset3[(0.03, 0.02, 0.03), (-0.01, 0.03, 0.05),
        (0.01, -0.02, -0.07), (0.02, 0.015, -0.06)]
    face_hit = Offset3[(0, 0, 0), (0.1, 0, 0), (0, 0.1, 0), (0.03, 0.02, 0)]
    edge_hit = Offset3[(0, 0, 0), (0.1, 0, 0), (0.05, 0.04, 0), (0.05, -0.06, 0)]
    for (hit, data) in ((face_hit, vf), (edge_hit, ee)), time in (0.13, 0.52, 0.91)

        alpha = contact_limit(hit-time*velocity, velocity, data, gap)
        @test 0.0 < alpha < time
    end

    # Roundoff makes collinear segments appear very slightly oblique.
    # Translating both cannot close their gap, even with overlapping swept boxes.
    a, u = Offset3(0.103, 0.071, 0), Offset3(0.027, 0.053, 0)
    line = [a, a+u, a+2u, a+3u]
    @test contact_limit(line, fill(2u, 4), ee, gap) == 1.0
    # Parallel and nearly parallel edge sweeps must not divide by zero.
    for offset in (0.0, 1e-14)
        x[3:4] = Offset3[(0.02, -offset, 0.01), (0.08, offset, 0.01)]
        @test 0.24 < contact_limit(x, dx, ee, gap) < 0.25
    end
    x[3:4] = Offset3[(0.05, 0, 0), (0.10, 0, 0)]
    @test contact_limit(x, dx, ee, gap) == 0.0
    @test contact!(zero(x), nothing, x, ee, gap, 1e4) == (0.005, 1, 0.0)
end

@testitem "Moving triangular sheet and contact exclusions" tags=[:unit] begin
    using OrigamiSim: ContactData, Offset3, contact!, contact_limit

    mesh = create_rect_mesh(paper_spec(:a4); nx = 2, ny = 2)
    data = ContactData(mesh)
    x = mesh.positions
    @test length(data.edges) == 16
    @test issorted(data.edges)
    e, n, d = contact!(zero(x), nothing, x, data, 0.001, 1e4)
    @test e == n == 0
    @test 0.08 < d < 0.09
    shift = fill(Offset3(0.25, 0.4, -0.02), length(x))
    @test contact_limit(x, shift, data, 0.001) == 1.0
    # A shared hinge is allowed to rotate. Its opposite vertices cannot
    # pass through the adjacent facet when the two halves nearly coincide.
    left = [p[1] == 0 for p in x]
    x[left] .= [Offset3(0.21, p[2], 0.0004) for p in x[left]]
    g = zero(x)
    e, n, d = contact!(g, nothing, x, data, 0.001, 1e4)
    @test e > 0 && n > 0 && 0 < d <= 0.0004
    @test sum(g[left])[3] < 0
    dx = zero(x)
    dx[left] .= Ref(Offset3(0, 0, -0.0008))
    @test 0.45 < contact_limit(x, dx, data, 0.001) < 0.5
    @test contact_limit(x, -dx, data, 0.001) == 1.0
end
