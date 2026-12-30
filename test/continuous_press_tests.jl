@testitem "Opposite edge grips cross previously pressed junctions" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    folds=(
        (O.PointGrip(V(0, 0), V(0.2, 0.2), 1.0), V(0.002, 0.198), V(0.198, 0.002)),
        (O.PointGrip(V(0, 0.2), V(0.2, 0), 1.0), V(0.002, 0.002), V(0.198, 0.198)),
        (O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true), V(0.002, 0.1), V(0.198, 0.1))
    )
    for order in ((1, 2, 3), (1, 3, 2), (2, 1, 3), (2, 3, 1), (3, 1, 2), (3, 2, 1))
        b=O.active(O.History())
        for k in order
            grip, start, stop=folds[k]
            b=O.advance(b, grip)
            b=O.advance(b, O.Sweep([start, stop], true, true, true))
            b=O.advance(b, O.Unfold(true))
        end
        for side in (0.0, 0.2)
            m=deepcopy(b.mesh)
            work=O.ShellWork(m)
            stiffness=copy(work.p.mem_stiffness)
            compliance=copy(work.p.mem_compliance)
            O.edge_grip!(m, work, V(side, 0.1), V(0.2-side, 0.1), 1.0; spread = true)
            @test work.p.mem_stiffness==stiffness && work.p.mem_compliance==compliance
            @test O._edge_strain_ok(m, work)
            @test m.rest_angles==b.mesh.rest_angles && !any(b.mesh.pinned)
            for (i, p) in pairs(m.rest_uv)
                p[1]==side || continue
                j=O.bench_node(m, V(0.2-side, p[2]))
                @test sum(abs2, m.positions[i]-m.positions[j])<0.002^2
            end
        end
        held=O.advance(b, O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 1.0, true))
        split=O.Sweep([V(0.1, 0.0), V(0.1, 0.05), V(0.1, 0.15), V(0.1, 0.2)],
            false, true, true, true, [2])
        partial=O.advance(held, split)
        @test partial.held==held.held
        @test length(O.imprints(partial.mesh))>length(O.imprints(b.mesh))
        done=O.advance(partial, O.Sweep(
            [V(0.1, 0.044), V(0.1, 0.151)], false, true, true, true, Int[]))
        @test isnothing(done.held)
        @test length(O.imprints(done.mesh))>length(O.imprints(partial.mesh))
        @test length(O.bench_info(O.advance(done, O.Unfold(true))).panels)==8
    end
end

@testitem "Held strokes preserve gaps, release on completion and round-trip" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    wire(x) = JSON.parse(JSON.json(x))
    stroke=(; op = "sweep", path = [[0.1, 0], [0.1, 0.04], [0.1, 0.16], [0.1, 0.2]],
        breaks = [2], autoRelease = true, directional = true, refine = true)
    op=O.read_op(wire(stroke))
    @test op.auto_release && !op.release && op.breaks==[2]
    legacy=O.record(O.Sweep([V(0.1, 0)], true))
    @test !haskey(legacy, :breaks) && !haskey(legacy, :autoRelease)
    for invalid in ((; release = true), (; autoRelease = 1), (; breaks = "2"),
        (; breaks = [false]), (; breaks = [0]), (; breaks = [4]),
        (; breaks = [1, 1]), (; breaks = [2, 1]), (; breaks = [1, 2, 3, 4]))
        @test_throws ArgumentError O.read_op(wire(merge(stroke, invalid)))
    end
    start=O.History()
    @test_throws ArgumentError O.append_op(start, op)
    hand=O.append_op(start, O.EdgeGrip(V(0, 0.1), V(0.2, 0.1), 1.0, true))
    same, trial, preview=O.transition(hand, wire((; type = "preview", op = stroke)))
    @test same===hand && preview && isempty(O.imprints(O.active(hand).mesh))
    @test !isnothing(trial.held)
    marks=O.imprints(trial.mesh)
    @test isempty(O.ridge(O.active(start)))
    @test length(O.ridge(trial))==6 && count(s->s.pressed, O.ridge(trial))==4
    @test !O.has_pressure(2.9, -2.84) && !O.has_pressure(2.9, 0.32)
    @test any(s->s.a[2]<0.05, marks) && any(s->s.a[2]>0.15, marks)
    @test all(s->abs((s.a[2]+s.b[2])/2-0.1)>0.035, marks)
    partial=O.append_op(hand, op)
    @test_throws ArgumentError O.append_op(partial, O.Resume())
    restored=O.read_history(wire(O.document(partial)))
    @test O.active(restored).mesh.positions==trial.mesh.positions
    @test O.active(restored).mesh.rest_angles==trial.mesh.rest_angles
    @test !isnothing(O.active(restored).held)
    bridge=O.Sweep([V(0.1, 0.04), V(0.1, 0.16)], false, true, true, true, Int[])
    finished=O.append_op(restored, bridge)
    @test isnothing(O.active(finished).held)
    resumed=O.append_op(finished, O.Resume())
    @test O.active(resumed).held==trial.held
    @test all(s->s.pressed, O.bench_info(O.active(resumed)).ridge)
    @test O.active(resumed).mesh.rest_angles==O.active(finished).mesh.rest_angles
    @test O.active(O.read_history(wire(O.document(resumed)))).mesh.positions==O.active(resumed).mesh.positions
end
