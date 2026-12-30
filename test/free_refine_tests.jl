@testitem "Refine the pickup once per drag, including boundary and corner hits" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    for paper in (:square, :a4)
        b=O.active(O.History(paper))
        m=b.mesh
        w, h=maximum(first, m.rest_uv), maximum(last, m.rest_uv)
        dx=w/12
        dy=h/(paper==:a4 ? 16 : 12)
        for at in (V(0, dy), V(w, dy), V(dx, 0), V(dx, h), V(w, h))
            r=@inferred O.refined_pull_mesh(b, at)
            @test length(m.rest_uv)<length(r.rest_uv)<=length(m.rest_uv)+8
            @test r.rest_uv[eachindex(m.rest_uv)]==m.rest_uv
            @test r.positions[eachindex(m.rest_uv)]==m.positions
            @test r.rest_uv[O.bench_node(r, at)]≈at
            @test O._min_altitude(r)>=0.001
            @test sheet_area(r)≈sheet_area(m)
            @test all(iszero, r.rest_angles)
            @test all(p->sum(abs2, p-at)<=0.04^2, r.rest_uv[(length(m.rest_uv) + 1):end])
        end
    end
    h=O.History()
    command=O.parse_command("""{"type":"pull","at":[0.084,0.2],"refine":true,"delta":[0,0,0.003]}""")
    same, draft, _=O.respond(h, nothing, command, UInt32(1))
    @test same===h && draft.op.refine
    @test length(draft.mesh.rest_uv)>49
    @test abs(draft.mesh.rest_uv[draft.vertex][1]-0.084)<0.001
    uv=copy(draft.mesh.rest_uv)
    done=O.parse_command("""{"type":"pull","delta":[0,-0.002,0.008],"finish":true}""")
    next, _, (reply, _)=O.respond(h, draft, done, UInt32(2))
    @test O.active(next).mesh.rest_uv==uv
    doc=JSON.parse(reply)["document"]
    @test only(doc["ops"])["refine"]
    @test O.active(O.read_history(doc)).mesh.positions==O.active(next).mesh.positions
    delete!(only(doc["ops"]), "refine")
    @test O.active(O.read_history(doc)).mesh.rest_uv==O.active(h).mesh.rest_uv
end

@testitem "Refinement preserves isolated pins, clamps and the topology budget" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    b=O.active(O.History())
    left, right=V(0.2/3, 0.2), V(0.1, 0.2)
    middle=(left+right)/2
    pins=O.advance(O.advance(b, O.Anchor(left, false)), O.Anchor(right, false))
    @test_throws ArgumentError O.begin_pull(pins, right, true)
    d=O.begin_pull(pins, middle, true)
    @test count(d.mesh.pinned)==2
    @test d.mesh.rest_uv[d.vertex]≈middle
    @test !d.mesh.pinned[d.vertex]
    @test d.work.p.pinned==d.mesh.pinned

    scored=O.advance(b, O.Score(V(0, 0.1), V(0.2, 0.1), VALLEY))
    held=O.advance(scored, O.Anchor(V(0.05, 0.16), true))
    r=O.refined_pull_mesh(held, V(0.025, 0.2))
    @test length(r.rest_uv)>length(held.mesh.rest_uv)
    @test r.pinned==O.anchor_mask(r, only(held.anchors))
    @test count(r.pinned)>count(held.mesh.pinned)
    @test_throws ArgumentError O.begin_pull(held, V(0.025, 0.2), true)

    # Coarse horizontal edges remain eligible even at the vertex limit.
    dense=create_rect_mesh(paper_spec(:square); nx = 4, ny = 35)
    crowded=O.bench_result(b, dense, O.ShellWork(dense))
    copy=O.refined_pull_mesh(crowded, V(0.025, 0))
    @test length(copy.positions)==180
    @test copy.triangles==dense.triangles && copy.positions!==dense.positions
    localmesh=foldl(1:8; init = b) do old, _
        mesh=O.refined_pull_mesh(old, V(0.1, 0.1))
        O.bench_result(old, mesh, O.ShellWork(mesh))
    end
    @test O._min_altitude(localmesh.mesh)>=0.001
    @test O.refined_pull_mesh(localmesh, V(0.1, 0.1)).triangles==localmesh.mesh.triangles
