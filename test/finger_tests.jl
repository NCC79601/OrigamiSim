@testitem "Hand waypoints, coordinated goals and local pressure replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(x) = JSON.parse(JSON.json(x))
    z=zero(X)
    a=V(0.04, 0.04)
    d=V(0.14, 0.12)
    h=O.append_op(O.History(), O.Anchor(V(0.2, 0.2), false))
    msg=(; type = "pull", at = Tuple(a), hold = true, interactive = true, finish = true,
        via = [[0.001, 0, 0.001], [0.001, 0.002, 0.002]], delta = [0, 0, 0.003])
    next, _, _=O.respond(h, nothing, wire(msg), UInt32(1))
    @test last(next.ops).path==X[X(t) for t in [msg.via; [msg.delta]]]
    @test O.active(O.read_history(wire(O.document(next)))).mesh.positions==O.active(next).mesh.positions
    for bad in ((; hold = false), (; finish = false), (; via = []),
        (; via = fill(msg.delta, 9)), (; via = [[1, 2]]))
        @test_throws ArgumentError O.respond(h, nothing, wire(merge(msg, bad)), UInt32(2))
    end
    next=foldl((history, p)->O.append_op(history, O.Hold(p, [z])),
        (d, V(0.2, 0), V(0.1, 0), V(0, 0.2)); init = next)
    held=O.active(next)
    @test length(held.grips)==5
    extra=foldl((s, p)->O.advance(s, O.Hold(p, [z])), (V(0.2, 0.1), V(0, 0.1), V(0.1, 0.1)); init = held)
    @test length(extra.grips)==8
    @test_throws ArgumentError O.begin_hand(extra, V(0.1, 0.2))
    @test_throws ArgumentError O.advance(held, O.MoveHands([[z, z]]))
    frames=[[z, X(-0.001, 0, 0.007), z, z, z], [z, X(-0.003, 0, 0.015), z, z, z]]
    moved=O.append_op(next, O.MoveHands(frames))
    b=O.active(moved)
    pick(t, p) = t.mesh.positions[O.bench_node(t.mesh, p)]
    @test pick(b, d)[3]>0.009
    @test b.mesh.rest_angles==held.mesh.rest_angles
    @test all(b.mesh.positions[b.mesh.pinned] .== held.mesh.positions[held.mesh.pinned])
    down=O.append_op(moved, O.Dab([d], 0.027))
    c=O.active(down)
    @test c.grips==b.grips && c.anchors==b.anchors
    @test pick(c, a)==pick(b, a)
    @test pick(c, d)[3]<pick(b, d)[3]-0.005
    @test c.mesh.pinned==held.mesh.pinned
    free=O.append_op(down, O.Unpin())
    @test isempty(O.active(free).anchors) && O.active(free).grips==b.grips
    flat=O.append_op(free, O.Press(true, true, true, true, true))
    @test isempty(O.active(flat).grips) && maximum(last, O.active(flat).mesh.positions)<0.01
    replay=O.read_history(wire(O.document(flat)))
    @test O.active(replay).mesh.positions==O.active(flat).mesh.positions
    @test O.active(down).mesh.positions==replay.states[down.cursor].mesh.positions
end

@testitem "Malformed finger and pressure inputs never change the original" tags=[:unit] begin
    const O=OrigamiSim
    z=[0, 0, 0]
    for path in ([], [[]], [[z], [z, z]], [fill(z, 9)], fill([z], 25), [[[0.41, 0, 0]]],
        [[[(isodd(i) ? -1 : 1)*0.4, 0, 0]] for i in 1:4])
        @test_throws ArgumentError O.read_op(Dict("op"=>"move", "path"=>path))
    end
    for (path, radius) in (([], 0.01), ([[0.1, 0.1]], 0.1), ([[0.1]], 0.04))
        @test_throws ArgumentError O.read_op(Dict("op"=>"dab", "path"=>path, "radius"=>radius))
    end
    @test_throws ArgumentError O.read_op(Dict("op"=>"press", "rework"=>true))
    arc=Dict{String, Any}("op"=>"move", "path"=>[[[0.003, 0, 0.002]]], "alignSamples"=>true)
    @test_throws ArgumentError O.read_op(arc)
    for key in ("narrow", "adaptive", "steady", "swept", "glide", "forceOnly")
        arc[key]=true
    end
    @test O.read_op(arc).align_samples
    @test O.record(O.read_op(arc)).alignSamples
    delete!(arc, "alignSamples")
    @test !O.read_op(arc).align_samples
    @test !haskey(O.record(O.read_op(arc)), :alignSamples)
    @test_throws ArgumentError O.read_op(Dict("op"=>"span", "points"=>[[0.01, 0.01]]))
    b=O.active(O.History())
    @test_throws ArgumentError O.advance(b, O.Dab([O.PointUV(-0.01, 0)], 0.02))
    @test_throws ArgumentError O.advance(b, O.MoveHands([[zero(O.Offset3)]]))
end

@testitem "Neutral support refinement and rigid turnover keep material identity" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    a=V(0.041, 0.1)
    b=V(0.1, 0.041)
    op=O.SupportSpan(a, b)
    h=O.History(:a4)
    @test_throws ArgumentError O.advance(O.active(h), op)
    h=foldl((history, p)->O.append_op(history, O.Anchor(p, false, V[], true)), (a, b); init = h)
    m=O.active(h).mesh
    n=O.append_op(h, op)
    mesh=O.active(n).mesh
    @test length(mesh.positions)>length(m.positions)
    @test mesh.positions[eachindex(m.positions)]==m.positions
    @test count(mesh.pinned)==2 && all(iszero, mesh.rest_angles)
    @test isempty(O.active(n).scores)
    @test O.active(O.read_history(JSON.parse(JSON.json(O.document(n))))).mesh.rest_uv==mesh.rest_uv
    @test_throws ArgumentError O.advance(O.active(n), O.Flip())
    c=O.advance(O.active(n), O.Pull(V(0, 0.297), [O.Offset3(0.02, -0.016, 0.038)]))
    c=O.advance(c, O.Unpin())
    motion=O.Motion(c.mesh.positions)
    r=O.advance(c, O.Flip(), motion)
    @test !r.spread && r.back!=c.back
    @test r.mesh.rest_uv==c.mesh.rest_uv && r.mesh.rest_angles==c.mesh.rest_angles
    @test minimum(last, r.mesh.positions)≈0 atol=1e-13
    @test motion.used>1
    edges=O.ContactData(c.mesh).edges
    lengths=[O.norm(c.mesh.positions[i]-c.mesh.positions[j]) for (i, j) in edges]
    for x in motion.frames[1:motion.used]
        @test minimum(last, x)>=-1e-12
        @test [O.norm(x[i]-x[j]) for (i, j) in edges]≈lengths atol=1e-12
    end
end
