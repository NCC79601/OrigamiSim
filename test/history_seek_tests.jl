@testitem "Direct history seek and connection-local prefix reuse" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const X=O.Offset3
    a=O.PointUV(0.1, 0.1)
    h=O.append_op(O.History(), O.Hold(a, [zero(X)]))
    h=O.append_op(h, O.Hold(a, [X(-0.001, 0, 0.004)]))
    h=O.append_op(h, O.LetGo(nothing))
    doc=JSON.parse(JSON.json(O.document(h)); dicttype = Dict{String, Any})
    seek(i) = Dict("type"=>"seek", "cursor"=>i)
    for bad in (-1, 4, true, 0.5, 1.0, "2", nothing)
        @test_throws ArgumentError O.transition(h, seek(bad))
    end
    @test_throws ArgumentError O.transition(h, Dict("type"=>"seek"))
    for i in (0, 2, 1, 3)
        next, draft, (metadata, bytes)=O.respond(h, nothing, seek(i), UInt32(i+1))
        @test isnothing(draft)
        @test next.cursor==i
        @test next.ops===h.ops && next.states===h.states
        @test O.active(next)==(i==0 ? h.initial : h.states[i])
        @test JSON.parse(metadata)["document"]["cursor"]==i
        @test !haskey(JSON.parse(metadata), "motion")
        @test O.decode_mesh(bytes).id==i+1
        @test first(O.transition(next, seek(3))).states===h.states
    end
    doc["cursor"]=0
    again=first(O.transition(h, Dict("type"=>"load", "document"=>doc)))
    @test again.initial===h.initial
    @test all(i->again.states[i]===h.states[i], 1:3)
    @test again.cursor==0
    @test O.read_history(merge(doc, Dict("paper"=>"a4")), h).initial!==h.initial
    doc["ops"][2]["path"]=[[0, 0, 0.002]]
    branch=O.read_history(doc, h)
    @test branch.states[1]===h.states[1]
    @test branch.states[2]!==h.states[2] && branch.states[3]!==h.states[3]
    @test branch.states[3].mesh.positions==O.read_history(doc).states[3].mesh.positions
    @test !O.same_operation(h.ops[1], h.ops[3])
    doc["ops"][3]=Dict("op"=>"resume")
    @test_throws ArgumentError O.read_history(doc, branch)
    @test h.cursor==3
end
