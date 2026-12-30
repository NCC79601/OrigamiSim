@testitem "paper_spec presets and validation" tags=[:unit] begin
    using OrigamiSim

    sq = paper_spec(:square)
    @test sq isa PaperSpec
    @test sq.preset === SQUARE
    @test sq.width ≈ 0.200
    @test sq.height ≈ 0.200
    @test sq.thickness ≈ 0.0005

    a4 = paper_spec(:a4)
    @test a4.preset === A4
    @test a4.width ≈ 0.210
    @test a4.height ≈ 0.297
    @test a4.thickness ≈ 0.0005

    sq_scaled = paper_spec(:square; scale = 1.5, thickness = 0.001)
    @test sq_scaled.preset === SQUARE
    @test sq_scaled.width ≈ 0.300
    @test sq_scaled.height ≈ 0.300
    @test sq_scaled.thickness ≈ 0.001

    custom = paper_spec(0.15, 0.25; thickness = 0.0008)
    @test custom.preset === CUSTOM
    @test custom.width ≈ 0.15
    @test custom.height ≈ 0.25
    @test custom.thickness ≈ 0.0008

    # Invalid presets and dimensions
    @test_throws ArgumentError paper_spec(:letter)
    @test_throws ArgumentError paper_spec(:custom)
    @test_throws ArgumentError paper_spec(:square; scale = 0.0)
    @test_throws ArgumentError paper_spec(:square; scale = -1.0)
    @test_throws ArgumentError paper_spec(:square; scale = NaN)
    @test_throws ArgumentError paper_spec(:square; scale = Inf)
    @test_throws ArgumentError paper_spec(:a4; thickness = 0.0)
    @test_throws ArgumentError paper_spec(:a4; thickness = -0.001)
    @test_throws ArgumentError paper_spec(0.0, 0.2)
    @test_throws ArgumentError paper_spec(0.2, -0.1)
    @test_throws ArgumentError paper_spec(0.2, 0.2; thickness = 0.0)
    @test_throws ArgumentError paper_spec(NaN, 0.2)
    @test_throws ArgumentError paper_spec(0.2, Inf)
end

