@testitem "Reversible crease turns use UV runs, preview once and respect clamps" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    a, c=V(0.1, 0), V(0.1, 0.2)
    line=O.Mark(V(0.04, 0.08), a, c, VALLEY, false)
    h=O.append_op(O.History(), line)
    h=O.append_op(h, O.Anchor(V(0.16, 0.15), true))
    initial=O.active(h)
    @test length(O.crease_runs(initial.mesh))==1
    pinned=initial.mesh.pinned
    @test any(pinned)
    function command(kind, theta)
        O.parse_command(JSON.json((;
            type = kind, op = (; op = "angle", a = c, b = a, angle = theta))))
    end
    same, draft, (wire, _)=O.respond(h, nothing, command("preview", pi/2), UInt32(1))
    @test same===h && JSON.parse(wire)["preview"]
    @test only(JSON.parse(wire)["bench"]["creases"])["angle"]>1.3
    turned, empty, _=O.respond(h, draft, command("commit", pi/2), UInt32(2))
    sheet=O.active(turned)
    @test sheet===draft.state && isnothing(empty)
    @test sheet.mesh.positions[pinned]==initial.mesh.positions[pinned]
    @test sheet.mesh.positions!=initial.mesh.positions
    @test only(O.bench_info(sheet).creases).rest≈pi/2
    # A clamp lying on the table prevents the free wing swinging through it.
    blocked=O.advance(sheet, O.SetAngle(a, c, -pi/2))
    @test abs(only(O.bench_info(blocked).creases).angle)<0.02
    @test blocked.mesh.positions[pinned]==sheet.mesh.positions[pinned]
    free=O.append_op(turned, O.Unpin())
    reversed, _, (metadata, _)=O.respond(free, nothing, command("commit", -pi/2), UInt32(3))
    r=only(O.bench_info(O.active(reversed)).creases)
    @test r.rest≈-pi/2 && r.angle < -1.3 && !r.pressed
    @test !isempty(JSON.parse(metadata)["motion"])
    flat=O.append_op(reversed, O.SetAngle(a, c, 0.0))
    @test abs(only(O.bench_info(O.active(flat)).creases).angle)<0.1
    undo, _, _=O.transition(flat, Dict("type"=>"undo"))
    @test O.active(undo)===O.active(reversed)
    replay=O.read_history(JSON.parse(JSON.json(O.document(undo))))
    @test O.active(replay).mesh.positions==O.active(reversed).mesh.positions
    @test replay.states[end].mesh.rest_angles==O.active(flat).mesh.rest_angles
    @test_throws ArgumentError O.transition(h, command("preview", pi))
    @test_throws ArgumentError O.advance(sheet, O.SetAngle(a, a, 0.2))
    @test_throws ArgumentError O.advance(sheet, O.SetAngle(a, V(0.1, 0.1), 0.2))
    @test_throws ArgumentError O.advance(O.active(O.History()), O.SetAngle(a, c, 0.2))
end

@testitem "Turning a crease ends at a branch and survives point insertion" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    a, b, c=V(0.1, 0), V(0.1, 0.1), V(0.1, 0.2)
    sheet=O.active(O.History())
    sheet=O.advance(sheet, O.Mark(V(0.14, 0.13), a, c, VALLEY, false))
    sheet=O.advance(sheet, O.Mark(V(0.04, 0.05), V(0, 0.1), b, MOUNTAIN, false))
    @test length(O.crease_runs(sheet.mesh))==3
    @test_throws ArgumentError O.advance(sheet, O.SetAngle(a, c, 0.1))
    sheet=O.advance(sheet, O.Anchor(V(0.1, 0.084), false, V[], true))
    op=O.SetAngle(a, b, -0.3)
    @test length(O.resolve_run(sheet.mesh, op))>1
    earlier=copy(sheet.mesh.rest_angles)
    after=O.advance(sheet, op)
    for (i, x) in pairs(after.mesh.rest_angles)
        @test x==(i in O.resolve_run(sheet.mesh, op) ? -0.3 : earlier[i])
    end
end
