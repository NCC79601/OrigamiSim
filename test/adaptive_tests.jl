@testitem "Registration adapts both mesh directions without scoring" tags=[:unit] begin
    using OrigamiSim: PointUV, Score, scored_mesh, adapt_grip, ContactData, _min_altitude

    m = scored_mesh(Score[], :square)
    cases = (((0, 0), (0.2, 0.2)), ((0, 0.2), (0.2, 0)), ((0, 0.1), (0.2, 0.1)),
        ((0.1, 0), (0.1, 0.2)), ((0, 0), (0.2, 0.1)), ((0, 0), (0.16, 0.12)), (
            (0.01, 0.03), (0.16, 0.07)))
    counts = Int[]
    for (a, b) in cases
        p, q = PointUV(a), PointUV(b)
        r = @inferred adapt_grip(m, p, q)
        opposite = adapt_grip(m, q, p)
        @test r.rest_uv == opposite.rest_uv
        @test r.triangles == opposite.triangles
        @test length(m.rest_uv) < length(r.rest_uv) <= 180
        @test length(r.rest_uv) == length(unique(r.rest_uv))
        @test sheet_area(r) ≈ sheet_area(m)
        @test _min_altitude(r) >= 0.001
        @test all(iszero, r.rest_angles)
        @test all(==(FLAT), r.crease_kinds)
        edges = ContactData(r).edges
        @test length(r.rest_uv)-length(edges)+length(r.triangles)==1
        # Every triangle belongs to exactly one side, up to its boundary.
        d = [sum((uv-(p+q)/2) .* (p-q)) for uv in r.rest_uv]
        @test all(edge->d[edge[1]]*d[edge[2]] >= -1e-15, edges)
        push!(counts, count(e->max(abs(d[e[1]]), abs(d[e[2]]))<1e-12, r.hinge_edges))
    end
    @test counts[1]==counts[2]>6
    @test counts[3]==counts[4]>6
    @test_throws ArgumentError adapt_grip(m, PointUV(0, 0), PointUV(0, 0))
    @test_throws ArgumentError adapt_grip(m, PointUV(0, 0), PointUV(0.21, 0.3))
end

@testitem "Adaptive cuts preserve signed memory on a turned sheet" tags=[:unit] begin
    using OrigamiSim: PointUV, Offset3, Score, PRESSED, scored_mesh, adapt_grip, _cross2

    m = scored_mesh(Score[], :square)
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i] = Offset3(0.2-u, v, 0)
        m.velocities[i] = Offset3(2u, v-u, 1+v)
        m.pinned[i] = v==0
    end
    # A unique signed angle per parent identifies its children independently
    # of insertion order. Include unclassified brush marks on FLAT hinges.
    for e in eachindex(m.hinge_edges)
        m.crease_kinds[e]=(PRESSED, MOUNTAIN, FLAT, VALLEY)[mod1(e, 4)]
        m.rest_angles[e]=(m.crease_kinds[e]==VALLEY ? e : -e)/100
    end
    r = adapt_grip(m, PointUV(0, 0), PointUV(0.2, 0.1))
    r = adapt_grip(r, PointUV(0, 0.2), PointUV(0.2, 0))
    n = length(m.rest_uv)
    @test r.rest_uv[1:n] == m.rest_uv
    @test r.positions[1:n] == m.positions
    @test r.velocities[1:n] == m.velocities
    @test r.pinned[1:n] == m.pinned
    @test any(uv->maximum(abs, uv-PointUV(0.075, 0.1))<1e-12, r.rest_uv)
    for i in (n + 1):length(r.rest_uv)
        u, v = r.rest_uv[i]
        @test r.positions[i] ≈ Offset3(0.2-u, v, 0)
        @test r.velocities[i] ≈ Offset3(2u, v-u, 1+v)
        @test r.pinned[i] == (v==0)
    end
    lengths = zeros(length(m.hinge_edges))
    for (e, (i, j, _, _)) in pairs(r.hinge_edges)
        memory = r.rest_angles[e]
        if iszero(memory)
            @test r.crease_kinds[e] == FLAT
            continue
        end
        parent = only(findall(==(memory), m.rest_angles))
        @test r.crease_kinds[e] == m.crease_kinds[parent]
        a, b, _, _ = m.hinge_edges[parent]
        start, delta = m.rest_uv[a], m.rest_uv[b]-m.rest_uv[a]
        for p in (r.rest_uv[i], r.rest_uv[j])
            @test abs(_cross2(delta, p-start)) < 1e-13
            @test -1e-12 <= sum((p-start) .* delta) <= sum(abs2, delta)+1e-12
        end
        lengths[parent] += sqrt(sum(abs2, r.rest_uv[j]-r.rest_uv[i]))
    end
    @test lengths ≈
          [sqrt(sum(abs2, m.rest_uv[i]-m.rest_uv[j])) for (i, j, _, _) in m.hinge_edges]
    @test count(iszero, r.rest_angles)>0
end

