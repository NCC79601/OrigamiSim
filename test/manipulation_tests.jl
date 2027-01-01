@testitem "Elevating and sampling preserves geometry and material memory" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(op) = JSON.parse(JSON.json(op))
    a=V(0, 0.047)
    b=V(0.17, 0.185)
    h=O.History()
    flat=O.active(h)
    sample=O.append_op(h, O.MeshLine(a, b))
    m=O.active(sample).mesh
    @test length(m.positions)>length(flat.mesh.positions)
    target=V(0.1, 1/30)
    exact=O.advance(flat, O.MeshLine(zero(V), target))
    from_wire=O.MeshLine(zero(V), V(Float32.(target)))
    picked=O.append_op(h, from_wire)
    @test O.active(picked).mesh.rest_uv==exact.mesh.rest_uv
    @test O.active(picked).mesh.triangles==exact.mesh.triangles
    @test O.active(O.read_history(wire(O.document(picked)))).mesh.positions==exact.mesh.positions
    off_vertex=target+V(0.0005, 0)
    @test O._sample_endpoint(flat.mesh, off_vertex)==off_vertex
    @test flat.mesh.positions==m.positions[eachindex(flat.mesh.positions)]
    @test all(iszero, m.rest_angles) && isempty(O.active(sample).scores)
    @test_throws ArgumentError O.advance(flat, O.MeshLine(a, V(0.25, 0.1)))
    @test_throws ArgumentError O.advance(flat, O.MeshLine(V(0, 0), V(0, 0.2)))
    # A line grazing the centre should still cut the other edges. The
    # rounded endpoint on the far rim is not itself a mesh vertex.
    stroke=O.MeshLine(V(0, 0.06), V(0.2-1e-8, 0.14+1e-8))
    @test O._sample_chord(flat.mesh, stroke, O.PIN_LOCAL_ALTITUDE)===flat.mesh
    retry=O.append_op(h, stroke)
    cut=O.active(retry).mesh
    @test length(cut.positions)>length(flat.mesh.positions)
    @test V(0.2, stroke.b[2]) in cut.rest_uv
    @test cut.positions[eachindex(flat.mesh.positions)]==flat.mesh.positions
    @test all(iszero, cut.rest_angles) && isempty(O.active(retry).scores)
    @test O.active(O.read_history(wire(O.document(retry)))).mesh.triangles==cut.triangles
    lift=O.CarrySheet(0.05)
    n, _, _=O.respond(sample, nothing, wire((; type = "commit", op = O.record(lift))), UInt32(2))
    up=O.active(n)
    @test up.mesh.positions==m.positions .+ Ref(X(0, 0, 0.05))
    @test O.advance(up, O.CarrySheet(0.0)).mesh.positions==m.positions
    @test O.active(O.read_history(wire(O.document(n)))).mesh.positions==up.mesh.positions
    fixed=O.advance(up, O.Anchor(V(0.2, 0.2), false))
    @test_throws ArgumentError O.advance(fixed, lift)
    @test_throws ArgumentError O.advance(O.advance(up, O.Hold(a, [zero(X)])), lift)
end

@testitem "Supported pressure keeps anchors and retries on a private mesh" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    op=O.Press(true, true, true, true, true, false, true)
    legacy=O.Press(true, true, true, true, true)
    @test !haskey(O.record(legacy), :supported)
    raw=JSON.parse(JSON.json(O.record(op)))
    @test O.read_hand(raw, "press")==op
    for bad in ((; supported = 1), (; rework = false), (; balanced = true))
        @test_throws ArgumentError O.read_hand(JSON.parse(JSON.json(merge(O.record(op), bad))), "press")
    end
    h=O.History()
    @test_throws ArgumentError O.append_op(h, op)
    h=O.append_op(h, O.Anchor(V(0, 0), false))
    h=O.append_op(h, O.Hold(V(0.2, 0.2), [X(0, 0, 0.002)], true))
    source=O.active(h)
    before=copy(source.mesh.positions)
    trial=O._supported_retry(source, O.Motion(before))
    @test isempty(trial.grips) && trial.anchors==source.anchors
    @test trial.mesh.positions[source.mesh.pinned]==before[source.mesh.pinned]
    @test source.mesh.positions==before
    @test all(iszero, trial.mesh.rest_angles)
    accepted=O.append_op(h, op)
    @test isempty(O.active(accepted).grips)
    @test O.active(O.read_history(JSON.parse(JSON.json(O.document(accepted))))).mesh.positions==O.active(accepted).mesh.positions
