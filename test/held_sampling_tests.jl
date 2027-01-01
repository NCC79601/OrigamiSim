@testitem "Sub-element pressure and refinement without releasing either hand" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(t) = JSON.parse(JSON.json(t))
    a=V(0, 0)
    d=V(0.2, 0)
    h=O.append_op(O.History(), O.Hold(a, [zero(X)]))
    h=O.append_op(h, O.Hold(d, [zero(X)]))
    b=O.active(h)
    before=deepcopy(b.mesh)
    at=V(7/60, 7/60)
    @test all(p->sum(abs2, p-at)>0.022^2, b.mesh.rest_uv)
    @test_throws ArgumentError O.advance(b, O.Dab([at], 0.008))
    @test_throws ArgumentError O.advance(b, O.RefineMesh(
        V[], true, [at], 0.022, true, true))
    for op in (O.Dab([at], 0.008, true, true),
        O.RefineMesh(V[], true, [at], 0.022, true, true, true))
        raw=wire(O.record(op))
        @test raw["isotropic"]
        @test O.same_operation(O.read_op(raw), op)
        @test_throws ArgumentError O.read_op(merge(raw, Dict("balanced"=>false)))
        @test_throws ArgumentError O.read_op(merge(raw, Dict("isotropic"=>1)))
        next, _, (reply, bytes)=O.respond(h, nothing,
            Dict("type"=>"commit", "op"=>raw), UInt32(4))
        c=O.active(next)
        @test O.decode_mesh(bytes).id==4
        n=length(c.mesh.rest_uv)
        @test n>length(b.mesh.rest_uv)
        @test all(frame->length(frame)==3n, get(JSON.parse(reply), "motion", []))
        @test c.grips==[a, d]
        @test !any(c.mesh.pinned)
        @test all(p->c.mesh.positions[O.bench_node(c.mesh, p)]==X(p..., 0), (a, d))
        @test any(p->O.under_brush(p, [at], op.radius), c.mesh.rest_uv)
        @test b.mesh.positions==before.positions && b.mesh.rest_uv==before.rest_uv
        @test b.mesh.triangles==before.triangles && b.mesh.rest_angles==before.rest_angles
        moved=O.append_op(next, O.Hold(d, [X(-0.001, 0, 0.005)]))
        z=O.active(moved)
        @test z.mesh.positions[O.bench_node(z.mesh, a)]==X(a..., 0)
        @test last(z.mesh.positions[O.bench_node(z.mesh, d)])>0.001
        replay=O.active(O.read_history(wire(O.document(moved))))
        @test replay.grips==[a, d]
        @test replay.mesh.positions==z.mesh.positions
        @test replay.mesh.rest_uv==z.mesh.rest_uv
        @test O.active(first(O.transition(next, Dict("type"=>"undo"))))===b
    end
end
