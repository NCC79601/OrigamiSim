@testitem "An adjacent pair can seat at a curled rim without bridging a third layer" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3

    # Fold a blank sheet with two point pins and a clamped panel. Opening
    # the central fold slightly leaves the other tip near both pick rims.
    function folded()
        h=O.History()
        for y in (0.0, 0.2)
            h=O.append_op(h, O.PointGrip(V(0, y), V(0.2, 0.2-y), 1.0))
            h=O.append_op(h, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true, true, true))
            h=O.append_op(h, O.Unfold(true))
        end
        for op in (O.Flip(), O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 1.0, true),
            O.Sweep([V(0.1, 0.002), V(0.1, 0.198)], true, true, true), O.Unfold(true),
            O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true),
            O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true, true, true), O.Unfold(true), O.Flip(),
            O.Anchor(V(0.067, 0.027), true), O.Anchor(V(0.145, 0.034), false, V[], true),
            O.Anchor(V(0.186, 0.009), false, V[], true),
            O.Pull(V(0, 0.1), [X(0.065, -0.08, 0.018)], true, V[], true),
            O.Pull(V(0.2, 0.1), [X(-0.065, -0.08, 0.018)], true, V[], true),
            O.Lower([V(0.067, 0.167), V(0.133, 0.167)], true, true, true),
            O.SetAngle(V(0.1, 0.1), V(0.1, 0.2), deg2rad(5.0), true))
            h=O.append_op(h, op)
        end
        return O.active(h)
    end
    base=folded()
    m=base.mesh
    fixed=m.pinned
    start=copy(m.positions)
    @test length(base.anchors)==3 && count(a->a.panel, base.anchors)==1
    right=[V(0.1533, 0.1767), V(0.1767, 0.1533)]
    left=[V(1/30, 2/30), V(2/30, 1/30)]
    for pair in (right, left)
        @test_throws "Another layer lies between" O.apply_bonds(base, pair)
        joined=O.advance(base, O.MergeFaces(pair, true))
        @test length(joined.bonds)==1
        @test joined.anchors==base.anchors
        @test joined.mesh.positions[fixed]==start[fixed]
        @test joined.mesh.rest_angles==m.rest_angles
        @test O._bonds_closed(joined.mesh, O.bond_work(joined.mesh, joined.bonds))
        @test O._edge_strain_ok(joined.mesh, O.ShellWork(joined.mesh, joined))
        if pair==right
            # Pick the outside of a merged pair. A second merge must use
            # its adjacent interface rather than joining through it.
            outside=V(0.1667, 0.0667)
            group=O.advance(joined, O.MergeFaces([first(pair), outside], true))
            @test length(group.bonds)==2
            @test first(group.bonds)==only(joined.bonds)
            @test O._bond_matches(last(group.bonds), last(pair), outside)
            @test group.mesh.positions[fixed]==start[fixed]
        end
    end
    # A genuinely intervening layer still blocks both external panels.
    @test_throws "Another layer lies between" O.apply_bonds(
        base, [
            V(0.133, 0.033), first(right)]; stack = true)
    @test m.positions==start && isempty(base.bonds)
end

@testitem "An actual obstruction within the rim survives every projection" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    left=V[(0, 0), (0.06, 0), (0, 0.06)]
    right=[p+V(0.07, 0) for p in left]
    third=V[(0.16, 0), (0.17, 0), (0.16, 0.01)]
    uv=[left; right; third]
    x=[X(u, v, 0) for (u, v) in left]
    append!(x, [X(u*cosd(8), v, 0.012+u*sind(8)) for (u, v) in left])
    # A third sheet reaches just 0.1 mm across the shared edge, inside
    # the retry band. Both pick normals still see the obstruction.
    append!(x, X[(0.01, -0.0099, 0.006), (0.02, -0.0099, 0.006), (0.01, 0.0001, 0.006)])
    m=SheetMesh(uv, x, zero(x), [(1, 2, 3), (4, 5, 6), (7, 8, 9)],
        NTuple{4, Int}[], Float64[], CreaseKind[], falses(length(uv)))
    register(retry) = O._approach_pair(m, left, right, V(0.02, 0.02), V(0.09, 0.02); retry)
    @test register(false) isa ArgumentError
    @test register(true) isa ArgumentError
    x[7:9].+=Ref(X(0, 0, 0.016))
    @test register(true).samples==register(false).samples
end
