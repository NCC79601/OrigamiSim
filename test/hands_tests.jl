@testitem "Independent hands preserve the other grip and replay their material paths" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    material(b, p) = b.mesh.positions[O.bench_node(b.mesh, p)]
    wire(t) = JSON.parse(JSON.json(t))
    a=V(0.054, 0.085)
    d=V(0.149, 0.117)
    for paper in (:square, :a4)
        h=O.History(paper)
        origin=O.active(h)
        s=O.append_op(h, O.Hold(a, [zero(X)]))
        first=O.active(s)
        @test first.grips==[a]
        @test material(first, a)≈X(a..., 0)
        @test !any(first.mesh.pinned)
        @test isempty(first.anchors)
        @test isempty(origin.grips)
        @test_throws ArgumentError O.advance(first, O.Flip())
        @test_throws ArgumentError O.advance(first, O.LetGo(d))
        @test_throws ArgumentError O.advance(first, O.LipGrip(a, 1.0, false))
        s=O.append_op(s, O.Hold(d, [X(-0.004, 0, 0.011), X(-0.008, 0, 0.022)]))
        pair=O.active(s)
        @test pair.grips==[a, d]
        @test material(pair, d)[3]>0.012
        @test material(pair, a)==material(first, a)
        @test_throws ArgumentError O.advance(pair, O.Hold(V(0, 0), [zero(X)]))
        @test_throws ArgumentError O.advance(pair, O.Anchor(a, false))
        other=material(pair, d)
        s=O.append_op(s, O.Hold(a, [X(0.004, 0.004, 0.014)]))
        moved=O.active(s)
        @test material(moved, d)==other
        @test material(moved, a)[3]>0.008
        @test isempty(O.imprints(moved.mesh))
        @test O._edge_strain_ok(moved.mesh, O.ShellWork(moved.mesh, moved))
        @test O.bench_info(moved).grips==Tuple.([a, d])
        @test O.active(O.read_history(wire(O.document(s)))).mesh.positions==moved.mesh.positions
        one=O.append_op(s, O.LetGo(a))
        @test O.active(one).grips==[d]
        @test O.active(one).mesh.positions==moved.mesh.positions
        off=O.append_op(one, O.LetGo(nothing))
        @test isempty(O.active(off).grips)
        @test isempty(O.imprints(O.active(off).mesh))
        @test O.active(O.read_history(wire(O.document(off)))).mesh.positions==O.active(off).mesh.positions
        @test isempty(O.advance(pair, O.Settle()).grips)
        final=O.advance(moved, O.Press(true, true, true, true))
        @test isempty(final.grips) && !any(final.mesh.pinned)
        @test maximum(last, final.mesh.positions)<0.01
        @test moved.grips==[a, d] && material(moved, d)==other
    end
end

@testitem "Streaming a hand commits once and rejects mixed or fixed grips" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    h=O.History()
    p=V(0.1, 0.1)
    anchored=O.advance(O.active(h), O.Anchor(p, false))
    @test_throws ArgumentError O.begin_hand(anchored, p)
    msg(x) = JSON.parse(JSON.json(x))
    start=(;
        type = "pull", hold = true, at = Tuple(p), delta = (0, 0, 0.006), finish = false)
    stop=(; type = "pull", delta = (0, 0, 0.012), finish = true)
    old, draft, _=O.respond(h, nothing, msg(start), UInt32(1))
    @test old===h && draft isa O.HandDraft
    @test isempty(O.active(h).grips)
    next, d, _=O.respond(h, draft, msg(stop), UInt32(2))
    @test isnothing(d) && next.cursor==1
    @test only(next.ops) isa O.Hold
    @test length(only(next.ops).path)==2
    @test O.active(next).grips==[p]
    @test O.active(next).mesh.positions==O.active(O.read_history(msg(O.document(next)))).mesh.positions
    undo, _, _=O.respond(next, nothing, msg((; type = "undo")), UInt32(3))
    @test isempty(O.active(undo).grips)
    redo, _, _=O.respond(undo, nothing, msg((; type = "redo")), UInt32(4))
    @test O.active(redo).grips==[p]
    @test_throws ArgumentError O.respond(
        h, nothing, msg(merge(start, (;
            others = [[0, 0]]))), UInt32(5))
    @test_throws ArgumentError O.read_op(msg((; op = "hold", at = Tuple(p), path = [])))
    @test_throws ArgumentError O.read_op(msg((;
        op = "hold", at = Tuple(p), path = [[0.41, 0, 0]])))
    @test_throws ArgumentError O.read_op(msg((; op = "letgo", at = [1])))
    @test_throws ArgumentError O.advance(O.active(h), O.LetGo(nothing))
    @test_throws ArgumentError O.advance(O.active(h), O.Hold(V(-1, 0), [zero(X)]))
