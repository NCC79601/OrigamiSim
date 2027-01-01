@testitem "Reach sampling is neutral, oblique, bounded and reversible" tags=[:unit] begin
    using JSON, LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    wire(x) = JSON.parse(JSON.json(x))
    function arc(d)
        return [[(d*(1-cospi(t))+X(0, 0, norm(d)*sinpi(t)))/2] for t in 0.1:0.1:1.0]
    end
    anchor=V(0.2, 0.2)
    h=O.append_op(O.History(:square), O.Anchor(anchor, false))
    h=O.append_op(h, O.Hold(zero(V), [zero(X)], true))
    b=O.active(h)
    m=b.mesh
    v=O.bench_node(m, zero(V))
    n=length(m.positions)
    @test O._taut_band(m, v, arc(X(0.009, 0, 0)))===m
    for delta in (X(0.16, 0.08, 0), X(0.08, 0.16, 0), X(0.12, 0.06, 0))
        path=arc(delta)
        op=O.MoveHands(path, :feather, true, true)
        refined=O._taut_band(m, v, path)
        @test n<length(refined.positions)<=n+32
        @test refined.positions[1:n]==m.positions
        @test refined.rest_uv[1:n]==m.rest_uv
        @test all(i->refined.positions[i]≈X(refined.rest_uv[i]..., 0), eachindex(refined.positions))
        @test all(iszero, refined.rest_angles)
        @test O._min_altitude(refined)>=O.PIN_LOCAL_ALTITUDE-1e-12
        @test count(refined.pinned)==1
        @test O.read_op(wire(O.record(op))).adaptive
        @test !O.read_op(wire(O.record(O.MoveHands(path, :feather, true)))).adaptive
        @test_throws ArgumentError O.read_op(wire(merge(O.record(op), (; steady = false))))
        @test_throws ArgumentError O.read_op(wire(merge(O.record(op), (; adaptive = 1))))
        cmd=wire((; type = "commit", op = O.record(op)))
        motion=O.Motion(m.positions)
        step, state, _=O.transition(h, cmd, motion)
        @test !iszero(motion.used)
        @test all(f->length(f)==length(refined.positions), motion.frames)
        @test state.mesh.rest_uv==refined.rest_uv
        @test state.anchors==b.anchors && state.grips==b.grips
        @test state.mesh.positions[O.bench_node(state.mesh, anchor)]==X(anchor..., 0)
        @test all(iszero, state.mesh.rest_angles)
        @test state.gap>O.COMPACT_GAP
        @test O._edge_strain_ok(state.mesh, O.ShellWork(state.mesh, state))
        repeated=O.active(O.read_history(wire(O.document(step))))
        @test repeated.mesh.positions==state.mesh.positions
        @test repeated.mesh.triangles==state.mesh.triangles
        back=first(O.transition(step, Dict("type"=>"undo")))
        @test O.active(back).mesh.positions==m.positions
        @test length(m.positions)==n
    end
end
