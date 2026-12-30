@testitem "Continue a released hand, clear old clamps and retain the redo suffix" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    command(op) = O.parse_command(JSON.json((; type = "commit", op)))
    edit(h, op) = first(O.transition(h, command(op)))
    h=O.History()
    edge=(; op = "edge", at = [0, 0.1], target = [0.2, 0.1], progress = 1)
    clamp=(; op = "anchor", at = [0.172, 0.025], panel = true)
    resume=(; op = "resume")
    free=(; op = "unpin")
    @test_throws ArgumentError edit(h, resume)
    @test_throws ArgumentError edit(h, clamp)
    aligned=edit(h, edge)
    partial=edit(aligned, (;
        op = "sweep", path = [[0.1, 0.002], [0.1, 0.096]], release = true))
    @test_throws ArgumentError edit(partial, clamp)
    # Files created before the commit guard still open, even with redo.
    doc=O.document(partial)
    old=merge(doc, (; ops = [doc.ops; clamp], cursor = 3))
    blocked=O.read_history(O.parse_command(JSON.json(old)))
    @test all(O.active(blocked).mesh.pinned)
    @test !isnothing(O.bench_info(O.active(blocked)).anchors[1].region)
    @test_throws ArgumentError edit(blocked, resume)
    cleared=edit(blocked, free)
    @test O.active(cleared).mesh.positions==O.active(blocked).mesh.positions
    @test !any(O.active(cleared).mesh.pinned)
    @test JSON.parse(O.snapshot(cleared, O.active(cleared), false, UInt32(9))[1])["canResume"]
    held=edit(cleared, resume)
    @test O.active(held).held===O.active(aligned).held
    @test O.active(held).mesh.rest_angles==O.active(partial).mesh.rest_angles
    @test O.active(edit(edit(held, (; op = "settle")), resume))===O.active(held)
    done=edit(held,
        (; op = "sweep", path = [[0.1, 0.1], [0.1, 0.2]],
            directional = true, refine = true, release = true))
    @test length(O.imprints(O.active(done).mesh))==6
    copy=O.read_history(O.parse_command(JSON.json(O.document(done))))
    @test O.active(copy).mesh.positions==O.active(done).mesh.positions
    open=edit(done, (; op = "unfold"))
    left=edit(open, merge(clamp, (; at = [0.05, 0.04])))
    @test_throws ArgumentError edit(left, clamp)
    @test_throws ArgumentError edit(open, resume)
    @test isempty(O.active(edit(left, free)).anchors)
    # One edit for the set, including more than the old eight-point limit.
    pins=foldl(0:10; init = h) do state, i
        edit(state, (; op = "anchor", panel = false, at = [(i%6)/30, (i÷6)/30]))
    end
    @test length(O.active(pins).anchors)==11
    cleared=edit(pins, free)
    @test isempty(O.active(cleared).anchors)
    @test O.transition(cleared, Dict("type"=>"undo"))[2]===O.active(pins)
    for bad in ((; op = "press", refine = 1),
        (; op = "sweep", path = [[0, 0]], directional = "yes"),
        (; op = "pull", refine = 1, at = [0, 0], path = [[0, 0, 0]]))
        @test_throws ArgumentError edit(h, bad)
    end
end

@testitem "A swept ridge excludes branching hinges on either face" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    a, b, c=V(0.1, 0.1), V(0.1, 0.133), V(0.117, 0.133)
    @test O.follows_stroke(a, c, [a])
    @test O.follows_stroke(a, b, [a, b, a])
    for path in ([V(0.1, 0), V(0.1, 0.2)], [
        V(0.1, 0.2), V(0.101, 0.099), a, V(0.099, 0.101), V(0.1, 0)])
        @test O.follows_stroke(a, b, path)
        @test !O.follows_stroke(a, c, path)
        @test !O.follows_stroke(c, b, path)
    end
    for back in (true, false)
        blank=O.active(O.History())
        held=O.advance(blank, O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0))
        first=O.advance(held, O.Sweep([V(0, 0.1), V(0.2, 0.1)], true, true, true))
        open=O.advance(first, O.Unfold())
        turned=back ? O.advance(open, O.Flip()) : open
        across=O.advance(turned, O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 1.0))
        path=[V(0.1, 0.2), V(0.101, 0.11), V(0.1, 0.09), V(0.1, 0)]
        second=O.advance(across, O.Sweep(path, true, true, true))
        marks=O.imprints(second.mesh)
        @test length(marks)==18
        @test all(s->s.a[1]==s.b[1]==0.1||s.a[2]==s.b[2]==0.1, marks)
        @test length(O.bench_info(O.advance(second, O.Unfold())).panels)==4
    end
end

@testitem "A partly closed hand does not write the crossing's side branch" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    blank=O.active(O.History())
    first=O.advance(blank, O.EdgeGrip(V(0.1, 0), V(0.1, 0.2), 1.0))
    bent=O.advance(first, O.Sweep([V(0.001, 0.1), V(0.199, 0.1)], true))
    unfolded=O.advance(bent, O.Unfold())
    held=O.advance(unfolded, O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 0.78))
    path=[V(0.1, 0), V(0.1, 0.2)]
    old=O.advance(held, O.Sweep(path, true))
    fixed=O.advance(held, O.Sweep(path, true, true, true))
    marks=O.imprints(fixed.mesh)
    @test length(old.mesh.positions)==length(fixed.mesh.positions)==55
    @test length(O.imprints(old.mesh))==19
    @test length(marks)==18
    @test all(s->s.a[1]==s.b[1]==0.1 || s.a[2]==s.b[2]==0.1, marks)
end

@testitem "Only identical completed grip previews are reusable" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    h=O.History()
    req(h, d, type, op) = O.respond(h, d, O.parse_command(JSON.json((; type, op))), UInt32(7))
    for op in ((; op = "point", at = [0, 0], target = [0.2, 0.2], progress = 1),
        (; op = "edge", at = [0, 0.1], target = [0.2, 0.1], progress = 1))
        same, d, (_, bytes)=req(h, nothing, "preview", op)
        @test same===h
        next, clean, (_, applied)=req(h, d, "commit", op)
        @test O.active(next)===d.state
        @test isnothing(clean) && applied==bytes
        @test applied==req(h, nothing, "commit", op)[3][2]
        @test req(h, d, "cancel", op)[2]===nothing
        moved=merge(op, (; progress = 0.4))
        @test req(h, d, "commit", moved)[3][2]!=applied
        other=O.History()
        @test O.active(req(other, d, "commit", op)[1])!==d.state
    end
end
