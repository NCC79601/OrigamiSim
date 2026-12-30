@testitem "Panel guides use finite material edges and preserve old restraints" tags=[:unit] begin
    using OrigamiSim: Bench, Score, Anchor, Mark, advance, material_panels, PointUV,
                      resolve_mark
    const U=PointUV
    sheet=advance(nothing, Bench())
    centre=U(0.105, 0.1485)
    left, right=U(0, 0.1485), U(0.21, 0.1485)
    axis=Mark(centre, left, right, MOUNTAIN, true)
    # A marker may lie directly on the new chord. Its original region persists.
    hold=Anchor(centre, true)
    locked=advance(sheet, hold)
    divided=advance(locked, axis)
    @test all(divided.mesh.pinned)
    @test !any(advance(divided, hold).mesh.pinned)
    @test length(material_panels(divided.scores))==2
    @test all(p->p[1]≈0.105, (divided.scores[1].a, divided.scores[1].b))
    @test resolve_mark(Score[], Mark(centre, right, left, MOUNTAIN, true))==divided.scores[1]
    @test_throws ArgumentError advance(divided, axis)
    @test_throws ArgumentError advance(sheet, Mark(centre, left, U(0, 0), VALLEY, true))
    @test_throws ArgumentError advance(sheet, Mark(centre, left, U(0, 0.2), VALLEY, true))
    @test_throws ArgumentError advance(sheet, Mark(
        centre, left, U(0.23, 0.1), VALLEY, false))
    @test_throws ArgumentError advance(sheet, Mark(centre, left, left, VALLEY, false))
    @test_throws ArgumentError advance(sheet, Mark(left, centre, right, VALLEY, false))
    @test_throws ArgumentError advance(divided, Score(left, right, MOUNTAIN))
    # A finite cut in the left half must not split the right clamp.
    first=advance(advance(sheet, axis), Anchor(U(0.16, 0.19), true))
    line=Mark(U(0.05, 0.1), U(0.03, 0.1485), U(0.08, 0.1485), VALLEY, false)
    second=advance(first, line)
    @test length(material_panels(second.scores))==3
    @test maximum(p->p[1], (second.scores[end].a, second.scores[end].b))≈0.105
    @test second.mesh.pinned==[p[1]>=0.105-1e-12 for p in second.mesh.rest_uv]
    @test_throws ArgumentError advance(first, Mark(line.inside, left, right, VALLEY, false))
    @test !any(advance(second, Anchor(U(0.15, 0.05), true)).mesh.pinned)
    # A new, closer vertex must not steal an existing pin.
    at=U(0.016, 0.297)
    pin=advance(sheet, Anchor(at, false))
    tilt=Mark(centre, U(0.016, 0.297), U(0.016, 0), VALLEY, false)
    cut=advance(pin, tilt)
    @test cut.mesh.rest_uv[cut.mesh.pinned]==pin.mesh.rest_uv[pin.mesh.pinned]
    @test minimum(p->maximum(abs, p-at), cut.mesh.rest_uv)<1e-14
    @test !cut.mesh.pinned[OrigamiSim.bench_node(cut.mesh, at)]
    @test !any(advance(cut, only(cut.anchors)).mesh.pinned)
end

@testitem "Construction round trip after deformation and invalid redo suffix" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const U=O.PointUV
    h=O.append_op(O.History(), O.Bench())
    h=O.append_op(h, O.Score(U(0, 0.1485), U(0.21, 0.1485), VALLEY))
    h=O.append_op(h, O.Anchor(U(0.08, 0.05), true))
    h=O.append_op(h, O.Pull(U(0.105, 0.297), [O.Offset3(0, -0.01, 0.02)]))
    before=O.active(h)
    cmd=O.parse_command("""{"type":"commit","op":{"op":"mark","inside":[0.11,0.23],"a":[0,0.2],"b":[0.21,0.2],"kind":"mountain","guide":"align"}}""")
    result, _, (text, buf)=O.respond(h, nothing, cmd, UInt32(7))
    reply=JSON.parse(text; dicttype = Dict{String, Any})
    @test reply["bench"]["local"]
    @test length(reply["bench"]["panels"])==3
    @test reply["document"]["ops"][end]==cmd["op"]
    @test O.active(result).mesh.positions[eachindex(before.mesh.positions)]==before.mesh.positions
    @test O.active(result).anchors==before.anchors
    @test O.active(O.transition(result, Dict("type"=>"undo"))[1])===before
    doc=reply["document"]
    loaded=O.read_history(doc)
    @test O.mesh_bytes(O.active(loaded).mesh, UInt32(7))==buf
    @test O.active(loaded).mesh.rest_angles==O.active(result).mesh.rest_angles
    @test O.active(loaded).mesh.pinned==O.active(result).mesh.pinned
    doc["cursor"]=0
    for (key, value) in (("guide", "bad"), ("inside", [0.1, 0.1485]),
        ("a", [0, 0]), ("b", [0.2, 0.1]), ("kind", "flat"))
        bad=deepcopy(doc)
        bad["ops"][end][key]=value
        @test_throws ArgumentError O.read_history(bad)
    end
    @test O.active(h)===before
end
