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
