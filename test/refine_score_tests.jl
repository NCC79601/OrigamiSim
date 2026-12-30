@testitem "Finite scores on aligned edges, endpoints and shared vertices" tags=[:unit] begin
    using OrigamiSim: PointUV, Score, refine_score, _min_altitude

    m = create_rect_mesh(paper_spec(:a4); nx = 4, ny = 4)
    y = 0.1485
    whole = Score(PointUV(0, y), PointUV(0.21, y), VALLEY)
    aligned = refine_score(m, whole)
    @test aligned.rest_uv == m.rest_uv
    @test aligned.triangles == m.triangles
    @test aligned.hinge_edges == m.hinge_edges
    @test count(==(VALLEY), aligned.crease_kinds) == 4
    @test all(==(0.32), aligned.rest_angles[aligned.crease_kinds .== VALLEY])
    @test_throws ArgumentError refine_score(aligned, whole)

    # Endpoints strictly inside an edge must split both incident triangles.
    # The remainder of the very same edge must remain unmarked.
    for (a, b, edges) in ((0.022, 0.175, 4), (0.013, 0.031, 1))
        s = Score(PointUV(a, y), PointUV(b, y), MOUNTAIN)
        r = refine_score(m, s)
        @test length(r.rest_uv) == length(m.rest_uv)+2
        @test length(r.triangles) == length(m.triangles)+4
        @test count(==(MOUNTAIN), r.crease_kinds) == edges
        @test sheet_area(r) ≈ sheet_area(m)
        covered = 0.0
        for (e, (i, j, _, _)) in pairs(r.hinge_edges)
            r.crease_kinds[e]==MOUNTAIN || continue
            p, q = r.rest_uv[i], r.rest_uv[j]
            @test p[2] == q[2] == y
            @test a<=p[1]<=b && a<=q[1]<=b
            @test r.rest_angles[e] == -0.32
            covered += abs(p[1]-q[1])
        end
        @test covered ≈ b-a
    end

    # Aligning the left and top edges on the unmarked bench produces two
    # small but valid 1.031 mm altitudes near the upper left corner.
    blank = create_rect_mesh(paper_spec(:a4); nx = 6, ny = 8)
    bisector = Score(PointUV(0, 0.297), PointUV(0.21, 0.087), VALLEY)
    @test 0.001 < _min_altitude(refine_score(blank, bisector)) < 0.0011

    # A line through grid vertices and across triangles must reuse each vertex.
    reverse_diag = Score(PointUV(0, 0.297), PointUV(0.21, 0), VALLEY)
    r = refine_score(m, reverse_diag)
    @test length(r.rest_uv) == length(m.rest_uv)+4
    @test length(unique(r.rest_uv)) == length(r.rest_uv)
    @test count(==(VALLEY), r.crease_kinds) == 8
    @test _min_altitude(r) > 0.01
    @test count(==(FLAT), m.crease_kinds) == length(m.hinge_edges)
end

