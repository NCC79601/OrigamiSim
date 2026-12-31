@testitem "A pin samples material inside a bent triangle and on shared edges" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    base=O.active(O.History())
    m=base.mesh
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=X(u, v, 0.3u*v)
        m.velocities[i]=X(-v, u, v)
    end
    n=length(m.positions)
    i, j, k=first(m.triangles)
    sample(field) = 0.22field[i]+0.33field[j]+0.45field[k]
    at=sample(m.rest_uv)
    r=@inferred O.pin_mesh(base, at)
    @test length(r.positions)==n+1
    @test length(r.triangles)==length(m.triangles)+2
    @test r.rest_uv[end]==at
    @test r.positions[end]≈sample(m.positions)
    @test r.velocities[end]≈sample(m.velocities)
    @test r.positions[1:n]==m.positions && r.rest_uv[1:n]==m.rest_uv
    @test r.hinge_edges==O._extract_hinge_edges(r.triangles)
    @test sheet_area(r)≈sheet_area(m)
    @test all(iszero, r.rest_angles) && !any(r.pinned)
    @test !any(==(at), m.rest_uv)

    edge=V(0.018, 0)
    border=O.pin_mesh(base, edge)
    @test length(border.triangles)==length(m.triangles)+1
    @test border.rest_uv[end]≈edge
    @test sheet_area(border)≈sheet_area(m)
    snapped=O.pin_mesh(base, V(1e-8, 1e-8))
    @test snapped.positions==m.positions && snapped.positions!==m.positions
    @test_throws ArgumentError O.pin_mesh(base, V(-0.01, 0.05))
    @test_throws ArgumentError O.pin_mesh(base, V(0.018, 0.0003))

    e=firstindex(m.hinge_edges)
    a, b, _, _=m.hinge_edges[e]
    mid=(m.rest_uv[a]+m.rest_uv[b])/2
    m.crease_kinds[e]=MOUNTAIN
    m.rest_angles[e]=-0.37
    child=O.pin_mesh(base, mid)
    @test child.rest_uv[end]≈mid
    @test child.positions[end]≈(m.positions[a]+m.positions[b])/2
    @test child.velocities[end]≈(m.velocities[a]+m.velocities[b])/2
    @test length(child.triangles)==length(m.triangles)+2
    @test count(==(MOUNTAIN), child.crease_kinds)==2
    @test count(==(-0.37), child.rest_angles)==2
    @test all(k->child.crease_kinds[k]!=MOUNTAIN || n+1 in child.hinge_edges[k][1:2],
        eachindex(child.hinge_edges))
    @test_throws ArgumentError O.pin_mesh(base, mid+V(0.0002, 0))
end

@testitem "Material pins respect existing restraints, local flatness and the mesh limit" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    base=O.active(O.History())
    at=V(0.050, 0.0502)
    # Near an unmarked coplanar diagonal, recover a good four-face fan
    # instead of snapping the picked point or making a thin sliver.
    flat=O.pin_mesh(base, at)
    @test flat.rest_uv[end]==at
    @test count(t->length(flat.positions) in t, flat.triangles)==4
    @test O._min_altitude(flat)>=0.001
    @test sheet_area(flat)≈sheet_area(base.mesh)
    pin=O.Anchor(at, false, V[], true)
    fixed=O.advance(base, pin)
    @test fixed.mesh.pinned[end] && count(fixed.mesh.pinned)==1
    @test !any(O.advance(fixed, pin).mesh.pinned)
    later=O.pin_mesh(fixed, V(0.143, 0.157))
    @test count(later.pinned)==1 && !later.pinned[end]
    @test later.rest_uv[only(findall(later.pinned))]==at
    scored=O.advance(base, O.Score(V(0, 0.1), V(0.2, 0.1), VALLEY))
    clamped=O.advance(scored, O.Anchor(V(0.1, 0.03), true))
    extra=O.pin_mesh(clamped, V(0.087, 0.036))
    @test extra.pinned[end]
    @test extra.pinned==O.anchor_mask(extra, only(clamped.anchors))
    dense=create_rect_mesh(paper_spec(:square); nx = 11, ny = 14)
    full=O.BenchState(O.Score[], O.Anchor[], dense, false, 0, 0.0, nothing, false, true)
    test_at=sum(i->dense.rest_uv[i], first(dense.triangles))/3
    @test length(O.pin_mesh(full, test_at).positions)==181
    large=create_rect_mesh(paper_spec(:square); nx = 19, ny = 31)
    cap=O.BenchState(O.Score[], O.Anchor[], large, false, 0, 0.0, nothing, false, true)
    @test length(large.positions)==O.DENSE_LIMIT
    @test_throws ArgumentError O.pin_mesh(cap, at)
    @test O.pin_mesh(full, V(0, 0)).positions==dense.positions
end

