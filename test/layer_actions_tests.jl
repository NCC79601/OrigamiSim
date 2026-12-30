@testitem "Selected pressure preserves the base and follows current material panels" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    let h=O.History()
        free=O.active(h)
        patch=O.pressure_patch(free, [V(0.04, 0.04)])
        @test 3<=length(patch)<length(free.mesh.positions)÷2
        @test_throws ArgumentError O.append_op(h, O.Lower([V(0.04, 0.04)]))
        for y in (0.0, 0.2)
            h=O.append_op(h, O.PointGrip(V(0, y), V(0.2, 0.2-y), 1.0))
            h=O.append_op(h, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true, true, true))
            h=O.append_op(h, O.Unfold(true))
        end
        h=O.append_op(h, O.Flip())
        h=O.append_op(h, O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true))
        h=O.append_op(h, O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true, true, true))
        h=O.append_op(O.append_op(h, O.Unfold(true)), O.Flip())
        clamp=O.Anchor(V(0.1, 0.032), true)
        h=O.append_op(h, clamp)
        tuck(at, d) = O.Pull(at, [d*t for t in 0.1:0.1:1.0], true)
        # A reversed lean at the top makes vertical loading alone
        # unfold the sheet. Check both ends of the same free flap.
        leaning=O.active(h)
        for (u, x) in ((0.0, 0.065), (0.2, -0.065))
            leaning=O.advance(leaning, tuck(V(u, 0.1), X(x, -0.030, 0.018)))
        end
        @test maximum(last, leaning.mesh.positions)>0.09
        for u in (0.06, 0.14)
            motion=O.Motion(leaning.mesh.positions)
            O.sample_motion!(motion, leaning.mesh.positions)
            seated=O.lower_layers(
                leaning, [V(u, 0.19)], motion; adaptive = true, dense = true)
            @test maximum(last, seated.mesh.positions)<0.010
            @test seated.gap==O.SEATED_GAP
            @test seated.residual<1e-5
            @test O._edge_strain_ok(seated.mesh, O.ShellWork(seated.mesh, seated))
            @test all(f->length(f)==length(seated.mesh.positions), motion.frames)
            @test motion.frames[1][eachindex(leaning.mesh.positions)]==leaning.mesh.positions
            pins=findall(leaning.mesh.pinned)
            @test seated.mesh.positions[pins]==leaning.mesh.positions[pins]
        end
        h=O.append_op(h, tuck(V(0, 0.1), X(0.065, -0.055, 0.04)))
        upright=O.active(O.append_op(h, tuck(V(0.2, 0.1), X(-0.065, -0.055, 0.04))))
        # The same upright flap should tip over the base from either end.
        for u in (0.06, 0.14)
            lowered=O.advance(upright, O.Lower([V(u, 0.19)]))
            @test maximum(last, lowered.mesh.positions)<0.026
        end
        h=O.append_op(h, tuck(V(0.2, 0.1), X(-0.065, -0.055, 0.014)))
        b=O.active(h)
        @test length(O.bench_info(b).panels)==6
        before=copy(b.mesh.positions)
        @test maximum(last, before)>0.05
        top=V(0.1, 0.17)
        i, j, k=O._hit_face(b.mesh, top)
        n=O._cross3(before[j]-before[i], before[k]-before[i])
        @test abs(n[3])<sind(20.0)*sqrt(sum(abs2, n))
        ids=O.pressure_patch(b, [top])
        @test all(i->b.mesh.rest_uv[i][2]>=0.1, ids)
        @test length(O.pressure_patch(b, [top, V(0.03, 0.13)]))>length(ids)
        @test_throws ArgumentError O.append_op(h, O.Lower([clamp.at]))
        @test_throws ArgumentError O.append_op(h, O.Lower([V(0.4, 0.5)]))
        h=O.append_op(h, O.Anchor(top, false))
        h=O.append_op(h, O.Anchor(V(0.03, 0.13), false))
        heights=[a.height for a in O.bench_info(O.active(h)).anchors]
        @test heights[1]==0 && minimum(heights[2:3])>0.005
        h=O.append_op(h, O.Unpin(true))
        @test O.active(h).anchors==b.anchors
        @test O.active(h).mesh.positions==before
        cmd=O.parse_command("""{"type":"commit","op":{"op":"lower","points":[[0.1,0.17]]}}""")
        lowered, _, (reply, _)=O.respond(h, nothing, cmd, UInt32(23))
        event=JSON.parse(reply)
        @test !isempty(event["motion"])
        sheet=O.active(lowered)
        m=sheet.mesh
        @test b.mesh.positions==before
        @test m.positions[m.pinned]==before[m.pinned]
        @test m.rest_uv==b.mesh.rest_uv && m.crease_kinds==b.mesh.crease_kinds
        @test maximum(last, m.positions)<0.026
        w=O.ShellWork(m)
        @test O._edge_strain_ok(m, w)
        @test O.contact!(
            w.gradient, nothing, m.positions, w.contact, O.CONTACT_GAP, O.CONTACT_K)[3]>0.0008
        @test O.active(O.read_history(event["document"])).mesh.positions==m.positions
        at, other=V(0.064, 0.188), V(0.014, 0.137)
        group=O.advance(sheet, O.Pull(at, [X(0, 0, 0.018)], true, [other]))
        pressed=O.advance(group, O.Lower([at, other]))
        @test maximum(last, pressed.mesh.positions)<maximum(last, group.mesh.positions)
        @test pressed.mesh.positions[pressed.mesh.pinned]==before[m.pinned]
    end
