@testitem "Connecting two stacks chooses their physically adjacent faces" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    # A four-panel accordion. A is fixed to the table. After merging A-B
    # and C-D the only valid way to join A to D is across B-C.
    width=0.21/4
    points=[V((i-0.5)*width, 0.123) for i in 1:4]
    a, b, c, d=points
    endpoints(i) = (V(i*width, 0), V(i*width, 0.297))
    function accordion()
        h=O.History(:a4)
        for i in 1:3
            h=O.append_op(h, O.Score(endpoints(i)..., isodd(i) ? VALLEY : MOUNTAIN))
        end
        h=O.append_op(h, O.Anchor(a, true))
        for i in 1:3
            h=O.append_op(h, O.SetAngle(endpoints(i)..., deg2rad(isodd(i) ? 150 : -150)))
        end
        return O.append_op(h, O.MergeFaces([a, b]))
    end
    history=accordion()
    partial=O.active(history)
    @test_throws ArgumentError O.apply_bonds(partial, [a, d]; stack = true)
    @test_throws ArgumentError O.split_bonds(partial, [c])
    @test_throws ArgumentError O.split_bonds(partial, [a, c])
    @test_throws ArgumentError O.split_bonds(partial, [a, V(0.014, 0.091)])
    @test_throws ArgumentError O.split_bonds(partial, V[])
    @test_throws ArgumentError O.split_bonds(partial, [V(width, 0.09)])
    @test length(partial.bonds)==1
    h=O.append_op(history, O.MergeFaces([c, d]))
    before=O.active(h)
    fixed=before.mesh.pinned
    initial=copy(before.mesh.positions)
    @test length(before.bonds)==2
    @test_throws ArgumentError O.apply_bonds(before, [a, d])
    @test_throws ArgumentError O.apply_bonds(before, [a, b]; stack = true)
    cells=O._bond_cells(before)
    by_uv=sort(cells; by = cell->Tuple(sum(cell)/length(cell)))
    @test O.bond_groups(before, reverse(cells))==[by_uv[1:2], by_uv[3:4]]
    @test O.bond_groups(partial, cells)==[by_uv[1:2]]
    @test O.bench_info(before).stacks==[by_uv[1:2], by_uv[3:4]]
    # A new crease may split a bonded panel into subfaces after registration.
    # Both still belong to their original component, even if neither of
    # the old witness UVs is in the upper half.
    lower=[V(0, 0), V(width, 0), V(width, 0.14), V(0, 0.14)]
    upper=[V(0, 0.14), V(width, 0.14), V(width, 0.297), V(0, 0.297)]
    divided=[upper, by_uv[3], lower, by_uv[4], by_uv[2]]
    @test O.bond_groups(before, divided)==[[lower, upper, by_uv[2]], by_uv[3:4]]
    @test isempty(O.bond_groups(O.active(O.History(:a4)), cells))
    wire(x) = JSON.parse(JSON.json(x))
    command=(; type = "commit", op = (; op = "merge", points = [a, d], stack = true))
    full, joined, _=O.transition(h, wire(command))
    @test last(O.document(full).ops).stack
    @test O.bond_groups(joined, cells)==[by_uv]
    merged, bonds=joined.mesh, joined.bonds
    @test length(bonds)==3
    @test O._bond_matches(last(bonds), b, c)
    @test !O._bond_matches(last(bonds), a, d)
    @test merged.positions[fixed]==initial[fixed]
    @test merged.rest_angles==before.mesh.rest_angles
    @test before.mesh.positions==initial
    @test bonds[1:2]==before.bonds
    other, reverse_bonds=O.apply_bonds(before, [d, a]; stack = true)
    @test other.positions==merged.positions
    @test last(reverse_bonds).samples==last(bonds).samples

    # A crease joining the two separate stacks can move. A crease
    # inside an existing attachment requires an explicit split.
    protected=O.SetAngle(endpoints(1)..., deg2rad(87), true)
    @test_throws ArgumentError O.turn_crease(before, protected, nothing; stack = true)
    turn=O.SetAngle(endpoints(2)..., deg2rad(-87), true)
    motion=O.Motion(initial)
    after=O.advance(before, turn, motion)
    @test O.record(turn).stack
    edges=O.resolve_run(after.mesh, turn)
    @test O.crease_info(after.mesh, edges).angle≈turn.angle atol=deg2rad(1)
    @test motion.used>1
    @test after.mesh.positions[fixed]==initial[fixed]
    @test after.mesh.pinned==fixed
    @test before.mesh.positions==initial
    @test after.bonds===before.bonds
    @test O._bonds_closed(after.mesh, O.bond_work(after.mesh, after.bonds))
    @test O._edge_strain_ok(after.mesh, O.ShellWork(after.mesh, after))
    @test all(i->i in edges || after.mesh.rest_angles[i]==before.mesh.rest_angles[i],
        eachindex(after.mesh.rest_angles))

    detached=O.append_op(full, O.SplitFaces([b], false))
    @test O.active(detached).bonds==[bonds[2]]
    @test O.active(detached).mesh.positions==merged.positions
    replay=O.read_history(wire(O.document(detached)))
    @test only(O.active(replay).bonds).samples==bonds[2].samples
    @test O.active(replay).mesh.positions==merged.positions
    group_split=(; type = "commit", op = (; op = "split", points = [a], group = true))
    cleared, split, _=O.transition(full, wire(group_split))
    @test isempty(split.bonds)
    @test last(O.document(cleared).ops).group
    @test O.split_bonds(joined, [b])==[bonds[2]]
    @test O.split_bonds(joined, [V(0.066, 0.25)])==[bonds[2]]
    @test O.split_bonds(joined, [a, d])==[bonds[3]]
    @test isempty(O.split_bonds(joined, [a]; group = true))
    @test O.split_bonds(before, [b]; group = true)==[before.bonds[2]]
    @test length(joined.bonds)==3
end
