@testitem "Linked and fixed precreases survive preview, undo and reload" tags=[:unit] begin
    using JSON
    const O = OrigamiSim
    apply(h, cmd) = O.respond(h, nothing, O.parse_command(JSON.json(cmd)), UInt32(7))
    initial = (;
        op = "waterbomb", right = 0.087, horizontal = nothing, line = "A", angle = 0.0)
    moved = merge(initial, (; right = 0.108))
    fixed = merge(moved, (; horizontal = 0.192, line = "C"))
    start, _, (event, flat) = apply(O.History(), (; type = "commit", op = initial))
    state = JSON.parse(event)
    @test state["waterbomb"]["height"] ≈ 0.192
    @test state["bendIssue"] === nothing
    @test !haskey(only(state["document"]["ops"]), "intersection")
    draft, _, (event, preview) = apply(start, (; type = "layout", op = moved))
    state = JSON.parse(event)
    @test draft === start && state["preview"] && !haskey(state, "document")
    @test state["waterbomb"]["intersection"] ≈ [0.11052631578947368, 0.19752631578947368]
    @test state["waterbomb"]["height"] ≈ last(state["waterbomb"]["intersection"])
    @test apply(start, (; type = "cancel"))[3][2] == flat != preview
    next, _, (_, linked) = apply(start, (; type = "commit", op = moved))
    @test linked == preview
    detached, _, (event, unlinked) = apply(next, (; type = "commit", op = fixed))
    @test unlinked != linked
    @test occursin("Relink C", JSON.parse(event)["bendIssue"])
    @test_throws ArgumentError O.start_bend(O.active(detached), O.PointUV(0.105, 0.15))
    @test JSON.parse(event)["crease"]["a"] == [0, 0.192]
    folded, _, (event, frame) = apply(detached, (;
        type = "commit", op = (; op = "fold", angle = -1.4)))
    @test JSON.parse(event)["waterbomb"]["line"] == "C"
    @test JSON.parse(event)["waterbomb"]["angle"] == -1.4
    @test JSON.parse(event)["waterbomb"]["height"] == 0.192
    back, _, (event, restored) = apply(folded, (; type = "undo"))
    @test restored == unlinked
    saved = JSON.parse(event)["document"]
    @test saved["cursor"] == 3 && length(saved["ops"]) == 4
    again, _, (_, restored) = apply(O.History(), (; type = "load", document = saved))
    @test restored == unlinked
    @test apply(again, (; type = "redo"))[3][2] == frame
    @test apply(back, (; type = "layout", op = moved))[1] === back
    @test apply(back, (; type = "commit", op = (; op = "clear")))[1].states[end] === nothing
    @test apply(next, (; type = "commit", op = moved))[1] === next
end

@testitem "Precrease validation includes unplayed operations" tags=[:unit] begin
    using JSON
    const O = OrigamiSim
    initial = (;
        op = "waterbomb", right = 0.087, horizontal = nothing, line = "A", angle = 0.0)
    for invalid in ((; right = 0.044), (; right = 0.146), (; right = true), (; line = "D"),
        (; line = 1), (; horizontal = 0.149), (; horizontal = 0.231), (; angle = 3.1),
        (; horizontal = 0.192001))
        doc=(; version = 1, paper = "a4", ops = [merge(initial, invalid)], cursor = 0)
        @test_throws ArgumentError O.read_history(O.parse_command(JSON.json(doc)))
    end
    @test_throws ArgumentError O.read_layout(Dict("op"=>"fold"))
    @test_throws ArgumentError O.read_layout(Dict("op"=>"waterbomb", "right"=>0.087))
end
