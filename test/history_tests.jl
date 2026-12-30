@testitem "Plain stock, pressure previews and redo survive round trip" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    apply(h, cmd) = O.transition(h, O.parse_command(JSON.json(cmd)))
    h=O.History()
    @test O.document(h).paper=="square"
    @test isempty(O.active(h).scores)
    @test all(iszero, O.active(h).mesh.rest_angles)
    edge=(; op = "edge", at = [0, 0.07], target = [0.2, 0.07], progress = 1.0)
    hold, b, _=apply(h, (; type = "commit", op = edge))
    stroke=(; op = "sweep", path = [[0.1, 0.01], [0.1, 0.075]])
    temp, draft, preview=apply(hold, (; type = "preview", op = stroke))
    @test temp===hold && preview && all(iszero, b.mesh.rest_angles)
    @test apply(temp, (; type = "cancel",))==(hold, b, false)
    next, p, _=apply(hold, (; type = "commit", op = stroke))
    @test p.mesh.rest_angles==draft.mesh.rest_angles
    @test p.mesh.positions==draft.mesh.positions
    done, r, _=apply(next, (; type = "commit", op = (; op = "settle")))
    streamed, _, (meta, bytes)=O.respond(next, nothing,
        O.parse_command("""{"type":"commit","op":{"op":"settle"}}"""), UInt32(91))
    samples=JSON.parse(meta)["motion"]
    @test 2<=length(samples)<=24
    @test all(f->length(f)==3length(p.mesh.positions), samples)
    @test streamed.cursor==done.cursor
    @test O.mesh_bytes(r.mesh, UInt32(91))==bytes
    @test O.active(streamed).mesh.positions==r.mesh.positions
    undone, _, _=apply(done, (; type = "undo",))
    restored, c, _=apply(h, (; type = "load", document = O.document(undone)))
    @test c.mesh.positions==p.mesh.positions
    @test restored.cursor==2 && length(restored.ops)==3
    redo, d, _=apply(restored, (; type = "redo",))
    @test O.snapshot(redo, d, false, UInt32(1))[2]==O.snapshot(done, r, false, UInt32(1))[2]
    branch, blank, _=apply(restored, (; type = "commit", op = (; op = "bench")))
    @test O.stock(blank.mesh)==:a4 && isempty(blank.anchors)
    @test apply(branch, (; type = "redo",))[2]===blank
    @test apply(h, (; type = "undo",))[2]===O.active(h)
    legacy=(; version = 1, paper = "a4", ops = [(; op = "bench")], cursor = 1)
    @test O.document(apply(h, (; type = "load", document = legacy))[1]).version==2
    for bad in ((; op = "sweep", path = []), (; op = "sweep", path = [[0.3, 0.1]]),
        merge(edge, (; progress = 2)), merge(edge, (; progress = false)))
        @test_throws ArgumentError apply(h, (; type = "commit", op = bad))
    end
end

@testitem "Malformed histories leave the current branch untouched" tags=[:unit] begin
    const O=OrigamiSim
    h=O.History()
    for bad in [
        "null", "[]", "{}", "{\"type\":\"fold\"}", "{\"type\":\"commit\",\"op\":{}}"]
        @test_throws ArgumentError O.transition(h, O.parse_command(bad))
    end
    @test_throws ArgumentError O.parse_command("{")
    @test_throws ArgumentError O.parse_command(repeat(" ", O.MAX_MESSAGE_BYTES+1))
    for x in (true, NaN, Inf, missing, nothing, "1")
        @test_throws ArgumentError O.number(x)
    end
    for x in ([], [1], Any[true, 1], nothing)
        @test_throws ArgumentError O.material_point(x)
    end
    for bad in ("""{"version":1,"paper":"a4","ops":[{"op":"fold","angle":1}],"cursor":0}""",
        """{"version":1,"paper":"a4","ops":[{"op":"crease","angle":1,"a":[0,0],"b":[0,0]}],"cursor":0}""",
        """{"version":3,"paper":"a4","ops":[],"cursor":0}""",
        """{"version":1,"paper":"a4","ops":[],"cursor":true}""",
        """{"version":1,"paper":"a4","ops":[],"cursor":1}""")
        @test_throws ArgumentError O.read_history(O.parse_command(bad))
    end
    @test isempty(h.ops) && h.cursor==0
end
