@testitem "Local HTTP and independent WebSocket documents" tags=[:unit] begin
    using HTTP
    using JSON
    const O=OrigamiSim
    const WS = HTTP.WebSockets
    function pair(ws, id)
        meta=JSON.parse(WS.receive(ws))
        frame=O.decode_mesh(WS.receive(ws))
        @test meta["type"]=="state"
        @test meta["id"]==frame.id==id
        return meta, frame
    end
    @test_throws ArgumentError start_server(; port = -1)
    mktempdir() do dir
        @test_throws ArgumentError serve(; static_dir = dir)
        write(joinpath(dir, "index.html"), "studio")
        mkpath(joinpath(dir, "assets"))
        write(joinpath(dir, "assets", "index-123.js"), "true")
        server=start_server(; port = 0, static_dir = dir)
        addr="127.0.0.1:$(server.bound_port)"
        try
            @test String(HTTP.get("http://$addr/").body)=="studio"
            @test HTTP.get("http://$addr/assets/index-123.js?v=1").status==200
            @test HTTP.get("http://$addr/missing"; status_exception = false).status==404
            @test HTTP.get("http://$addr/ws"; status_exception = false).status==426
            @test HTTP.post("http://$addr/"; status_exception = false).status==405
            WS.open("ws://$addr/ws") do ws
                @test JSON.parse(WS.receive(ws))["version"]=="2.18.0"
                @test isempty(pair(ws, 0)[1]["bench"]["scores"])
                WS.send(ws,
                    """{"id":1,"type":"commit","op":{"op":"anchor","at":[0.2,0.1],"panel":false}}""")
                m1, f1=pair(ws, 1)
                @test m1["document"]["cursor"]==1
                @test length(m1["bench"]["fixed"])==1
                WS.send(ws,
                    """{"id":2,"type":"preview","op":{"op":"edge","at":[0,0.1],"target":[0.2,0.1],"progress":0.35}}""")
                m2, f2=pair(ws, 2)
                @test m2["preview"] && !haskey(m2, "document")
                @test f1.positions!=f2.positions
                for invalid in ("""{"id":2,"type":"undo"}""",
                    """{"id":3,"type":"load","document":{}}""",
                    """{"id":4,"type":"commit","op":{"op":"sweep","path":[]}}""",
                    "{",
                    UInt8[0x01])
                    WS.send(ws, invalid)
                    @test JSON.parse(WS.receive(ws))["type"]=="error"
                end
                WS.send(ws, """{"id":5,"type":"cancel"}""")
                m5, f5=pair(ws, 5)
                @test m5["document"]==m1["document"]
                @test f5.positions==f1.positions
                WS.open("ws://$addr/ws") do other
                    WS.receive(other)
                    @test pair(other, 0)[1]["document"]["cursor"]==0
                end
            end
        finally
            close(server)
        end
    end
end