@testitem "create_rect_mesh geometry, topology, and area" tags=[:unit] begin
    using OrigamiSim

    function cross3(a, b)
        return (
            a[2] * b[3] - a[3] * b[2],
            a[3] * b[1] - a[1] * b[3],
            a[1] * b[2] - a[2] * b[1]
        )
    end

    # Concrete SoA layout check for Enzyme.jl readiness
    @test all(isconcretetype, fieldtypes(PaperSpec))
    @test all(isconcretetype, fieldtypes(SheetMesh))

    for (spec, nx, ny) in (
        (paper_spec(:square), 1, 1),
        (paper_spec(:a4), 4, 6),
        (paper_spec(0.30, 0.12), 8, 5)
    )
        mesh = create_rect_mesh(spec; nx = nx, ny = ny)

        n_verts = (nx + 1) * (ny + 1)
        n_tris = 2 * nx * ny
        n_hinges = 3 * nx * ny - nx - ny

        @test length(mesh.rest_uv) == n_verts
        @test length(mesh.positions) == n_verts
        @test length(mesh.velocities) == n_verts
        @test length(mesh.triangles) == n_tris
        @test length(mesh.hinge_edges) == n_hinges
        @test length(mesh.rest_angles) == n_hinges
        @test length(mesh.crease_kinds) == n_hinges
        @test length(mesh.pinned) == n_verts

        # Initial kinematics, crease state, and pin flags
        @test all(iszero, mesh.velocities)
        @test all(iszero, mesh.rest_angles)
        @test all(k -> k === FLAT, mesh.crease_kinds)
        @test !any(mesh.pinned)

        # Planar XY bounds and physical UV material bounds in meters
        @test all(p -> p[3] == 0.0, mesh.positions)
        @test minimum(p -> p[1], mesh.positions) ≈ 0.0
        @test maximum(p -> p[1], mesh.positions) ≈ spec.width
        @test minimum(p -> p[2], mesh.positions) ≈ 0.0
        @test maximum(p -> p[2], mesh.positions) ≈ spec.height
        @test minimum(uv -> uv[1], mesh.rest_uv) ≈ 0.0
        @test maximum(uv -> uv[1], mesh.rest_uv) ≈ spec.width
        @test minimum(uv -> uv[2], mesh.rest_uv) ≈ 0.0
        @test maximum(uv -> uv[2], mesh.rest_uv) ≈ spec.height
        @test mesh.rest_uv[1][1] == 0.0 && mesh.rest_uv[1][2] == 0.0
        @test all(
            i -> mesh.positions[i][1] ≈ mesh.rest_uv[i][1] &&
                 mesh.positions[i][2] ≈ mesh.rest_uv[i][2],
            eachindex(mesh.positions)
        )

        # Every triangle has positive +z normal
        for (i, j, k) in mesh.triangles
            n = cross3(
                mesh.positions[j] - mesh.positions[i],
                mesh.positions[k] - mesh.positions[i]
            )
            @test n[1] ≈ 0.0 atol = 1e-15
            @test n[2] ≈ 0.0 atol = 1e-15
            @test n[3] > 0.0
        end

        # Interior hinge uniqueness, canonical ordering, and consistent orientation
        seen_edges = Set{NTuple{2, Int}}()
        tri_set = Set(
            Tuple(sort!([i, j, k])) for (i, j, k) in mesh.triangles
        )
        for (v1, v2, opp1, opp2) in mesh.hinge_edges
            @test v1 < v2
            @test length(Set((v1, v2, opp1, opp2))) == 4
            @test !((v1, v2) in seen_edges)
            push!(seen_edges, (v1, v2))

            @test Tuple(sort!([v1, v2, opp1])) in tri_set
            @test Tuple(sort!([v2, v1, opp2])) in tri_set

            n1 = cross3(
                mesh.positions[v2] - mesh.positions[v1],
                mesh.positions[opp1] - mesh.positions[v1]
            )
            n2 = cross3(
                mesh.positions[v1] - mesh.positions[v2],
                mesh.positions[opp2] - mesh.positions[v2]
            )
            @test n1[3] > 0.0
            @test n2[3] > 0.0
        end

        # Total sheet area matches rectangular area
        @test sheet_area(mesh) ≈ spec.width * spec.height rtol = 1e-12
    end

    # Minimal 1x1 mesh explicit topology check
    unit_mesh = create_rect_mesh(paper_spec(1.0, 1.0); nx = 1, ny = 1)
    @test length(unit_mesh.positions) == 4
    @test length(unit_mesh.triangles) == 2
    @test length(unit_mesh.hinge_edges) == 1
    @test sheet_area(unit_mesh) ≈ 1.0

    # 3D area calculation after folding one corner by 90 degrees around the diagonal
    # A quarter turn about the diagonal lifts vertex 2 above the square center.
    p = unit_mesh.positions
    Vec3 = eltype(p)
    p[2] = Vec3(0.5, 0.5, sqrt(0.5))
    @test sheet_area(unit_mesh) ≈ 1.0 rtol = 1e-12

    # Invalid grid subdivisions
    spec = paper_spec(:square)
    @test_throws ArgumentError create_rect_mesh(spec; nx = 0, ny = 1)
    @test_throws ArgumentError create_rect_mesh(spec; nx = 1, ny = 0)
    @test_throws ArgumentError create_rect_mesh(spec; nx = -2, ny = 4)
    @test_throws ArgumentError create_rect_mesh(spec; nx = 4, ny = -1)

    # Resolution-aware target_edge_length
    a4 = paper_spec(:a4)
    fine = create_rect_mesh(a4; target_edge_length = 0.007)
    exp_nx = max(1, round(Int, a4.width / 0.007))
    exp_ny = max(1, round(Int, a4.height / 0.007))
    @test exp_nx == 30
    @test exp_ny == 42
    @test length(fine.positions) == (exp_nx + 1) * (exp_ny + 1)
    @test length(fine.triangles) == 2 * exp_nx * exp_ny
    @test sheet_area(fine) ≈ a4.width * a4.height rtol = 1e-12

    # Very coarse target_edge_length clamps to 1x1
    coarse = create_rect_mesh(a4; target_edge_length = 10.0)
    @test length(coarse.triangles) == 2
    @test length(coarse.positions) == 4

    # Invalid target_edge_length
    @test_throws ArgumentError create_rect_mesh(a4; target_edge_length = 0.0)
    @test_throws ArgumentError create_rect_mesh(a4; target_edge_length = -0.01)
    @test_throws ArgumentError create_rect_mesh(a4; target_edge_length = NaN)
    @test_throws ArgumentError create_rect_mesh(a4; target_edge_length = Inf)
end
