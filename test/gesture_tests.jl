@testitem "A grab produces a replayable held frame and an undoable release" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    apply(h, draft, cmd) = O.respond(h, draft, O.parse_command(JSON.json(cmd)), UInt32(7))
    h=O.History()
    blank=O.snapshot(h, nothing, false, UInt32(7))[2]
    grab=(; type = "bend", at = (0.105, 0.16), delta = (0.0, 0.01, 0.04))
    temp, draft, (event, moved)=apply(h, nothing, grab)
    @test temp===h && JSON.parse(event)["preview"] && moved!=blank
    @test apply(h, draft, (; type = "cancel"))[3][2]==blank
    held, grip, (event, frame)=apply(h, draft, (;
        type = "bend", delta = (0.0, 0.01, 0.05), hold = true))
    doc=JSON.parse(event)["document"]
    @test doc["cursor"]==1 && length(only(doc["ops"])["path"])==2
    @test !haskey(only(doc["ops"]), "vertex")
    @test O.held(held)
    loaded, restored, pair=apply(h, nothing, (; type = "load", document = doc))
    @test pair[2]==frame
    @test restored.state.mesh.velocities==grip.state.mesh.velocities
    @test JSON.parse(pair[1])["residual"]==JSON.parse(event)["residual"]
    @test_throws ArgumentError apply(loaded, restored, grab)
    @test_throws ArgumentError apply(held, nothing, (;
        type = "commit", op = only(doc["ops"])))
    @test O.snapshot(loaded, nothing, false, UInt32(7))[2]==frame
    first_step=apply(held, grip, (; type = "relax"))
    @test first_step[3][2]==apply(loaded, restored, (; type = "relax"))[3][2]
    @test apply(held, grip, (; type = "cancel"))[3][2]==frame
    for _ in 2:29
        @test apply(loaded, restored, (; type = "relax"))[1]===loaded
    end
    settled, none, (_, unloaded)=apply(loaded, restored, (; type = "relax"))
    @test none===nothing && settled.cursor==2 && unloaded==blank
    @test apply(settled, nothing, (; type = "undo"))[3][2]==frame
    @test_throws ArgumentError apply(settled, nothing, (; type = "relax"))
    @test apply(held, nothing, (; type = "relax"))[3][2]==first_step[3][2]
end

@testitem "Invalid bends are rejected even in the unapplied history" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    h=O.History()
    valid=(; op = "bend", at = (0.11, 0.20), path = [(0.0, 0.0, 0.06)])
    readops(ops) = O.read_history(O.parse_command(JSON.json((;
        version = 1, paper = "a4", cursor = 0, ops))))
    @test length(readops([valid]).ops)==1
    for bad in ((; at = (-0.01, 0.20)), (; at = (0.11, 0.301)), (; path = []),
        (; path = fill((0, 0, 0), 601)), (; path = [(0, 0)]), (; path = [(0.04, 0, 0.05)]))
        @test_throws ArgumentError readops([merge(valid, bad)])
    end
    @test_throws ArgumentError readops([valid, valid])
    @test_throws ArgumentError readops([(; op = "release")])
    for raw in ("""{"type":"bend","delta":[0,0,0]}""",
        """{"type":"bend","at":[0,0],"delta":[0,0,0],"hold":1}""",
        """{"type":"relax"}""")
        @test_throws ArgumentError O.respond(h, nothing, O.parse_command(raw), UInt32(1))
    end
    @test isempty(h.ops)
end
