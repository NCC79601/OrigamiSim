@testitem "Free grips only imprint after contact, including on a refined stack" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function folded()
        h=O.History()
        for y in (0.0, 0.2)
            h=O.append_op(h, O.PointGrip(V(0, y), V(0.2, 0.2-y), 1.0))
            h=O.append_op(h, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true, true, true))
            h=O.append_op(h, O.Unfold(true))
        end
        for op in (O.Flip(), O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true),
            O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true, true, true),
            O.Unfold(true), O.Flip(), O.Anchor(V(0.1, 0.032), true),
            O.Pull(V(0, 0.1), [X(0.065, -0.080, 0.018)], true), O.Pull(
            V(0.2, 0.1), [X(-0.065, -0.080, 0.018)], true),
            O.Lower([V(0.10, 0.167)], true, true))
            h=O.append_op(h, op)
        end
        return h
    end
    h=folded()
    initial=O.active(h)
    tips=O.lip_sites(initial)
    @test isempty(O.lip_sites(h.states[2]))
    @test length(tips)==2
    # Unpinning exposes extra coincident material edges to the picker.
    # Only the outer leaves have room to travel towards the fingers.
    loose=O.advance(initial, O.Unpin())
    @test isempty(loose.anchors)
    @test O.lip_sites(loose)==tips
    @test_throws ArgumentError O.advance(loose, O.LipGrip(V(0, 0), 1.0, false))
    for tip in tips
        up=O.advance(loose, O.LipGrip(tip.at, 1.0, false))
        @test O._lip_at(up.mesh, tip.at)[3]>0.08
    end
    @test isempty(initial.scores)
    wire(x) = JSON.parse(JSON.json(x))
    growth=O.RefineMesh(V[])
    @test isempty(O.read_op(wire(O.record(growth))).points)
    @test_throws ArgumentError O.advance(initial, O.LipGrip(first(tips).at, 1.0, true))
    @test_throws ArgumentError O.advance(initial, O.LipGrip(V(0.1, 0.15), 1.0, false))
    @test_throws ArgumentError O.read_op(wire((; op = "lift", at = [0, 0.2], progress = 0)))
    @test_throws ArgumentError O.read_op(wire((; op = "refine", points = false)))
    @test_throws ArgumentError O.read_op(wire((; op = "press", dense = true)))
    for (i, s) in pairs(tips)
        b=initial
        if i==2
            b=O.advance(O.advance(b, growth), growth)
            @test length(b.mesh.positions)>O.ADAPT_LIMIT
            @test b.mesh.positions[eachindex(initial.mesh.positions)]==initial.mesh.positions
            @test O._min_altitude(b.mesh)>=O.ADAPT_ALTITUDE-eps()
        end
        lift=O.LipGrip(s.at, 1.0, false)
        spread=O.LipGrip(s.at, 1.0, true)
        @test all(o->O.read_op(wire(O.record(o)))==o, (lift, spread))
        motion=O.Motion(b.mesh.positions)
        up=O.advance(b, lift, motion)
        @test 1<motion.used<=24
        @test all(x->length(x)==length(up.mesh.positions) && all(p->all(isfinite, p), x),
            motion.frames[1:motion.used])
        @test O._lip_at(up.mesh, s.at)[3]>0.083
        @test isempty(up.scores)
        @test_throws ArgumentError O.advance(up, growth)
        @test_throws ArgumentError O.advance(up, O.LipGrip(tips[3 - i].at, 1.0, true))
        @test_throws ArgumentError O.advance(up, lift)
        opened=O.advance(up, spread)
        @test opened.hand.spread==1 && opened.mesh.rest_angles==up.mesh.rest_angles
        @test opened.mesh.crease_kinds==up.mesh.crease_kinds
        dist(m) = sqrt(sum(abs2, O._lip_at(m, s.at+0.6*(s.side-s.at))-O._lip_at(m, s.at+0.6*(s.other-s.at))))
        @test dist(opened.mesh)>0.045
        unloaded=deepcopy(opened.mesh)
        dry=falses(length(unloaded.positions))
        O._set_pressure!(unloaded, dry, Int[], dry)
        @test unloaded.rest_angles==opened.mesh.rest_angles
        @test unloaded.crease_kinds==opened.mesh.crease_kinds
        before=copy(opened.mesh.positions)
        down=O.Lower([s.at], true, true)
        final=O.advance(opened, down)
        @test final.hand===nothing && isempty(final.scores)
        @test dist(final.mesh)>0.070
        @test O._lip_at(final.mesh, s.at)[2]<-0.03
        @test maximum(last, final.mesh.positions)<0.016
        @test length(O.imprints(final.mesh))>length(O.imprints(opened.mesh))
        @test O._edge_strain_ok(final.mesh, O.ShellWork(final.mesh, final))
        @test opened.mesh.positions==before
        if i==1
            partial=O.advance(b, O.LipGrip(s.at, 0.4, false))
            @test_throws ArgumentError O.advance(partial, spread)
            @test O.advance(partial, lift).hand.lift==1
            free=O.advance(partial, O.Settle())
            @test isnothing(free.hand) && free.mesh.rest_angles==partial.mesh.rest_angles
            next=O.push_state(O.push_state(O.push_state(h, lift, up), spread, opened), down, final)
            replay=O.read_history(wire(O.document(next)))
            @test O.active(replay).mesh.positions==final.mesh.positions
            @test O.active(replay).mesh.rest_angles==final.mesh.rest_angles
        end
    end
end

@testitem "A local mesh request preserves the other side of a straight fold" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    b=O.advance(O.active(O.History(:a4)), O.Score(V(0.07, 0), V(0.07, 0.297), VALLEY))
    n=length(b.mesh.positions)
    @test isempty(O.lip_sites(b))
    refined=O.advance(b, O.RefineMesh([V(0.031, 0.08)]))
    added=refined.mesh.rest_uv[(n + 1):end]
    @test !isempty(added) && all(p->p[1]<=0.07+1e-10, added)
    @test b.mesh.rest_uv==refined.mesh.rest_uv[1:n]
    @test_throws ArgumentError O.advance(b, O.RefineMesh([V(0.9, 0.9)]))
end