end

@testitem "Free pressure refines loaded bends, preserving material memory and motion" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    base=O.active(O.History())
    grip=O.advance(base, O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0))
    path=[V(0, 0.1), V(0.1, 0.1)]
    held=O.refined_pressure_mesh(grip, path)
    @test held.triangles==grip.mesh.triangles && held.positions!==grip.mesh.positions
    @test O.refined_pressure_mesh(base).triangles==base.mesh.triangles
    bent=O.advance(grip, O.Sweep(path, true))
    m=bent.mesh
    n=length(m.positions)
    function memory(m)
        return sum(sqrt(sum(abs2, V(s.a)-V(s.b)))*s.angle for s in O.imprints(m))
    end
    r=@inferred O.refined_pressure_mesh(bent, path)
    @test n<length(r.positions)<=n+8
    @test r.positions[1:n]==m.positions
    @test all(p->O.under_brush(p, path), r.rest_uv[(n + 1):end])
    @test memory(r)≈memory(m)
    @test sheet_area(r)≈sheet_area(m)
    brushed=O.advance(bent, O.Sweep([V(0.1, 0.1), V(0.2, 0.1)], true, true, true))
    @test n<length(brushed.mesh.positions)<=n+8
    @test O._edge_strain_ok(brushed.mesh, O.ShellWork(brushed.mesh))
    motion=O.Motion(m.positions)
    finer=O.advance(bent, O.Press(true), motion)
    @test length(finer.mesh.positions)>n
    @test motion.used>0
    @test all(frame->length(frame)==length(finer.mesh.positions), motion.frames)
    @test O.advance(bent, O.Press(true)).mesh.positions==finer.mesh.positions
    @test O.advance(bent, O.Press()).mesh.rest_uv==m.rest_uv
    @test length(m.positions)==n
end

@testitem "Pull the hit triangle without touching a fixed surface or crossing layers" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    base=O.active(O.History())
    scored=O.advance(base, O.Score(V(0, 0.1), V(0.2, 0.1), VALLEY))
    b=O.advance(scored, O.Anchor(V(0.1, 0.15), true))
    m=b.mesh
    tri=first(t for t in m.triangles if count(i->m.pinned[i], t)==2)
    uv=map(i->m.rest_uv[i], tri)
    fixed=first(i for i in tri if m.pinned[i])
    at=0.85m.rest_uv[fixed]+0.15sum(uv)/3
    @test !O.in_panel(only(b.anchors).region, at)
    @test m.pinned[O.bench_node(m, at)]
    @test_throws ArgumentError O.begin_pull(b, at)
    draft=O.begin_pull(b, at, true)
    @test O.in_panel(uv, draft.mesh.rest_uv[draft.vertex])
    @test draft.vertex in O._hit_face(draft.mesh, at)
    @test !draft.mesh.pinned[draft.vertex]
    before=copy(draft.mesh.positions)
    O.pull_sample!(draft, O.Offset3(0.002, 0.002, 0.008))
    mask=draft.mesh.pinned
    @test before[mask]==draft.mesh.positions[mask]
    @test before[draft.vertex]!=draft.mesh.positions[draft.vertex]
    @test_throws ArgumentError O.begin_pull(b, V(0.05, 0.1), true)
    @test_throws ArgumentError O.begin_pull(b, V(0.05, 0.12), true)

    # Three isolated pins can also immobilize one triangle. Adding a
    # midpoint must not make the constrained face available for pickup.
    t=first(base.mesh.triangles)
    pinned=foldl(t; init = base) do sheet, i
        O.advance(sheet, O.Anchor(sheet.mesh.rest_uv[i], false))
    end
    centre=sum(pinned.mesh.rest_uv[i] for i in t)/3
    @test_throws ArgumentError O.begin_pull(pinned, centre, true)
    @test_throws ArgumentError O.begin_pull(pinned, pinned.mesh.rest_uv[t[1]], true)
end