@testitem "Measured bends refine locally with bounded density and no state aliasing" tags=[:unit] begin
    using OrigamiSim: PointUV, Offset3, Score, scored_mesh, adapt_bend, adapt_grip,
                      _min_altitude

    function bend!(m, angle)
        for (i, (u, v)) in pairs(m.rest_uv)
            d = max(0.0, v-0.1)
            m.positions[i] = Offset3(u, v+(cos(angle)-1)*d, sin(angle)*d)
        end
        return m
    end
    m=scored_mesh(Score[], :square)
    fill!(m.rest_angles, 0.9)
    flat=adapt_bend(m)
    @test flat.triangles==m.triangles
    @test flat.positions !== m.positions
    @test adapt_bend(bend!(m, deg2rad(15))).triangles==m.triangles
    for angle in (-pi/2, pi/2)
        bend!(m, angle)
        n=length(m.rest_uv)
        r = @inferred adapt_bend(m)
        @test n<length(r.rest_uv)<=n+16
        @test all(i->r.rest_uv[i][2]≈0.1, (n + 1):length(r.rest_uv))
        @test sheet_area(r) ≈ sheet_area(m)
        @test count(==(0.9), r.rest_angles)==length(m.rest_angles)+length(r.rest_uv)-n
        @test all(==(FLAT), r.crease_kinds)
        again=adapt_bend(r)
        @test length(again.rest_uv)>length(r.rest_uv)
        @test adapt_bend(again).triangles==again.triangles
        @test _min_altitude(again) >= 0.001
    end
    # A folded accordion has more eligible hinges than one bounded pass.
    accordion = create_rect_mesh(paper_spec(:square); nx = 12, ny = 10)
    cell = 0.2/12
    for (i, (u, v)) in pairs(accordion.rest_uv)
        z = isodd(round(Int, u/cell)) ? cell : 0.0
        accordion.positions[i] = Offset3(u/sqrt(2), v, z/sqrt(2))
    end
    refined = adapt_bend(accordion)
    @test length(refined.rest_uv)==length(accordion.rest_uv)+16
    @test sheet_area(refined) ≈ sheet_area(accordion)
    @test refined.triangles==adapt_bend(accordion).triangles

    dense = create_rect_mesh(paper_spec(:square); nx = 11, ny = 14)
    @test length(dense.rest_uv)==180
    @test adapt_bend(bend!(dense, pi/2)).triangles==dense.triangles
    @test length(adapt_grip(dense, PointUV(0, 0), PointUV(0.2, 0.2)).rest_uv)>180
    cap=create_rect_mesh(paper_spec(:square); nx = 19, ny = 31)
    @test_throws ArgumentError adapt_grip(cap, PointUV(0, 0), PointUV(0.2, 0.2))
end

@testitem "Near-coincident vertices and unsafe successive cuts" tags=[:unit] begin
    using OrigamiSim: PointUV, Offset3, Score, scored_mesh, adapt_grip, adapt_bend,
                      _min_altitude, ContactData

    m=scored_mesh(Score[], :a4)
    for (p, q) in ((PointUV(0, 0), PointUV(0.21, 0.297)), (
        PointUV(0, 0.297), PointUV(0.21, 0)))
        r=adapt_grip(m, p, q)
        @test _min_altitude(r) >= 0.001
        @test r.rest_uv[1:length(m.rest_uv)] == m.rest_uv
        @test sheet_area(r) ≈ sheet_area(m)
        d=[sum((u-(p+q)/2) .* (p-q))/sqrt(sum(abs2, p-q)) for u in r.rest_uv]
        @test all(ContactData(r).edges) do (i, j)
            d[i]*d[j]>=0 || min(abs(d[i]), abs(d[j]))<=0.002
        end
    end

    # A cursor sample during a second grab passes 2.3 mm from a vertex
    # on the old bend. The first two cut attempts leave a 0.96 mm altitude.
    blank = scored_mesh(Score[], :square)
    held = adapt_grip(blank, PointUV(0, 0), PointUV(0.2, 0.2))
    for (i, (u, v)) in pairs(held.rest_uv)
        d=min(0.0, (u+v-0.2)/2)
        held.positions[i]=Offset3(u-d, v-d, -sqrt(2)*d)
    end
    opened=adapt_bend(held)
    opened.positions .= [Offset3(u, v, 0) for (u, v) in opened.rest_uv]
    cursor = PointUV(0.09322682958729092, 0.09239417325415333)
    next = adapt_grip(opened, PointUV(0, 0.2), cursor)
    @test length(next.rest_uv)>length(opened.rest_uv)
    @test next.rest_uv[eachindex(opened.rest_uv)]==opened.rest_uv
    @test _min_altitude(next)>=0.001
    @test sheet_area(next) ≈ sheet_area(opened)

    # With an earlier oblique cut, even reusing nearby vertices can leave
    # a sub-millimetre triangle. The rejected cut cannot change the sheet.
    first = adapt_grip(blank, PointUV(0, 0), PointUV(0.2, 0.1))
    before=deepcopy(first)
    @test_throws ArgumentError adapt_grip(first, PointUV(0.2, 0), PointUV(0.04, 0.03))
    @test first.triangles==before.triangles
    @test first.rest_uv==before.rest_uv
end
