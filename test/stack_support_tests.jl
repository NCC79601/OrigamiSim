@testitem "Hold flat supports the sheet without changing memory, and reopening keeps the stroke" tags=[:unit] begin
    using JSON
    using LinearAlgebra
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(x) = JSON.parse(JSON.json(x))
    h=O.History(:square)
    @test_throws ArgumentError O.append_op(h, O.Palm())
    @test_throws ArgumentError O.append_op(h, O.Reopen())
    @test_throws ArgumentError O._return_path(X(0, 0, 0.01))
    @test_throws ArgumentError O._return_path(zero(X))
    @test_throws ArgumentError O._return_path(X(1e-6, 0, 0.02), 0.005)
    @test only(last(O._return_path(X(0.08, 0, 0), 0.005)))==X(0.08, 0, 0)
    finger=V(0.0, 0.1)
    target=V(0.2, 0.1)
    h=O.append_op(h, O.Anchor(target, false, V[], true))
    h=O.append_op(h, O.Hold(finger, [zero(X)], true))
    @test_throws ArgumentError O.append_op(h, O.Palm())
    path=[[X(0.1*(1-cospi(t)), 0, 0.1*sinpi(t)+0.002*t)] for t in 0.1:0.1:1.0]
    move=O.MoveHands(path, :light, true, true, true, true, true, true, true)
    seat=O.SeatSheet(:light, 0.0016, true, true, true, true)
    for op in (move, seat, O.Palm(), O.Reopen())
        @test O.record(O.read_op(wire(O.record(op))))==O.record(op)
    end
    @test_throws ArgumentError O.read_op(merge(wire(O.record(move)), Dict("narrow"=>false)))
    @test_throws ArgumentError O.read_op(merge(wire(O.record(seat)), Dict("rework"=>false)))
    h=O.append_op(h, move)
    h=O.append_op(h, O.Unpin())
    h=O.append_op(h, seat)
    previous=O.active(h).mesh
    angles=copy(previous.rest_angles)
    @test any(a->abs(a)>pi/2, angles)
    palm=O.append_op(h, O.Palm())
    @test O.active(palm).residual<=O.SEAT_RESIDUAL
    @test O._in_seat(O.active(palm).mesh.positions, 0.001)
    @test O.active(palm).mesh.rest_angles==angles
    @test O.active(palm).mesh.crease_kinds==previous.crease_kinds
    @test_throws ArgumentError O.append_op(palm, O.Reopen())
    @test O.reopening_at(h.ops, h.states, h.cursor)==3
    motion=O.Motion(previous.positions)
    opened, state, _=O.transition(h, wire((; type = "commit", op = O.record(O.Reopen()))), motion)
    @test motion.used>0
    @test isempty(state.anchors) && isempty(state.grips)
    @test state.residual<=O.SEAT_RESIDUAL
    @test norm(state.mesh.positions[O.bench_node(state.mesh, finger)]-X(0, 0.1, 0))<0.025
    @test all(e->abs(angles[e])<=pi/2 || 0<sign(angles[e])*state.mesh.rest_angles[e]<0.4, eachindex(angles))
    @test previous.rest_angles==angles
    @test_throws ArgumentError O.append_op(opened, O.Reopen())
    saved=wire(O.document(opened))
    @test O.active(O.read_history(saved)).mesh.positions==state.mesh.positions
    saved["cursor"]-=1
    @test O.active(O.read_history(saved)).mesh.rest_angles==angles
end
