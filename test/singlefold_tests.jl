@testitem "A4 diagonal equilibrium and sign convention" tags=[:unit] begin
    using OrigamiSim: single_fold, SVector

    flat = single_fold()
    @test flat.side == 0
    @test flat.residual < 1e-9
    @test length(flat.mesh.triangles) == 2
    a, b = SVector(0.0, 0.297), SVector(0.210, 0.087)
    corner = SVector(0.210, 0.297)
    for (start, stop, side) in ((a, b, 1), (b, a, -1)), sign in (-1, 1)

        state = single_fold(start, stop, sign * pi / 2)
        @test state.side == side
        @test state.residual < 1e-9
        mesh = state.mesh
        @test count(!iszero, mesh.rest_angles) == 1
        @test only(filter(!=(FLAT), mesh.crease_kinds)) == (sign > 0 ? VALLEY : MOUNTAIN)
        for (uv, p) in zip(mesh.rest_uv, mesh.positions)
            if uv == corner
                @test p ≈ SVector(0.105, 0.192, sign * 0.210 / sqrt(2))
            else
                @test p == SVector(uv..., 0.0)
            end
        end
        replay = single_fold(start, stop, sign * pi / 2)
        @test state.residual == replay.residual
        @test mesh.positions == replay.mesh.positions
        @test mesh.triangles == replay.mesh.triangles
    end

    # Exactly bisecting the sheet moves the directed left even on reversal.
    l, r = SVector(0.0, 0.1485), SVector(0.210, 0.1485)
    for (start, stop) in ((l, r), (r, l))
        state = single_fold(start, stop, pi / 2)
        @test state.side == 1
        for (p, x) in zip(state.mesh.rest_uv, state.mesh.positions)
            @test (x[3] > 0) == ((p[2] - start[2]) * (stop[1] - start[1]) > 0)
        end
    end
end

@testitem "All directed A4 corner, midpoint and near-corner chords" tags=[:unit] begin
    using OrigamiSim: single_fold, SVector

    w, h = 0.210, 0.297
    points = [SVector(u, v) for u in (0.0, w) for v in (0.0, 0.0001, h/2, h-0.0001, h)]
    append!(points, [SVector(u, v) for v in (0.0, h) for u in (0.0001, w/2, w-0.0001)])
    for a in points, b in points

        if (a[1] == b[1] && a[1] in (0.0, w)) || (a[2] == b[2] && a[2] in (0.0, h))
            @test_throws ArgumentError single_fold(a, b, 0.0)
            continue
        end
        for angle in (0.0, deg2rad(175.0), deg2rad(-175.0))
            (; mesh, side, residual) = single_fold(a, b, angle)
            @test length(unique(mesh.rest_uv)) == length(mesh.rest_uv)
            @test length(mesh.triangles) == length(mesh.rest_uv) - 2
            @test sheet_area(mesh) ≈ w * h rtol = 1e-12
            @test residual < 1e-6
            @test energy(mesh.positions, build_physics_data(mesh)) < 1e-18
            @test all(p -> sign(angle) * p[3] >= 0, mesh.positions)
            @test iszero(angle) == all(p -> iszero(p[3]), mesh.positions)
            # Check winding even after wire rounding. Verify the smaller panel
            # moves by summing triangle areas independently in material space.
            wire = [Float32.(uv) for uv in mesh.rest_uv]
            moving = 0.0
            for (i, j, k) in mesh.triangles
                x, y = wire[j] - wire[i], wire[k] - wire[i]
                twice = x[1] * y[2] - x[2] * y[1]
                @test twice > 0
                if any(idx -> mesh.positions[idx][3] != 0, (i, j, k))
                    moving += twice / 2
                end
            end
            @test moving <= w * h / 2 + 1e-8
            hinge = only(filter(mesh.hinge_edges) do (i, j, _, _)
                p, q = mesh.rest_uv[i], mesh.rest_uv[j]
                (p == a && q == b) || (p == b && q == a)
            end)
            @test dihedral_angle((mesh.positions[i] for i in hinge)...) ≈ angle atol = 1e-10
        end
    end
end

@testitem "Malformed A4 chords and angles" tags=[:unit] begin
    using OrigamiSim: single_fold, SVector

    a = SVector(0.210, 0.120)
    b = SVector(0.0, 0.090)
    for p in (SVector(0.01, 0.01), SVector(-1e-12, 0.0), SVector(0.0, 0.298),
        SVector(0.0, 0.00009), SVector(0.20999, 0.297), SVector(0.0, NaN), SVector(Inf, 0.0))
        @test_throws ArgumentError single_fold(a, p, 0.0)
        @test_throws ArgumentError single_fold(p, a, 0.0)
    end
    for angle in (-Inf, NaN, Inf, deg2rad(-175.1), deg2rad(175.1))
        @test_throws ArgumentError single_fold(a, b, angle)
    end
end