@testitem "Conforming score after a real grab preserves the loaded material surface" tags=[:unit] begin
    using OrigamiSim: PointUV, Offset3, Bench, Anchor, Score, Pull, advance, refine_score,
                      _min_altitude, ContactData, ShellWork

    b = advance(nothing, Bench())
    b = advance(b, Score(PointUV(0, 0.14), PointUV(0.21, 0.14), VALLEY))
    b = advance(b, Anchor(PointUV(0.04, 0.03), true))
    b = advance(b, Pull(PointUV(0.105, 0.297), [Offset3(0.0, -0.066, 0.096)]))
    m = deepcopy(b.mesh)
    @test maximum(last, m.positions) > 0.05
    @test maximum(m.rest_angles) > 0.5
    # The quasi-static bench has no velocity. Seed this field to independently
    # verify interpolation of vector data on new nodes.
    m.velocities .= 2 .* m.positions
    n = length(m.rest_uv)
    s = Score(PointUV(0.03, 0.14), PointUV(0.12, 0.297), MOUNTAIN)
    r = refine_score(m, s)
    again = refine_score(m, s)
    @test n < length(r.rest_uv) <= 180
    @test _min_altitude(r) >= 0.001
    @test sheet_area(r) ≈ sheet_area(m)
    @test r.rest_uv[1:n] == m.rest_uv
    @test r.positions[1:n] == m.positions
    @test r.velocities[1:n] == m.velocities
    @test r.pinned[1:n] == m.pinned
    @test r.positions == again.positions
    @test r.triangles == again.triangles
    @test r.hinge_edges == again.hinge_edges
    @test r.rest_angles == again.rest_angles
    @test r.crease_kinds == again.crease_kinds

    # Independently locate every inserted point on one original material
    # edge. Its world position must come from that edge, even on the fold.
    edges = ContactData(m).edges
    for h in (n + 1):length(r.rest_uv)
        p = r.rest_uv[h]
        hits = 0
        for (i, j) in edges
            a, u = m.rest_uv[i], m.rest_uv[j]-m.rest_uv[i]
            t = sum((p-a) .* u)/sum(abs2, u)
            0<t<1 && maximum(abs, p-a-t*u)<1e-13 || continue
            hits+=1
            @test r.positions[h] ≈ (1-t)*m.positions[i]+t*m.positions[j]
            @test r.velocities[h] ≈ (1-t)*m.velocities[i]+t*m.velocities[j]
            @test r.pinned[h] == (m.pinned[i] && m.pinned[j])
        end
        @test hits == 1
    end

    # The new endpoint splits one plastically deformed valley. Each child
    # inherits the rest angle of its own parent, with no averaging.
    old = findall(==(VALLEY), m.crease_kinds)
    @test count(==(VALLEY), r.crease_kinds) == length(old)+1
    @test count(==(MOUNTAIN), r.crease_kinds) > 1
    for (e, (i, j, _, _)) in pairs(r.hinge_edges)
        if r.crease_kinds[e]==VALLEY
            x = (r.rest_uv[i][1]+r.rest_uv[j][1])/2
            parent = only(filter(old) do k
                a, c, _, _ = m.hinge_edges[k]
                lo, hi = minmax(m.rest_uv[a][1], m.rest_uv[c][1])
                lo<x<hi
            end)
            @test r.rest_angles[e] == m.rest_angles[parent]
        elseif r.crease_kinds[e]==MOUNTAIN
            @test r.rest_angles[e] == -0.32
        else
            @test iszero(r.rest_angles[e])
        end
    end
    @test ShellWork(r).p.pinned == r.pinned
    @test m.rest_angles == b.mesh.rest_angles
    @test m.positions == b.mesh.positions
    @test length(m.rest_uv)==n
end

@testitem "Local scoring rejects slivers, missed endpoints and excessive refinement" tags=[:unit] begin
    using OrigamiSim: Score, PointUV, refine_score

    m = create_rect_mesh(paper_spec(:a4); nx = 4, ny = 4)
    before = deepcopy(m)
    sliver = Score(PointUV(0.0002, 0), PointUV(0.0002, 0.297), VALLEY)
    interior_tip = Score(PointUV(0.1, 0.03), PointUV(0.1, 0.297), VALLEY)
    @test_throws ArgumentError refine_score(m, sliver)
    @test_throws ArgumentError refine_score(m, interior_tip)
    @test_throws ArgumentError refine_score(m, Score(PointUV(0, 0), PointUV(0, 0), MOUNTAIN))
    @test m.rest_uv == before.rest_uv
    @test m.triangles == before.triangles
    @test m.crease_kinds == before.crease_kinds
    full = create_rect_mesh(paper_spec(:a4); nx = 14, ny = 11)
    @test length(full.rest_uv)==180
    middle=Score(PointUV(0, 0.1485), PointUV(0.21, 0.1485), VALLEY)
    @test length(refine_score(full, middle).rest_uv)>180
    cap=create_rect_mesh(paper_spec(:a4); nx = 19, ny = 31)
    @test_throws ArgumentError refine_score(cap, middle)
end
