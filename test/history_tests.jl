@testitem "Single gestures, previews, undo and replay agree" tags=[:unit] begin
    using JSON
    const O = OrigamiSim
    apply(h, cmd) = O.transition(h, O.parse_command(JSON.json(cmd)))
    crease = (; op = "crease", a = [0, 0.297], b = [0.21, 0.087], angle = -pi/2)
    commit(op) = (; type = "commit", op)
    h0 = O.History()
    @test_throws ArgumentError apply(h0, (; type = "preview", angle = 1))
    h1, c1, _ = apply(h0, commit(crease))
    @test c1.angle == -pi/2
    temp, c, preview = apply(h1, (; type = "preview", angle = 0.5))
    @test temp === h1 && preview && c.angle==0.5
    @test apply(temp, (; type = "cancel"))==(h1, c1, false)
    h2, c2, _ = apply(h1, commit((; op = "fold", angle = 0)))
    @test c2.angle==0 && c2.a==c1.a && c2.b==c1.b
    @test_throws ArgumentError apply(h2, commit((; op = "fold", kind = "valley")))
    h3, c3, _ = apply(h2, commit((; op = "fold", angle = 1.0)))
    @test h3.cursor==length(h3.ops)==3
    @test c3.angle==1.0
    undone, cu, _ = apply(h3, (; type = "undo"))
    @test cu==c2
    @test apply(undone, commit((; op = "fold", angle = 0)))[1]===undone
    rebuilt, cr, _ = apply(h0, (; type = "load", document = O.document(undone)))
    @test cr==c2 && rebuilt.cursor==2 && length(rebuilt.ops)==3
    redone, cd, _ = apply(rebuilt, (; type = "redo"))
    @test cd==c3
    @test O.snapshot(redone, cd, false, UInt32(1))[2]==O.snapshot(h3, c3, false, UInt32(1))[2]
    @test O.solve(cd).residual==O.solve(c3).residual
    branch, blank, _=apply(rebuilt, commit((; op = "clear",)))
    @test blank===nothing
    @test apply(branch, (; type = "redo"))[2]===nothing
    @test apply(branch, (; type = "undo"))[2]==c2
    @test apply(h0, (; type = "undo"))[2]===nothing
    @test apply(h3, (; type = "load", document = O.document(branch)))[2]===nothing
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
    for x in (true, NaN, Inf, -4.0, missing, nothing, "1", 180)
        @test_throws ArgumentError O.angle_value(x)
    end
    for x in ([], [1], Any[true, 1], nothing)
        @test_throws ArgumentError O.material_point(x)
    end
    for bad in ("""{"version":1,"paper":"a4","ops":[{"op":"fold","angle":1}],"cursor":0}""",
        """{"version":1,"paper":"a4","ops":[{"op":"crease","angle":1,"a":[0,0],"b":[0,0]}],"cursor":0}""",
        """{"version":2,"paper":"a4","ops":[],"cursor":0}""",
        """{"version":1,"paper":"a4","ops":[],"cursor":true}""",
        """{"version":1,"paper":"a4","ops":[],"cursor":1}""")
        @test_throws ArgumentError O.read_history(O.parse_command(bad))
    end
    @test isempty(h.ops) && h.cursor==0
end