@testitem "Exact point pins keep the intended site near an edge and can be refined again" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    pin(p) = O.Anchor(p, false, V[], true)
    b=O.active(O.History())
    p=V(0.018, 0.00065)
    @test_throws ArgumentError O.pin_mesh(b, p)
    fixed=O.advance(b, pin(p))
    @test only(fixed.anchors).at==p
    @test fixed.mesh.rest_uv[fixed.mesh.pinned]==[p]
    @test O.PIN_LOCAL_ALTITUDE<=O._min_altitude(fixed.mesh)<O.ADAPT_ALTITUDE
    @test sheet_area(fixed.mesh)≈sheet_area(b.mesh)
    refined=O.refine_sheet(
        fixed, V[]; quality = true, path = [V(0.131, 0.16)], radius = 0.026)
    @test length(refined.mesh.positions)>length(fixed.mesh.positions)
    @test refined.mesh.rest_uv[refined.mesh.pinned]==[p]
    q=V(0.066, 0.00017)
    next=O.advance(refined, pin(q))
    @test count(next.mesh.pinned)==2
    @test p in next.mesh.rest_uv[next.mesh.pinned]
    @test last(next.anchors).at[2]==0
    @test abs(last(next.anchors).at[1]-q[1])<1e-12
    @test O._min_altitude(next.mesh)>=O.PIN_LOCAL_ALTITUDE
    @test O.advance(next, pin(q)).mesh.pinned[1:length(refined.mesh.pinned)]==refined.mesh.pinned
end

@testitem "Projected pins retain material memory, replay the request and toggle only by identity" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    pin(p) = O.Anchor(p, false, V[], true)
    h=O.append_op(O.History(), O.Score(V(0, 0.1), V(0.2, 0.1), VALLEY))
    b=O.active(h)
    m=b.mesh
    e=findfirst(==(VALLEY), m.crease_kinds)
    i, j, _, _=m.hinge_edges[e]
    mid=(m.rest_uv[i]+m.rest_uv[j])/2
    p=mid+V(0, 0.00016)
    @test_throws ArgumentError O.pin_mesh(b, p)
    log=O.append_op(h, pin(p))
    state=O.active(log)
    anchor=only(state.anchors)
    @test anchor.at≈mid
    @test anchor.requested==p
    @test only(O.bench_info(state).anchors).at==Tuple(anchor.at)
    @test state.mesh.rest_uv[state.mesh.pinned]==[anchor.at]
    @test count(==(VALLEY), state.mesh.crease_kinds)==count(==(VALLEY), m.crease_kinds)+1
    @test O._min_altitude(state.mesh)>=O.PIN_LOCAL_ALTITUDE
    replay=O.read_history(O.JSON.parse(O.JSON.json(O.document(log))))
    @test O.active(replay).mesh.positions==state.mesh.positions
    @test O.active(replay).mesh.pinned==state.mesh.pinned
    @test isempty(O.active(O.append_op(replay, pin(p))).anchors)
    @test isempty(O.advance(state, O.Anchor(anchor.at, false)).anchors)
    @test_throws ArgumentError O.advance(state, pin(mid+V(0, 0.0002)))
    @test count(state.mesh.pinned)==1
    bent=deepcopy(b)
    for (v, (u, w)) in pairs(bent.mesh.rest_uv)
        bent.mesh.positions[v]=X(u, w, 0.2u*w)
        bent.mesh.velocities[v]=X(w, u, u*w)
    end
    child=O.advance(bent, pin(p)).mesh
    @test child.positions[end]≈(bent.mesh.positions[i]+bent.mesh.positions[j])/2
    @test child.velocities[end]≈(bent.mesh.velocities[i]+bent.mesh.velocities[j])/2
    @test child.positions[eachindex(m.positions)]==bent.mesh.positions
end

@testitem "Point pin fallback stays on the picked face and obeys distance and mesh limits" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    pin(p) = O.Anchor(p, false, V[], true)
    b=O.active(O.History())
    # Orthogonal projection here would make a sub-0.4 mm child.
    # The closest feasible site lies slightly farther along that edge.
    near=V(0.00029, 0.00026)
    clipped=O.advance(b, pin(near))
    @test length(clipped.mesh.positions)==length(b.mesh.positions)+1
    @test sum(abs2, only(clipped.anchors).at-near)<sum(abs2, near)
    @test O._min_altitude(clipped.mesh)≈O.PIN_LOCAL_ALTITUDE atol=1e-10
    p=V(0.00013, 0.00010)
    c=O.advance(b, pin(p))
    @test only(c.anchors).at==V(0, 0)
    @test c.mesh.rest_uv==b.mesh.rest_uv
    @test !any(O.advance(c, pin(p)).mesh.pinned)
    @test_throws ArgumentError O.advance(c, pin(0.8p))
    @test_throws ArgumentError O.advance(b, pin(V(-0.0001, 0.0)))
    stretched=deepcopy(b)
    stretched.mesh.positions .*= 11
    @test_throws ArgumentError O.advance(stretched, pin(p))
    full=create_rect_mesh(paper_spec(:square); nx = 19, ny = 31)
    sheet=O.BenchState(O.Score[], O.Anchor[], full, false, 0, 0.0, nothing, false, true)
    @test length(full.positions)==O.DENSE_LIMIT
    @test O.advance(sheet, pin(p)).mesh.pinned[1]
    @test_throws ArgumentError O.advance(sheet, pin(V(0.002, 0.0)))
end
