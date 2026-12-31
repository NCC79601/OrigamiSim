@testitem "Material turns split the hit cells and remain editable as a shell" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    encode(o) = JSON.parse(JSON.json(o))
    form=(; op = "turn", a = (0.0, 0.1), b = (0.2, 0.1),
        points = [(0.08, 0.17)], angle = Float64(pi), scope = "flap")
    readop(o) = O.read_op(encode(o))
    t=readop(form)
    h=O.History()
    @test O.can_turn(O.active(h))
    @test readop(O.record(t)).points==t.points
    for fields in ((; scope = "auto"), (; angle = 0.0),
        (; angle = 4.0), (; inside = true, angle = 1.0),
        (; scope = "sheet", inside = true), (; match = 1), (; points = []), (;
        points = [(0.1, 0.15), (0.1, 0.15)]))
        @test_throws ArgumentError readop(merge(form, fields))
    end
    for fields in ((; a = form.b), (; points = [(0.31, 0.18)]), (; inside = true),
        (; points = [(0.0, 0.1)]), (; points = [(0.1, 0.15), (0.1, 0.02)]), (;
        a = (0, 0), b = (0.2, 0)))
        @test_throws ArgumentError O.append_op(h, readop(merge(form, fields)))
    end
    h1=O.append_op(h, t)
    b=O.active(h1)
    @test length(b.layout.cells)==2
    @test O._turn_safe(b.mesh)
    @test O.sheet_area(b.mesh)≈0.04 rtol=1e-4
    @test O._turn_hit(b.layout, V(0.0, 0.2))≈X(0, 0, 0) atol=1e-12
    @test O._turn_hit(b.layout, V(0.18, 0.01))≈X(0.18, 0.01, 0.0)
    @test length(O.bench_info(b).panels)==2
    @test O.bench_info(b).guided
    @test any(==(O.PRESSED), b.mesh.crease_kinds)
    @test isempty(O.active(h).scores)
    @test !O.active(h).moved
    prior=copy(b.mesh.positions)
    match=merge(form, (; a = (0.0, 0.0), b = (0.2, 0.0), match = true, scope = "stack"))
    h2=O.append_op(h1, readop(match))
    c=O.active(h2)
    @test length(c.layout.cells)==4
    @test O._turn_safe(c.mesh)
    @test all(x->x[1]>0.1-1e-8, c.layout.x)
    @test O._turn_hit(c.layout, V(0.0, 0.2))≈X(0.2, 0, 0) atol=1e-12
    @test O.bench_info(c).guided
    @test O.active(O.read_history(encode(O.document(h2)))).mesh.positions==c.mesh.positions
    undo, _, _=O.transition(h2, encode((; type = "undo")))
    @test O.active(undo)===b
    redo, _, _=O.transition(undo, encode((; type = "redo")))
    @test O.active(redo)===c
    @test prior==b.mesh.positions
    a=O.Anchor(V(0, 0), false)
    fixed=O.advance(c, a)
    @test !O.can_turn(fixed)
    @test_throws ArgumentError O.advance(fixed, t)
    @test !O.can_turn(O.advance(O.active(h), a))
    @test O.advance(c, O.Pull(V(0.2, 0.2), [X(0.0, 0.0, 0.001)])).moved
    partial=readop(merge(form, (; angle = -pi/2)))
    raised=O.advance(O.active(h), partial)
    @test maximum(last, raised.mesh.positions)>0.095
    @test minimum(last, raised.mesh.positions)>=0
    @test_throws ArgumentError O.advance(raised, t)

    # Opposite faces of a folded edge can be tucked together.
    tuck=readop(merge(match, (; scope = "flap", inside = true)))
    pocket=O.advance(b, tuck)
    @test O._turn_safe(pocket.mesh)
    @test length(pocket.layout.cells)==4
    orient=readop((;
        op = "turn", a = (0.1, 0.1), b = form.b, angle = pi/3, scope = "sheet"))
    upright=O.advance(pocket, orient)
    @test O._turn_safe(upright.mesh)
    @test upright.mesh.rest_uv==pocket.mesh.rest_uv
    @test upright.mesh.rest_angles==pocket.mesh.rest_angles
    @test maximum(last, upright.mesh.positions)>0.08
    for (i, j) in O.ContactData(upright.mesh).edges
        @test sum(abs2, upright.mesh.positions[i]-upright.mesh.positions[j]) ≈
              sum(abs2, pocket.mesh.positions[i]-pocket.mesh.positions[j])
    end
    back=O.advance(b, readop(merge(form, (; scope = "sheet"))))
    @test all(n->n[3]>0.999, back.layout.normals)
    @test back.layout.cells==reverse(b.layout.cells)
    rect=O.advance(O.active(O.History(:a4)),
        readop(merge(form, (; a = (0.0, 0.08), b = (0.21, 0.15), angle = 1.2))))
    @test O.stock(rect.mesh)==:a4
    @test O.sheet_area(rect.mesh)≈0.21*0.297 rtol=1e-4
end

@testitem "Nested turns preserve a material disk and reject crossed triangles" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    o=V(0.1, 0.1)
    a, b=V(0, 0.2), V(0.2, 0.0)
    turn(u, v, w, s, inside = false) = O.Turn(u, v, [w], s*pi, :flap, false, inside)
    initial=O.active(O.History())
    state=O.advance(initial, turn(a, b, V(0.0, 0.0), -1))
    left=O.advance(state, turn(o, V(0.1, 0.2), a, 1, true))
    base=O.advance(left, turn(o, V(0.2, 0.1), b, 1, true))
    @test length(base.layout.cells)==6
    # Fold a connected pair, leaving the opposite layers in place.
    p=V(0.1, 0.1+0.1*(2-sqrt(2.0)))
    next=O.advance(base, turn(p, V(0.2, 0.2), V(0.1, 0.2), 1, true))
    @test O._turn_safe(next.mesh)
    @test length(next.layout.cells)==8
    @test O._turn_hit(next.layout, V(0, 0.1))≈O._turn_hit(base.layout, V(0, 0.1))
    for sheet in (state, left, base, next)
        m=sheet.mesh
        @test length(m.positions)-length(O.ContactData(m).edges)+length(m.triangles)==1
        @test sum(O._cross2(m.rest_uv[j]-m.rest_uv[i], m.rest_uv[k]-m.rest_uv[i])/2
        for (i, j, k) in m.triangles)≈0.04
        @test O.sheet_area(m)≈0.04 rtol=1e-3
        @test O.hinge_safe(m.positions, m.positions, m.hinge_edges)
        @test O._min_altitude(m)>0.0001
    end
    x, y, z=zero(X), X(1.0, 0.0, 0.0), X(0.0, 1.0, 0.0)
    @test O._pierces(X(0.2, 0.2, -1), X(0.2, 0.2, 1), x, y, z)
    @test !O._pierces(X(0.5, 0.9, -1), X(0.5, 0.9, 1), x, y, z)
    @test !O._pierces(X(0.5, 0.2, -1), X(0.5, 0.2, -0.5), x, y, z)
    bad=deepcopy(base.mesh)
    bad.positions[1]+=X(1.0, 0.0, 0.0)
    @test !O._turn_safe(bad)
end