end

@testitem "Grouped pickup is atomic across previews, pins, refinement and replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    h=O.append_op(O.History(), O.Anchor(V(0.1, 0.0), false))
    cmd=O.parse_command("""{"type":"pull","at":[0.04,0.17],"others":[[0.16,0.17]],"refine":true,"delta":[0,0,0.012]}""")
    same, draft, _=O.respond(h, nothing, cmd, UInt32(1))
    @test same===h
    @test length(draft.peers)==1
    @test draft.mesh.positions[draft.vertex][3]>0.006
    @test draft.mesh.positions[only(draft.peers)][3]>0.006
    @test all(iszero∘last, O.active(h).mesh.positions)
    mid=O.parse_command("""{"type":"pull","others":[[0.12,0.1]],"delta":[0,0,0.019]}""")
    @test_throws ArgumentError O.respond(h, draft, mid, UInt32(2))
    stop=O.parse_command("""{"type":"pull","finish":true,"delta":[0,0,0.018]}""")
    next, empty, (reply, _)=O.respond(h, draft, stop, UInt32(3))
    @test isnothing(empty) && next.cursor==2
    doc=JSON.parse(reply)["document"]
    @test doc["ops"][2]["others"]==[[0.16, 0.17]]
    @test O.active(O.read_history(doc)).mesh.positions==O.active(next).mesh.positions
    @test_throws ArgumentError O.begin_pull(O.active(h), V(0.04, 0.17), true, [V(0.1, 0.0)])
    @test_throws ArgumentError O.begin_pull(O.active(h), V(0.04, 0.17), false, [V(0.04001, 0.17)])
    for bad in ("""{"op":"lower","points":[]}""", """{"op":"lower","points":[[0,0],[0,0]]}""",
        """{"op":"pull","at":[0,0],"path":[[0,0,0]],"others":[[0,0]]}""",
        """{"op":"pull","at":[0,0],"path":[[0,0,0]],"others":null}""",
        """{"op":"unfold","quality":0}""", """{"op":"unpin","raised":1}""")
        @test_throws ArgumentError O.read_op(O.parse_command(bad))
    end
    @test O.record(O.Unfold())==(; op = "unfold")
    @test O.record(O.Unpin())==(; op = "unpin")
end
