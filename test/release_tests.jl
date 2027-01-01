@testitem "Releasing a loaded patch drops the hands without crushing short edges" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const V=O.PointUV
    b=O.active(O.History(:square))
    b=O.advance(b, O.MeshLine(V(0.02, 0.101), V(0.18, 0.101)))
    m=deepcopy(b.mesh)
    # A short row of edges between two almost parallel paths carries
    # incompatible bend memory. The usual free solve overstretches it.
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        if norm((m.rest_uv[i]+m.rest_uv[j])/2-V(0.1, 0.08))<0.06
            m.rest_angles[e]=2.8
            m.crease_kinds[e]=O.PRESSED
        end
    end
    w=O.ShellWork(m, b; gap = O.COMPACT_GAP)
    held=O._gripped(O.bench_result(b, m, w), [V(0.2, 0.2)])
    old=deepcopy(m)
    O.minimize!(old.positions, w, O.GrabState(), 96)
    @test !O._edge_strain_ok(old, w)
    start=copy(m.positions)
    motion=O.Motion(start)
    O.sample_motion!(motion, start)
    c=O.advance(held, O.Settle(), motion)
    @test isempty(c.grips)
    @test c.mesh.rest_angles==m.rest_angles
    @test c.mesh.crease_kinds==m.crease_kinds
    @test m.positions==start
    @test length(held.grips)==1
    @test motion.used>=1 && first(motion.frames)==start
    for i in 1:motion.used
        copyto!(old.positions, motion.frames[i])
        @test O._edge_strain_ok(old, w)
    end
    @test O._edge_strain_ok(c.mesh, w)
    elastic(x) = first(O.shell_terms!(nothing, nothing, x, w, O.GrabState(), Inf))
    @test elastic(c.mesh.positions)<elastic(start)
    @test O.advance(held, O.LetGo(nothing)).mesh.positions==c.mesh.positions
    d=O.advance(c, O.Settle())
    @test O._edge_strain_ok(d.mesh, w)
    @test elastic(d.mesh.positions)<=elastic(c.mesh.positions)
end
