@testitem "Grip strength changes only the fingertip load on new paths" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    b=O.active(O.History(:square))
    raw=(; op = "move", path = [[(0.04, 0.03, 0.02)]], swept = true, glide = true)
    wire(x) = JSON.parse(JSON.json(x))
    legacy=O.read_op(wire(raw))
    @test !legacy.force_only && !hasproperty(O.record(legacy), :forceOnly)
    @test_throws ArgumentError O.read_op(wire(merge(raw, (; steady = true))))
    fresh=(; raw..., steady = true, adaptive = true, forceOnly = true)
    for bad in ((; forceOnly = 1), (; glide = false), (; path = [fill((0, 0, 0), 2)]))
        @test_throws ArgumentError O.read_op(wire(merge(fresh, bad)))
    end
    ref, _, dt=O.soft_work(b.mesh, b, :light)
    for (mode, k) in ((:firm, 160), (:soft, 40), (:light, 20), (:fine, 10), (:feather, 8))
        cmd=mode==:firm ? fresh : merge(fresh, (; touch = string(mode)))
        op=O.read_op(wire(cmd))
        @test wire(O.record(op))==wire(cmd)
        w, drive, stride=O._move_work(b.mesh, b, op)
        @test drive==k
        @test dt==stride && ref.gap==w.gap
        @test ref.p.hinge_stiffness==w.p.hinge_stiffness
        @test ref.p.mem_stiffness==w.p.mem_stiffness
        @test ref.p.mem_compliance==w.p.mem_compliance
    end
end

@testitem "A free oblique bend stays connected at and between old vertices" tags=[:unit] begin
    using LinearAlgebra, JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    const add=O.append_op
    # A driver supplies only world offsets. Use a separate material-space
    # ruler after the solve to detect truncated or unrelated hinges.
    function lift(h, f, g)
        h=add(h, O.Anchor(g, false, V[], true))
        h=add(h, O.Hold(f, [zero(X)], true))
        d=g-f
        path=[[X((d*((1-cospi(t))/2))..., norm(d)*sinpi(t)/2+0.002*t)] for t in 0.1:0.1:1.0]
        return add(h, O.MoveHands(path, :soft, true, true, true, true, true))
    end
    f=V(0, 0)
    g=V(0.2, 0.07)
    h=lift(O.History(:square), f, g)
    b=O.active(h)
    v=O.bench_node(b.mesh, f)
    @test all(iszero, b.mesh.rest_angles)
    @test isempty(b.scores)
    m=h.states[2].mesh
    @test O._reach_strip(m, v, [[X(0.01, 0, 0)]])===m
    for y in (0.064, 0.066, 0.068, 0.070, 0.084)
        target=V(0.2, y)
        sampled=O._reach_strip(m, v, [[X(target..., 0.002)]])
        n=length(m.positions)
        @test n<length(sampled.positions)<=n+32
        @test sampled.rest_uv[1:n]==m.rest_uv
        @test sampled.positions[1:n]==m.positions
        @test all(iszero, sampled.rest_angles)
        @test O._min_altitude(sampled)>=O.PIN_LOCAL_ALTITUDE-1e-12
        @test all(p->abs(dot(p-target/2, normalize(target)))<=0.0011, sampled.rest_uv[(n + 1):end])
    end
    @test norm(b.mesh.positions[v]-X(g..., 0.002))<0.006
    @test length(b.mesh.positions)==length(m.positions)+17
    @test all(iszero, m.rest_angles)
    pt(y) = V(0.11225-0.35y, y)
    squeeze(a, c) = O.Squeeze([pt(a), pt(c)], 0.022)
    partial=add(h, squeeze(0.07, 0.13))
    lengthset(state) = sum(
        norm(state.mesh.rest_uv[i]-state.mesh.rest_uv[j])
        for (e, (i, j, _, _)) in pairs(state.mesh.hinge_edges)
        if abs(state.mesh.rest_angles[e])>pi/2;
        init = 0.0)
    @test 0.04<lengthset(O.active(partial))<0.13
    done=add(add(partial, squeeze(0.13, 0.2)), squeeze(0.07, 0))
    closed=O.active(add(add(done, O.LetGo(nothing)), O.Unpin()))
    @test isempty(closed.grips) && isempty(closed.anchors)
    @test norm(closed.mesh.positions[v]-X(g..., 0.002))<0.003
    @test lengthset(closed)≈norm(pt(0)-pt(0.2)) atol=1e-5
    for (e, (i, j, _, _)) in pairs(closed.mesh.hinge_edges)
        abs(closed.mesh.rest_angles[e])>pi/2 || continue
        @test all(k->abs(dot(closed.mesh.rest_uv[k]-g/2, normalize(g)))<0.0001, (i, j))
    end
    seat=O.SeatSheet(:soft, 0.0016, true)
    pressed=add(h, seat)
    a=O.active(pressed)
    @test a.anchors==b.anchors && isempty(a.grips)
    @test a.residual<=O.SEAT_RESIDUAL
    @test maximum(last, a.mesh.positions)<0.006
    @test norm(a.mesh.positions[v]-X(g..., 0.002))<0.003
    opened=add(add(pressed, O.Unpin()), O.Unfold(true))
    old=O.active(opened)
    @test any(!iszero, old.mesh.rest_angles)
    next=lift(opened, V(0, 0.2), V(0.2, 0.13))
    @test !any(r->abs(r)>pi/2, O.active(next).mesh.rest_angles)
    @test any(!iszero, O.active(next).mesh.rest_angles)
    other=add(next, seat)
    after=O.active(other)
    @test after.residual<=O.SEAT_RESIDUAL
    @test lengthset(after)>0.19
    @test maximum(last, after.mesh.positions)<0.012
    replay=O.active(O.read_history(JSON.parse(JSON.json(O.document(other)))))
    @test replay.mesh.positions==after.mesh.positions
    @test replay.mesh.rest_angles==after.mesh.rest_angles
end
