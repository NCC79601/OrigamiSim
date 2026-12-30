@testitem "Waterbomb precreases are continuous chains on a single sheet" tags=[:unit] begin
    using OrigamiSim: PointUV, Waterbomb, flex_sheet, pattern_lines, _cross2

    function seam(mesh, line)
        axis = line.b - line.a
        ids = findall(mesh.rest_uv) do p
            abs(_cross2(axis, p - line.a)) < 1e-14
        end
        sort!(ids; by = i -> sum(abs2, mesh.rest_uv[i] - line.a))
        @test mesh.rest_uv[first(ids)] == line.a
        @test mesh.rest_uv[last(ids)] == line.b
        edges = Set((a, b) for (a, b, _, _) in mesh.hinge_edges)
        @test all(minmax(i, j) in edges for (i, j) in zip(ids, Iterators.drop(ids, 1)))
        return ids
    end

    for right in (0.045, 0.087, 0.108, 0.145), horizontal in (nothing, 0.15, 0.192, 0.23)

        w = Waterbomb(right, horizontal, 1, 0.0)
        mesh = flex_sheet(w)
        uv = mesh.rest_uv
        @test length(mesh.triangles) <= 576
        @test length(uv) - 2length(mesh.triangles) + length(mesh.hinge_edges) == 1
        @test length(unique(uv)) == length(uv)
        @test sheet_area(mesh) ≈ 0.21*0.297 rtol=1e-12
        wire = [Float32.(p) for p in uv]
        @test length(unique(wire)) == length(uv)
        @test all(_cross2(wire[j]-wire[i], wire[k]-wire[i]) > 0
        for (i, j, k) in mesh.triangles)
        a, b, c = map(line->seam(mesh, line), pattern_lines(w))
        ab, ac, bc = only(intersect(a, b)), only(intersect(a, c)), only(intersect(b, c))
        if horizontal === nothing || (right == 0.087 && horizontal == 0.192)
            @test ab == ac == bc
            # Count crease rays, independent of extra triangulation edges.
            neighbors = Set{Int}()
            for ids in (a, b, c)
                center = only(findall(==(ab), ids))
                push!(neighbors, ids[center - 1], ids[center + 1])
            end
            @test length(neighbors) == 6
            if right == 0.087
                @test uv[ab] ≈ PointUV(0.105, 0.192)
            elseif right == 0.108
                @test uv[ab] ≈ PointUV(2.1/19, 3.753/19)
            end
        else
            @test length(Set((ab, ac, bc))) == 3
            if right == 0.108 && horizontal == 0.192
                @test uv[ac] ≈ PointUV(0.105/0.9, 0.192)
                @test uv[bc] ≈ PointUV(0.105, 0.192)
            end
        end
    end
end

@testitem "Waterbomb geometry is independent of insertion order and crease selection" tags=[:unit] begin
    using OrigamiSim: Waterbomb, flex_sheet, pattern_lines, active_crease, _pattern_coarse

    orders = ((1, 2, 3), (1, 3, 2), (2, 1, 3), (2, 3, 1), (3, 1, 2), (3, 2, 1))
    for horizontal in (nothing, 0.192, 0.230)
        w = Waterbomb(0.108, horizontal, 2, 0.75)
        lines = pattern_lines(w)
        reference = _pattern_coarse(lines, active_crease(w))
        for order in orders
            mesh = _pattern_coarse(map(i->lines[i], order), active_crease(w))
            @test mesh.rest_uv == reference.rest_uv
            @test mesh.triangles == reference.triangles
            @test mesh.hinge_edges == reference.hinge_edges
            @test mesh.positions == reference.positions
        end
        flat = flex_sheet(Waterbomb(0.108, horizontal, 2, 0.0))
        for choice in 1:3, angle in deg2rad.((-175.0, -35.0, 35.0, 175.0))

            layout = Waterbomb(0.108, horizontal, choice, angle)
            mesh = flex_sheet(layout)
            @test mesh.rest_uv == flat.rest_uv
            @test mesh.triangles == flat.triangles
            @test mesh.hinge_edges == flat.hinge_edges
            @test flex_sheet(layout).positions == mesh.positions
            @test sheet_area(mesh) ≈ 0.210*0.297 rtol=1e-12
            @test max_residual_norm(mesh.positions, build_physics_data(mesh)) < 1e-7
            line = active_crease(layout)
            on_line(p) = abs(OrigamiSim._cross2(line.b-line.a, p-line.a)) < 1e-14
            expected = [on_line(mesh.rest_uv[i]) && on_line(mesh.rest_uv[j]) ? angle : 0.0
                        for (i, j, _, _) in mesh.hinge_edges]
            @test mesh.rest_angles == expected
            @test count(!iszero, expected) > 1
            @test maximum(p->sign(angle)*p[3], mesh.positions)>0.0
            @test minimum(p->sign(angle)*p[3], mesh.positions)>=0.0
            @test all(p->iszero(p[3]), flat.positions)
        end
    end
end

@testitem "Linked precreases support elastic bending and near-coincident cuts stay safe" tags=[:unit] begin
    using OrigamiSim: Waterbomb, PointUV, SVector, flex_sheet, bar_height, start_bend,
                      bend_step!, release_step!

    at = PointUV(0.165, 0.230)
    for right in (0.087, 0.108), line in 1:3

        w = Waterbomb(right, nothing, line, deg2rad(35.0))
        state = start_bend(w, at)
        rest = copy(state.mesh.positions)
        for i in 1:14
            @test isfinite(bend_step!(state, min(i/4, 1.0) *
                                             SVector(0.000503, 0.01237, 0.05614)))
        end
        @test maximum(p -> sum(abs2, p), state.mesh.positions .- rest) > 0.02^2
        for _ in 1:60
            release_step!(state)
        end
        @test maximum(p -> sum(abs2, p), state.mesh.positions .- rest) < 0.003^2
    end

    linked = Waterbomb(0.108, nothing, 3, deg2rad(-175.0))
    h = bar_height(linked)
    base = flex_sheet(linked)
    for y in (h, prevfloat(h), nextfloat(h))
        detached = flex_sheet(Waterbomb(0.108, y, 3, linked.angle))
        @test length(detached.rest_uv) == length(base.rest_uv)
        @test sheet_area(detached) ≈ 0.210*0.297 rtol=1e-12
    end
    for delta in (-5e-5, 5e-5)
        @test_throws ArgumentError flex_sheet(Waterbomb(0.108, h+delta, 1, 0.0))
    end
    # Renderable static precreases may be too thin for the XPBD time step.
    @test_throws ArgumentError start_bend(Waterbomb(0.108, 0.192, 1, 0.0), at)
end
