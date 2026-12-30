@testitem "Flexible mesh preserves the loaded and unloaded material geometry" tags=[:unit] begin
    using OrigamiSim: Crease, PointUV, flex_sheet

    a, b = PointUV(0, 0.297), PointUV(0.21, 0.087)
    for c in (nothing, Crease(a, b, 0.0), Crease(a, b, deg2rad(35.0)),
        Crease(b, a, deg2rad(-145.0)), Crease(PointUV(0.04, 0.0), PointUV(0.0, 0.04), 0.8))
        mesh = flex_sheet(c)
        uv = mesh.rest_uv
        @test length(uv) == length(unique(uv))
        @test sheet_area(mesh) ≈ 0.210*0.297 rtol=1e-12
        @test all(p -> 0 <= p[1] <= 0.21 && 0 <= p[2] <= 0.297, uv)
        # Euler characteristic of a disk, with each interior edge counted twice.
        @test length(uv)-2length(mesh.triangles)+length(mesh.hinge_edges) == 1
        pdata = build_physics_data(mesh)
        @test max_residual_norm(mesh.positions, pdata) < 1e-7
        @test energy(mesh.positions, pdata) < 1e-18
        @test sum(inv, pdata.inv_mass) ≈ 0.21*0.297*800*1e-4
        if c === nothing || iszero(c.angle)
            @test all(iszero, mesh.rest_angles)
        else
            crease = findall(!iszero, mesh.rest_angles)
            @test 5 <= length(crease) <= 12
            @test all(e->mesh.rest_angles[e]==c.angle, crease)
            @test all(e->mesh.crease_kinds[e]==(c.angle>0 ? VALLEY : MOUNTAIN), crease)
            # Follow the connected marked edges from the original start to end.
            pending = copy(crease)
            current = findfirst(==(c.a), uv)
            while !isempty(pending)
                k = only(findall(e -> current in mesh.hinge_edges[e][1:2], pending))
                e = pending[k]
                deleteat!(pending, k)
                i, j = mesh.hinge_edges[e]
                current = i == current ? j : i
                @test abs(OrigamiSim._cross2(c.b-c.a, uv[current]-c.a)) < 1e-15
            end
            @test uv[current] == c.b
        end
    end
end

@testitem "XPBD bends panels, reproduces the path and springs back" tags=[:unit] begin
    using OrigamiSim: SVector, Crease, PointUV, start_bend, bend_step!, release_step!

    a, b = PointUV(0, 0.297), PointUV(0.21, 0.087)
    at = PointUV(0.165, 0.230)
    delta = SVector(0.000503, 0.01237, 0.05614)
    norm3(v) = sqrt(sum(abs2, v))
    for c in (nothing, Crease(a, b, deg2rad(35.0)), Crease(a, b, deg2rad(145.0)))
        state = start_bend(c, at)
        mesh = state.mesh
        x = mesh.positions
        initial = copy(x)
        @test state.origin == x[state.vertex]
        @test !mesh.pinned[state.vertex]
        @test count(mesh.pinned) >= 3
        @test sum(inv, state.pdata.base_inv_mass) ≈ 0.210*0.297*800*2e-4
        repeated = start_bend(c, at)
        for step in 1:28
            r = bend_step!(state, delta)
            @test isfinite(r)
            @test r == bend_step!(repeated, delta)
            @test sheet_area(mesh) ≈ 0.210*0.297 rtol = 0.02
        end
        @test x == repeated.mesh.positions
        @test mesh.velocities == repeated.mesh.velocities
        @test x[mesh.pinned] == initial[mesh.pinned]
        @test norm3(x[state.vertex]-state.origin) > 0.030
        # Rigid panel rotation would change only the pre-existing crease.
        interior = findall(==(FLAT), mesh.crease_kinds)
        bend = maximum(interior) do e
            i, j, k, l = mesh.hinge_edges[e]
            abs(dihedral_angle(x[i], x[j], x[k], x[l]))
        end
        @test bend > deg2rad(3.0)
        for _ in 1:60
            @test isfinite(release_step!(state))
        end
        @test maximum(norm3.(x .- initial)) < 0.002
        @test x[mesh.pinned] == initial[mesh.pinned]
        @test mesh.rest_angles == repeated.mesh.rest_angles
    end
end

@testitem "Bend rejects unstable slivers and preserves valid small panels" tags=[:unit] begin
    using OrigamiSim: Crease, PointUV, SVector, start_bend, bend_step!, release_step!,
                      flex_sheet

    at = PointUV(0.005, 0.005)
    for c in (Crease(PointUV(0.0, 0.0), PointUV(0.210, 0.005), 0.8),
        Crease(PointUV(0.005, 0.0), PointUV(0.0, 0.005), 0.8))
        @test sheet_area(flex_sheet(c)) ≈ 0.210 * 0.297
        @test_throws ArgumentError start_bend(c, at)
    end
    @test_throws ArgumentError start_bend(nothing, PointUV(-0.001, 0.01))
    @test_throws ArgumentError start_bend(nothing, PointUV(0.210, NaN))

    small = Crease(PointUV(0.040, 0.0), PointUV(0.0, 0.040), 0.8)
    s = start_bend(small, at)
    @test_throws ArgumentError bend_step!(s, SVector(0.0, Inf, 0.0))
    for i in 1:15
        @test isfinite(bend_step!(s, min(i/5, 1.0) * SVector(0.0596, 0.0062, 0.0)))
        @test sheet_area(s.mesh) ≈ 0.210*0.297 rtol = 0.01
    end
    function frame_allocations(s)
        delta = SVector(0.0, 0.0, 0.01)
        return (@allocated(bend_step!(s, delta)), @allocated(release_step!(s)))
    end
    frame_allocations(s)
    @test frame_allocations(s) == (0, 0)
    s.mesh.positions[s.vertex] = SVector(NaN, 0.0, 0.0)
    @test_throws ArgumentError release_step!(s)
end
