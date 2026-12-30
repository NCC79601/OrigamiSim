@testitem "Balanced stock resists a spurious twist during a straight lift" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    for paper in (:square, :a4), axis in 1:2, forward in (false, true)
        spec=paper_spec(paper)
        dim=V(spec.width, spec.height)
        a=Base.setindex(dim/2, forward ? 0.0 : dim[axis], axis)
        base=O.active(O.History(paper))
        grip=O.EdgeGrip(a, dim-a, 1.0, true)
        held=O.advance(base, grip)
        m=held.mesh
        @test m.rest_uv==base.mesh.rest_uv
        @test m.triangles!=base.mesh.triangles
        @test sheet_area(m)≈spec.width*spec.height rtol=0.001
        @test all(iszero, m.rest_angles)
        ridge=[x[3] for (p, x) in zip(m.rest_uv, m.positions) if p[axis]≈dim[axis]/2]
        @test length(ridge)>=7
        @test maximum(ridge)-minimum(ridge)<0.00005
        @test maximum(last, m.positions)<O.EDGE_CEILING+0.0001
        @test minimum(last, m.positions)>-0.0001
        w=O.ShellWork(m)
        gap=O.contact!(
            w.gradient, nothing, m.positions, w.contact, O.CONTACT_GAP, O.CONTACT_K)[3]
        @test gap>0.9O.CONTACT_GAP
        released=O.advance(held, O.Settle())
        @test maximum(p->maximum(abs, p), released.mesh.positions-base.mesh.positions)<0.00005
        @test isempty(O.imprints(released.mesh))
        start=Base.setindex(dim/2, 0.0, 3-axis)
        pressed=O.advance(held, O.Sweep([start, dim-start], true, true, true))
        @test length(O.imprints(pressed.mesh))==length(ridge)-1
        @test all(t->t.a[axis]≈dim[axis]/2 && t.b[axis]≈dim[axis]/2, O.imprints(pressed.mesh))
    end
end

@testitem "Edge tessellation respects existing geometry, restraints and replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    h=O.History()
    blank=O.active(h)
    at, target=V(0.1, 0.2), V(0.1, 0)
    legacy=O.EdgeGrip(at, target, 1.0)
    op=O.EdgeGrip(at, target, 1.0, true)
    old=O.append_op(h, legacy)
    @test O.active(old).mesh.triangles==blank.mesh.triangles
    @test !haskey(only(O.document(old).ops), :alternating)
    action=(; op = "edge", at, target, progress = 1.0, alternating = true)
    parse(x) = O.parse_command(JSON.json(x))
    @test_throws ArgumentError O.read_op(parse(merge(action, (; alternating = "true"))))
    _, preview, _=O.transition(h, parse((; type = "preview", op = action)))
    applied, s, _=O.transition(h, parse((; type = "commit", op = action)))
    @test s.mesh.positions==preview.mesh.positions
    @test only(O.document(applied).ops).alternating
    restored=O.read_history(parse(O.document(applied)))
    @test O.active(restored).mesh.positions==s.mesh.positions
    @test O.active(restored).mesh.triangles==s.mesh.triangles
    @test O.active(O.read_history(parse(O.document(old)))).mesh.positions==O.active(old).mesh.positions
    flipped=O.advance(blank, O.Flip())
    pinned=O.advance(flipped, O.Anchor(at, false))
    @test_throws ArgumentError O.advance(pinned, op)
    @test O.edge_mesh(pinned, op).positions==flipped.mesh.positions
    @test O.edge_mesh(pinned, op).pinned==pinned.mesh.pinned
    scored=O.advance(blank, O.Score(V(0, 0.1), V(0.2, 0.1), VALLEY))
    refined=O.advance(
        O.advance(O.advance(blank, O.PointGrip(V(0, 0), V(0.2, 0.2), 1.0)), O.Settle()),
        O.Unfold())
    @test length(refined.mesh.positions)>length(blank.mesh.positions)
    for state in (scored, refined, O.active(old))
        grid=O.edge_mesh(state, op)
        @test grid.triangles==state.mesh.triangles
        @test grid.positions==state.mesh.positions
        @test grid.rest_angles==state.mesh.rest_angles
        @test grid.positions!==state.mesh.positions
    end
end