end

@testitem "A hand-folded sheet opens under two independent contacts without guides" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function folded_stock()
        h=O.History()
        for y in (0.0, 0.2)
            h=O.append_op(h, O.PointGrip(V(0, y), V(0.2, 0.2-y), 1.0))
            h=O.append_op(h, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true, true, true))
            h=O.append_op(h, O.Unfold(true))
        end
        h=O.append_op(h, O.Flip())
        h=O.append_op(h, O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 1.0, true))
        h=O.append_op(h, O.Sweep([V(0.1, 0.002), V(0.1, 0.198)], true, true, true))
        h=O.append_op(h, O.Unfold(true))
        for op in (O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true),
            O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true, true, true), O.Unfold(true), O.Flip(),
            O.Anchor(V(0.067, 0.027), true), O.Anchor(V(0.133, 0.027), true),
            O.Pull(
            V(0, 0.1), [X(0.065, -0.08, 0.018)], true, V[], true),
            O.Pull(V(0.2, 0.1), [X(-0.065, -0.08, 0.018)], true, V[], true))
            h=O.append_op(h, op)
        end
        return O.append_op(h, O.Lower([V(0.067, 0.167), V(0.133, 0.167)], true, true, true))
    end
    start=folded_stock()
    base=O.active(start)
    @test isempty(base.scores)
    @test length(base.anchors)==2
    a, b=V(0.16, 0.2), V(0.2, 0.16)
    first=O.append_op(start, O.Hold(a, [X(-0.086, -0.01, 0.055)]))
    second=O.append_op(first, O.Hold(b, [X(0.018, -0.012, 0.025)]))
    opened=O.active(second)
    at(s, p) = s.mesh.positions[O.bench_node(s.mesh, p)]
    @test at(opened, a)==at(O.active(first), a)
    @test maximum(last, opened.mesh.positions)>0.07
    @test opened.anchors==base.anchors
    @test length(O.imprints(opened.mesh))==length(O.imprints(base.mesh))
    @test !isempty(O._opening_edges(opened.mesh, opened.grips))
    op=O.Press(true, true, true, true)
    motion=O.Motion(opened.mesh.positions)
    flat=O.advance(opened, op, motion)
    @test length(O.imprints(flat.mesh))>length(O.imprints(opened.mesh))
    @test flat.anchors==base.anchors && isempty(flat.grips)
    @test isempty(flat.scores)
    @test maximum(last, flat.mesh.positions)<0.018
    @test at(flat, b)[1]-at(flat, a)[1]>0.050
    @test at(flat, V(0.2, 0.2))[2]<-0.030
    @test O._edge_strain_ok(flat.mesh, O.ShellWork(flat.mesh, flat))
    @test 1<motion.used<=24
    h=O.push_state(second, op, flat)
    replay=O.active(O.read_history(JSON.parse(JSON.json(O.document(h)))))
    @test replay.mesh.positions==flat.mesh.positions
    @test replay.mesh.rest_angles==flat.mesh.rest_angles
end
