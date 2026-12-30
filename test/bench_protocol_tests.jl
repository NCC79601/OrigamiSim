@testitem "Free-fold protocol, rollback and immutable history" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    function request(h, d, s)
        next, draft, (reply, bytes)=O.respond(h, d, O.parse_command(s), UInt32(123))
        @test O.decode_mesh(bytes).id==123
        event=JSON.parse(reply)
        @test event["waterbomb"]===nothing
        return next, draft, event, bytes
    end
    h=O.History()
    h, _, _, _=request(h, nothing, """{"type":"commit","op":{"op":"bench"}}""")
    h, _, _, _=request(h,
        nothing,
        """{"type":"commit","op":{"op":"score","a":[0,0.152],"b":[0.21,0.19],"kind":"valley"}}""")
    h, _, status, initial=request(h, nothing,
        """{"type":"commit","op":{"op":"anchor","at":[0.1,0.02],"panel":false}}""")
    @test length(status["bench"]["anchors"])==1
    begin_cmd="""{"type":"pull","at":[0.101,0.25],"delta":[0.01,-0.03,0.02]}"""
    temp, draft, preview, mid=request(h, nothing, begin_cmd)
    @test temp===h && preview["preview"] && !haskey(preview, "document")
    @test initial!=mid
    @test request(h, draft, """{"type":"cancel"}""")[4]==initial
    _, draft, _, _=request(h, nothing, begin_cmd)
    next, _, final, last_frame=request(h, draft, """{"type":"pull","delta":[0.02,-0.09,0.06],"finish":true}""")
    @test next.cursor==4
    @test final["bench"]["moved"]
    @test length(final["document"]["ops"][end]["path"])==2
    @test request(next, nothing, """{"type":"undo"}""")[4]==initial
    load=JSON.json((; type = "load", document = final["document"]))
    @test request(h, nothing, load)[4]==last_frame
    @test_throws ArgumentError request(h, nothing, """{"type":"pull","delta":[0,0,0.03]}""")
    @test_throws ArgumentError request(next, nothing, """{"type":"collapse","progress":0.2}""")
    bad=JSON.parse(load; dicttype = Dict{String, Any})
    bad["document"]["cursor"]=0
    bad["document"]["ops"][end]["path"]=[[0, 0, 1]]
    @test_throws ArgumentError O.read_history(bad["document"])
    for op in ("""{"op":"score","a":[0,0.1],"b":[0.21,0.18],"kind":"flat"}""",
        """{"op":"score","a":[0,0.1],"b":[0,0.2],"kind":"valley"}""",
        """{"op":"anchor","at":[2,0],"panel":true}""",
        """{"op":"pull","at":[0,0],"path":[]}""")
        @test_throws ArgumentError O.append_op(h, O.read_op(O.parse_command(op)))
    end
end