end

@testitem "Soft touches, temporary loads and opposed pads replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(op) = JSON.parse(JSON.json(op))
    z=zero(X)
    function apply(h, op)
        cmd=wire((; type = "commit", op = O.record(op)))
        next, _, _=O.respond(h, nothing, cmd, UInt32(3))
        return next
    end
    raised=apply(O.History(), O.CarrySheet(0.03))
    free=O.active(raised)
    fixed=apply(raised, O.Anchor(V(0.2, 0.2), false))
    h=foldl(
        (p, q)->apply(p, O.Hold(q, [z])), [
            V(0, 0), V(0.03333333333333333, 0), V(0.2, 0)]; init = fixed)
    b=O.active(h)
    gap=0.001
    held=b.grips
    pair=O.Pinch(held[1:2], gap)
    @test_throws ArgumentError O.advance(free, pair)
    @test_throws ArgumentError O.advance(b, pair)
    @test_throws ArgumentError O.advance(b, O.SeatSheet(:soft, 0.0016))
    @test_throws ArgumentError O.advance(free, O.SeatSheet(:light, 0.002))
    moves=[[X(0.001, 0, 0.009), z, z], [X(0.004, 0, 0.016), z, z]]
    for strength in (:soft, :light, :fine, :feather)
        moved=apply(h, O.MoveHands(moves, strength))
        s=O.active(moved)
        @test s.mesh.positions[s.mesh.pinned]==b.mesh.positions[b.mesh.pinned]
        @test s.mesh.rest_angles==b.mesh.rest_angles
        @test s.mesh.positions[O.bench_node(s.mesh, first(held))][3]>0.035
        @test_throws ArgumentError O.advance(s, O.Pinch(held[[1, 3]], gap))
        result=apply(moved, pair)
        c=O.active(result)
        @test isempty(c.grips) && c.anchors==s.anchors
        @test c.mesh.positions[c.mesh.pinned]==s.mesh.positions[s.mesh.pinned]
        @test O.active(O.read_history(wire(O.document(result)))).mesh.positions==c.mesh.positions
        seated=apply(apply(moved, O.Unpin()), O.SeatSheet(strength, 0.0016))
        @test isempty(O.active(seated).grips)
        @test maximum(last, O.active(seated).mesh.positions)<0.01
        @test O.active(O.read_history(wire(O.document(seated)))).mesh.positions==O.active(seated).mesh.positions
    end
    @test O.active(h).grips==held
    @test !haskey(O.record(O.MoveHands(moves)), :touch)
end

@testitem "Malformed airborne tool commands are rejected" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    pair=[[0.01, 0.1], [0.01, 0.05]]
    valid=(; op = "pinch", gap = 0.001, pairs = [pair, [[0.04, 0.14], [0.05, 0.14]]])
    wire(op) = JSON.parse(JSON.json(op))
    @test wire(O.record(O.read_op(wire(valid))))==wire(valid)
    for raw in ((; op = "move", path = [[[0, 0, 0]]], touch = "unknown"),
        (; op = "carry", height = -0.1), (; op = "carry", height = true), (;
        op = "carry", height = 0.201),
        (; op = "seat", touch = "light", gap = 0.02), (;
        op = "seat", touch = "firm", gap = 0.001),
        (; op = "subdivide", a = [0, 0], b = [0, 0]), merge(valid, (;
        pairs = [pair, pair])),
        merge(valid, (; pairs = [[[0, 0]]])), merge(valid, (; pairs = [])), merge(valid, (;
        gap = 0)))
        @test_throws ArgumentError O.read_op(wire(raw))
    end
end
