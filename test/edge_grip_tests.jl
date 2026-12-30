@testitem "Edge grip lifts an elastic sheet and aligns either pair of edges" tags=[:unit] begin
    using OrigamiSim: PointUV, ShellWork, edge_grip!, release_edge!, contact!, CONTACT_GAP,
                      CONTACT_K, EDGE_CEILING

    for (paper, ny) in ((:square, 6), (:a4, 8)), axis in 1:2, forward in (true, false)
        spec = paper_spec(paper)
        dims = PointUV(spec.width, spec.height)
        m = create_rect_mesh(spec; nx = 6, ny)
        a = Base.setindex(dims/2, forward ? 0.0 : dims[axis], axis)
        b = dims-a
        initial = copy(m.positions)
        source = findall(p -> p[axis]==a[axis], m.rest_uv)
        support = findall(p -> p[axis]==b[axis], m.rest_uv)
        work=ShellWork(m)
        edge_grip!(m, work, a, b, 1.0)
        @test m.pinned == work.p.pinned
        @test all(m.pinned[source]) && all(m.pinned[support])
        @test m.positions[support] == initial[support]
        @test all(iszero, m.rest_angles) && all(==(FLAT), m.crease_kinds)
        @test maximum(last, m.positions)<EDGE_CEILING+0.0001
        @test minimum(last, m.positions)>-0.0001
        # Compare the actual boundary with its target, including tangential slip.
        error = maximum(source) do i
            p = Base.setindex(initial[i], b[axis], axis)
            sqrt(sum(abs2, m.positions[i]-Base.setindex(p, CONTACT_GAP, 3)))
        end
        @test error<0.0005
        turn=maximum(m.hinge_edges) do edge
            dihedral_angle((m.positions[i] for i in edge)...)
        end
        @test deg2rad(165) < turn < pi
        strain=maximum(abs(sqrt(sum(abs2, m.positions[i]-m.positions[j]) /
                                sum(abs2, initial[i]-initial[j]))-1)
        for (i, j) in work.contact.edges)
        @test strain<0.005
        _, _, gap=contact!(
            zero(initial), nothing, m.positions, work.contact, CONTACT_GAP, CONTACT_K)
        @test gap>0.9CONTACT_GAP
        release_edge!(m, work, a, b)
        @test !any(m.pinned[source]) && all(m.pinned[support])
        @test m.pinned == work.p.pinned
        @test maximum(p->maximum(abs, p), m.positions-initial)<0.0002
        @test all(iszero, m.rest_angles)
    end
end

@testitem "Hand trajectory, deterministic previews and conflicting restraints" tags=[:unit] begin
    using OrigamiSim: PointUV, ShellWork, edge_grip!, EDGE_TRAVEL

    base=create_rect_mesh(paper_spec(:square); nx = 6, ny = 6)
    at=PointUV(0, 0.10)
    target=PointUV(0.20, 0.12)
    function preview(t)
        m=deepcopy(base)
        edge_grip!(m, ShellWork(m), at, target, t)
        return m.positions
    end
    midway=preview(0.4)
    @test maximum(last, midway)>0.05
    @test midway==preview(0.4)
    high=preview(EDGE_TRAVEL)
    @test maximum(last, high)>0.04
    @test maximum(last, preview(0.95))<0.025
    for t in (EDGE_TRAVEL-1e-5, EDGE_TRAVEL+1e-5)
        @test maximum(p->maximum(abs, p), preview(t)-high)<0.001
    end
    for tip in (PointUV(0, 0), PointUV(0.01, 0.1), PointUV(0.09, 0), PointUV(0, 0.09))
        @test_throws ArgumentError edge_grip!(base, ShellWork(base), at, tip, 1.0)
    end
    @test_throws ArgumentError preview(0.0)
    @test_throws ArgumentError preview(1.1)
    base.pinned[1]=true
    @test_throws ArgumentError preview(1.0)
end
