@testitem "Hand-drawn strokes and simultaneous closure replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    apply(h, cmd) = O.respond(h, nothing, O.parse_command(JSON.json(cmd)), UInt32(20))
    commit(h, op) = apply(h, (; type = "commit", op))[1]
    strokes = [(; op = "trace", a = (0.21, 0.087), b = (0.0, 0.297)),
        (; op = "trace", a = (0.21, 0.297), b = (0.0, 0.087)),
        (; op = "trace", a = (0.0, 0.192), b = (0.21, 0.192))]
    complete = (; op = "collapse", progress = 1)
    base = O.History()
    @test_throws ArgumentError commit(base, complete)
    @test_throws ArgumentError commit(base, merge(first(strokes), (; a = (0.21, 0.090))))
    free=commit(base, (; op = "crease", a = strokes[2].b, b = strokes[2].a, angle = 0.3))
    @test O.active(commit(free, strokes[1])).mask==3
    firstline=commit(base, strokes[1])
    @test_throws ArgumentError commit(firstline, strokes[1])
    @test_throws ArgumentError commit(firstline, (; op = "select", line = "B"))
    @test_throws ArgumentError commit(firstline, complete)
    h=commit(firstline, (; op = "fold", angle = 1.0))
    h=commit(h, strokes[2])
    @test O.active(h).angle == 0
    @test O.active(h).mask == 3
    @test O.active(commit(h, (; op = "select", line = "A"))).line==1
    h=commit(h, strokes[3])
    @test O.active(h).mask == 7
    preview, _, (event, mesh)=apply(h, (; type = "collapse", progress = 1))
    @test preview===h
    @test JSON.parse(event)["waterbomb"]["closure"]==1
    @test !haskey(JSON.parse(event), "document")
    done=commit(h, complete)
    @test O.active(done).closure==1
    @test_throws ArgumentError commit(done, (; op = "fold", angle = 0))
    @test_throws ArgumentError commit(h, (; op = "collapse", progress = -0.1))
    @test_throws ArgumentError commit(h, (; op = "collapse", progress = 1.01))
    @test_throws ArgumentError commit(commit(h, (; op = "fold", angle = 0.3)), complete)
    back=apply(done, (; type = "undo"))[1]
    @test O.active(back).closure == 0
    @test apply(back, (; type = "redo"))[3][2]==mesh
    @test apply(base, (; type = "load", document = O.document(done)))[3][2]==mesh
    @test O.active(commit(done, (; op = "collapse", progress = 0)))==O.active(h)
    off=commit(base, (;
        op = "waterbomb", line = "A", right = 0.108, horizontal = nothing, angle = 0.0))
    @test_throws ArgumentError commit(off, complete)
    bad=(; version = 1, paper = "a4", ops = [strokes[1], complete], cursor = 1)
    @test_throws ArgumentError apply(h, (; type = "load", document = bad))
end

@testitem "Material pins replace the automatic support through a held grab" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    apply(h, cmd) = O.respond(h, nothing, O.parse_command(JSON.json(cmd)), UInt32(91))
    pins=[(0.0, 0.0), (0.21, 0.0)]
    setpins(p) = (; type = "commit", op = (; op = "pins", points = p))
    h, _, (event, _)=apply(O.History(), setpins(pins))
    @test length(JSON.parse(event)["pins"])==2
    @test apply(h, setpins(pins))[1]===h
    @test_throws ArgumentError apply(h, setpins([first(pins), first(pins)]))
    @test_throws ArgumentError apply(h, setpins([(-0.01, 0)]))
    @test_throws ArgumentError apply(h, setpins([(0.01*i, 0.0) for i in 1:9]))
    @test_throws ArgumentError apply(h, (; type = "bend", at = (0, 0), delta = (0, 0, 0)))
    cmd=(; type = "bend", at = (0.1, 0.29), delta = (0.002, 0.0, 0.038), hold = true)
    grip, draft, (_, frame)=apply(h, cmd)
    mesh=draft.state.mesh
    @test sum(mesh.pinned)==2
    @test all(i->mesh.positions[i]==O.Offset3(mesh.rest_uv[i]..., 0.0), findall(mesh.pinned))
    @test mesh.positions[draft.state.vertex][3]>0
    @test apply(h, (; type = "load", document = O.document(grip)))[3][2]==frame
    @test_throws ArgumentError apply(grip, setpins([]))
    released=apply(grip, (; type = "commit", op = (; op = "release")))[1]
    @test O.pinned_points(released)==O.pinned_points(h)
    empty=apply(released, setpins([]))[1]
    @test isempty(O.pinned_points(empty))
    @test O.pinned_points(apply(empty, (; type = "undo"))[1])==O.pinned_points(h)
    @test isempty(O.pinned_points(apply(released, (;
        type = "commit", op = (; op = "clear")))[1]))
end
