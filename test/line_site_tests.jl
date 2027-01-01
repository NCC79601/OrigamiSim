@testitem "Sample a shared material junction without dropping fingers" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(x) = JSON.parse(JSON.json(x))
    h=O.History()
    h=O.append_op(h, O.Anchor(V(0.2, 0.2), false))
    h=O.append_op(h, O.Hold(V(0, 0), [zero(X)], true))
    h=O.append_op(h, O.Hold(V(0.2, 0), [X(0, 0, 0.012)], true))
    before=O.active(h)
    m=before.mesh
    i, j, k=first(m.triangles)
    a=(m.rest_uv[i]+m.rest_uv[j]+m.rest_uv[k])/3
    b=(a+m.rest_uv[i])/2
    legacy=O.MeshLine(a, b)
    @test !haskey(O.record(legacy), :sites)
    @test_throws ArgumentError O.advance(before, legacy)
    line=O.MeshLine(a, b, true)
    raw=O.record(line)
    @test O.read_op(wire(raw))==line
    @test_throws ArgumentError O.read_op(wire(merge(raw, (; sites = 1))))
    firstcut=O.append_op(h, line)
    junction=O.active(firstcut)
    @test length(junction.mesh.positions)==length(m.positions)+2
    for p in (a, b)
        v=O.bench_node(junction.mesh, p)
        @test junction.mesh.rest_uv[v]==p
        @test junction.mesh.positions[v]≈O._pin_sample(m.rest_uv, m.positions, (i, j, k), p)
    end
    second=O.MeshLine(V(Float32.(a)), V(0.2, 0.115), true)
    cut=O.append_op(firstcut, second)
    after=O.active(cut)
    @test count(p->sum(abs2, p-a)<O.PIN_EPSILON^2, after.mesh.rest_uv)==1
    @test after.grips==before.grips
    @test after.anchors==before.anchors
    @test after.mesh.pinned[eachindex(m.pinned)]==m.pinned
    @test after.mesh.positions[eachindex(m.positions)]==m.positions
    @test after.mesh.velocities[eachindex(m.velocities)]==m.velocities
    @test all(iszero, after.mesh.rest_angles)
    @test isempty(after.scores)
    @test O.active(h).mesh===m
    @test_throws ArgumentError O.advance(after, O.MeshLine(V(0.3, 0), b, true))
    @test_throws ArgumentError O.advance(after, line)
    moved=O.append_op(cut, O.MoveHands([[zero(X), X(0, 0.001, 0.002)]], :feather))
    replay=O.active(O.read_history(wire(O.document(moved))))
    @test replay.mesh.positions==O.active(moved).mesh.positions
    @test replay.grips==before.grips
    @test replay.mesh.triangles==after.mesh.triangles
end

@testitem "Independent anchors on a finger-held sheet" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    h=O.append_op(O.History(), O.Anchor(V(0.2, 0), false))
    h=O.append_op(h, O.Hold(V(0.2, 0.2), [X(0.0, 0.0, 0.018)], true))
    b=O.active(h)
    @test_throws ArgumentError O.advance(b, O.Anchor(V(0.2, 0.2), false))
    @test_throws ArgumentError O.advance(b, O.Anchor(V(0.1, 0.1), true))
    added=O.append_op(h, O.Anchor(V(0.025, 0.117), false, V[], true))
    a=O.active(added)
    @test length(a.anchors)==2
    @test a.grips==b.grips
    @test a.mesh.positions[eachindex(b.mesh.positions)]==b.mesh.positions
    @test a.mesh.rest_uv[O.bench_node(a.mesh, last(a.anchors).at)]==last(a.anchors).at
    @test a.mesh.pinned[O.bench_node(a.mesh, last(a.anchors).at)]
    removed=O.append_op(added, O.Anchor(V(0.2, 0), false))
    c=O.active(removed)
    @test only(c.anchors)==last(a.anchors)
    @test c.grips==b.grips
    @test c.mesh.positions==a.mesh.positions
    @test !c.mesh.pinned[O.bench_node(c.mesh, V(0.2, 0))]
    @test a.mesh.pinned[O.bench_node(a.mesh, V(0.2, 0))]
    loaded=O.active(O.read_history(JSON.parse(JSON.json(O.document(removed)))))
    @test loaded.mesh.positions==c.mesh.positions
    @test loaded.grips==c.grips
    @test loaded.mesh.pinned==c.mesh.pinned
end
