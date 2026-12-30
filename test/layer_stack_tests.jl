@testitem "A wide accordion closes atomically in material order" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    a, b, c=V(0.018, 0.097), V(0.115, 0.15), V(0.155, 0.2)
    points=[a, b, c]
    h=O.History(:a4)
    h=O.append_op(h, O.Score(V(0.07, 0), V(0.07, 0.297), VALLEY))
    h=O.append_op(h, O.Score(V(0.14, 0), V(0.14, 0.297), MOUNTAIN))
    @test_throws ArgumentError O.apply_bonds(O.active(h), points)
    h=O.append_op(h, O.Anchor(a, true))
    h=O.append_op(h, O.SetAngle(V(0.07, 0), V(0.07, 0.297), deg2rad(110)))
    h=O.append_op(h, O.SetAngle(V(0.14, 0), V(0.14, 0.297), deg2rad(-110)))
    state=O.active(h)
    m=state.mesh
    initial=copy(m.positions)
    @test maximum(last, initial)>0.06
    @test_throws ArgumentError O.apply_bond(state, a, b)
    @test_throws ArgumentError O.apply_bonds(state, [a])
    @test_throws ArgumentError O.apply_bonds(state, [a, V(0.05, 0.14), b])
    @test_throws ArgumentError O.apply_bonds(state, [a, c])
    @test_throws ArgumentError O.apply_bonds(state, [a, V(0.07, 0.15)])
    motion=O.Motion(initial)
    wire(x) = JSON.parse(JSON.json(x))
    cmd=(; type = "commit", op = (; op = "merge", points))
    next, joined, preview=O.transition(h, wire(cmd), motion)
    @test !preview && next.cursor==h.cursor+1
    @test joined.gap==O.SEATED_GAP
    @test last(O.document(next).ops)==(; op = "merge", points = map(Tuple, points))
    closed, pairs=joined.mesh, joined.bonds
    @test length(pairs)==2
    @test Set((p.a, p.b) for p in pairs)==Set([(a, b), (b, c)])
    @test motion.used>1
    @test motion.frames[1]==initial
    @test m.positions==initial
    @test isempty(state.bonds)
    @test closed.positions[m.pinned]==initial[m.pinned]
    @test closed.rest_angles==m.rest_angles
    @test closed.crease_kinds==m.crease_kinds
    @test maximum(last, closed.positions)<0.001
    @test all(i->motion.frames[i][m.pinned]==initial[m.pinned], 1:motion.used)
    work=O.ShellWork(closed, pairs, O.SEATED_GAP)
    @test O._edge_strain_ok(closed, work)
    @test O.contact!(
        nothing, nothing, closed.positions, work.contact, O.SEATED_GAP, O.CONTACT_K)[3]>0.00005
    @test maximum(s->O._normsq(O._bond_delta(closed.positions, s)), work.bonds.samples)<0.0005^2
    reversed, other=O.apply_bonds(state, [c, a, b])
    @test reversed.positions==closed.positions
    @test [t.samples for t in pairs]==[t.samples for t in other]
    @test points==[a, b, c]

    undone, before, _=O.transition(next, wire((; type = "undo")))
    @test before.mesh.positions==initial && isempty(before.bonds)
    replay=O.read_history(wire(O.document(undone)))
    _, again, _=O.transition(replay, wire((; type = "redo")))
    @test again.mesh.positions==closed.positions
    @test [t.samples for t in again.bonds]==[t.samples for t in pairs]
    @test_throws ArgumentError O.transition(h, wire((; type = "preview", cmd.op)))
    for bad in ((; op = "merge", points = [a]), (; op = "merge", points = [a, a]),
        (; op = "merge", points, a, b),
        (; op = "merge", points = [V(i/100, 0.1) for i in 1:9]))
        @test_throws ArgumentError O.read_op(wire(bad))
    end

    # A refined grip rebuilds every stitch from material UVs.
    pulled=O.advance(joined, O.Pull(c, [O.Offset3(0, 0, 0.01)], true))
    @test length(pulled.mesh.positions)>length(closed.positions)
    stitches=O.bond_work(pulled.mesh, pulled.bonds).samples
    @test maximum(s->O._normsq(O._bond_delta(pulled.mesh.positions, s)), stitches)<0.0005^2

    # An existing pair is retained when a third layer joins it. Splitting
    # that pair leaves the other one in force without moving any nodes.
    firststate=O.advance(state, O.MergeFaces([a, b]))
    @test_throws ArgumentError O.apply_bonds(firststate, [b, a])
    extended=O.advance(firststate, O.MergeFaces([b, c, a]))
    @test length(extended.bonds)==2
    @test first(extended.bonds)===only(firststate.bonds)
    split=O.advance(extended, O.FacePair(b, a, true))
    @test only(split.bonds)===last(extended.bonds)
    @test split.mesh.positions==extended.mesh.positions
    @test length(firststate.bonds)==1
    @test split.gap==O.SEATED_GAP

    # Failure after attempting to move a fixed assembly must publish no
    # partial selection, pose, plastic memory or animation.
    locked=O.advance(firststate, O.Anchor(c, true))
    locked=O.advance(locked, O.Anchor(b, true))
    previous=copy(locked.mesh.positions)
    failed=O.Motion(previous)
    @test_throws ArgumentError O.apply_bonds(locked, points, failed)
    @test locked.mesh.positions==previous
    @test failed.used==0
    @test length(locked.bonds)==1
end

@testitem "Closing an upright flap with a pin preserves its memory" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    p, q=V(0.1, 0), V(0.1, 0.2)
    points=[V(0.03, 0.13), V(0.155, 0.15)]
    b=O.active(O.History())
    b=O.advance(b, O.Score(p, q, VALLEY))
    b=O.advance(b, O.Anchor(last(points), true))
    for angle in (5, 90, 145)
        open=O.advance(b, O.SetAngle(p, q, deg2rad(angle)))
        m, bonds=O.apply_bonds(open, points)
        @test length(bonds)==1
        @test maximum(last, m.positions)<0.0005
        @test m.positions[m.pinned]==open.mesh.positions[m.pinned]
        @test m.rest_angles==open.mesh.rest_angles
        @test O._edge_strain_ok(m, O.ShellWork(m, bonds, O.SEATED_GAP))
    end
end
