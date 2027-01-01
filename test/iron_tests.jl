@testitem "Single-finger support and stack pressure are transactional and replayable" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(x) = JSON.parse(JSON.json(x))
    h=O.History(:square)
    op=O.Iron([V(0.199, 0.199), V(0.180, 0.180)], 0.022)
    @test_throws ArgumentError O.advance(O.active(h), op)
    h=O.append_op(h, O.Anchor(V(0.05, 0.1), false, V[], true))
    h=O.append_op(h, O.Hold(V(0.2, 0.2), [zero(X)], true))
    path=[[X(-0.001, -0.001, 0.01)]]
    move=O.MoveHands(path, :feather, true)
    @test O.read_op(wire(O.record(move))).steady
    @test !O.read_op(wire(O.record(O.MoveHands(path, :feather)))).steady
    for bad in ((; steady = 1), (; touch = "light"), (; path = [[zero(X), zero(X)]]))
        @test_throws ArgumentError O.read_op(wire(merge(O.record(move), bad)))
    end
    h=O.append_op(h, move)
    b=O.active(h)
    saved=copy(b.mesh.positions)
    @test count(b.mesh.pinned)==1
    @test maximum(last, saved)>0.001
    @test_throws ArgumentError O.advance(b, O.Iron([V(0.23, 0)], 0.01))
    for bad in ((; radius = 0.081), (; path = []), (; path = fill(V(0, 0), 601)))
        @test_throws ArgumentError O.read_op(wire(merge(O.record(op), bad)))
    end
    partial=O.Iron(op.path, op.radius, true)
    @test O.read_op(wire(O.record(partial))).keep
    @test !haskey(O.record(op), :keep)
    @test !O.read_op(wire((; O.record(op)..., keep = false))).keep
    @test_throws ArgumentError O.read_op(wire((; O.record(op)..., keep = 1)))
    paused=O.append_op(h, partial)
    a=O.active(paused)
    @test a.grips==b.grips && a.anchors==b.anchors
    @test a.mesh.positions[a.mesh.pinned]==saved[b.mesh.pinned]
    @test maximum(last, a.mesh.positions)<maximum(last, saved)
    @test O._edge_strain_ok(a.mesh, O.ShellWork(a.mesh, a))
    @test O.active(O.read_history(wire(O.document(paused)))).mesh.positions==a.mesh.positions
    @test O.advance(a, partial).grips==b.grips
    @test isempty(O.advance(a, op).grips)
    h=O.append_op(h, op)
    c=O.active(h)
    @test b.mesh.positions==saved
    @test length(b.grips)==1
    @test isempty(c.grips) && c.anchors==b.anchors
    @test c.mesh.positions[c.mesh.pinned]==saved[b.mesh.pinned]
    @test maximum(last, c.mesh.positions)<0.001
    @test c.residual<=0.001
    @test c.gap==O.COMPACT_GAP<b.gap
    @test all(iszero, c.mesh.rest_angles)
    @test O._edge_strain_ok(c.mesh, O.ShellWork(c.mesh, c))
    replay=O.active(O.read_history(wire(O.document(h))))
    @test replay.mesh.positions==c.mesh.positions
    @test replay.gap==c.gap
end

@testitem "Pressure memory needs a local reaction and a bent hinge" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    x=[X(0, 0, 0), X(0.05, 0, 0), X(0, 0.05, 0), X(0, 0.05, 0.001)]
    m=(; positions = x, hinge_edges = [(1, 2, 3, 4)], pinned = falses(4),
        crease_kinds = [O.FLAT], rest_angles = [0.0])
    path=[O.PointUV(0.025, 0)]
    loaded=trues(4)
    O._iron_memory!(m, path, 0.03, falses(4))
    O._iron_memory!(m, [O.PointUV(0, 0.05)], 0.01, loaded)
    @test only(m.crease_kinds)==O.FLAT
    x[4]=X(0, 0.05, 0.01)
    O._iron_memory!(m, path, 0.03, loaded; seated = true)
    @test only(m.crease_kinds)==O.FLAT
    x[4]=X(0, 0.05, 0.001)
    O._iron_memory!(m, path, 0.03, loaded; seated = true)
    @test only(m.crease_kinds)==O.PRESSED
    @test only(m.rest_angles)≈O.dihedral_angle(x...)
    x[4]=X(0, -0.05, 0)
    O._iron_memory!(m, path, 0.03, loaded)
    @test iszero(only(m.rest_angles))
end

@testitem "Compressed contact and closing hinges have consistent gradients" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    const gap=O.COMPACT_GAP
    const data=O.ContactData([(2, 3, 4)], NTuple{2, Int}[])
    const hinges=(; hinge_edges = [(1, 2, 3, 4)])
    contact(g, H, x) = first(O.contact!(
        g, H, x, data, gap, O.CONTACT_K, nothing, nothing, true))
    closure(g, H, x) = O._hinge_barrier!(g, H, x, hinges)
    function verify(f, x, i)
        g=zero(x)
        H=zeros(12, 12)
        E=f(g, H, x)
        @test E>0
        @test norm(sum(g))<1e-11
        @test isapprox(H, H')
        @test eigmin(Symmetric(H)) >= -1e-8
        @test f(nothing, nothing, [v+X(0.01, -0.02, 0.03) for v in x])≈E
        h=1e-9
        step=zero(x)
        step[i]=X(0, 0, h)
        diff=(f(nothing, nothing, x+step)-f(nothing, nothing, x-step))/(2h)
        @test isapprox(diff, g[i][3]; rtol = 1e-5)
        @test (@allocated f(g, H, x))==0
    end
    x=[X(0.01, 0.01, gap/2), X(0, 0, 0), X(0.05, 0, 0), X(0, 0.05, 0)]
    verify(contact, x, 1)
    x[1]=X(0.01, 0.01, 2gap)
    @test iszero(contact(nothing, nothing, x))
    x[1]=x[2]
    @test isinf(contact(nothing, nothing, x))
    for s in (-1, 1)
        local x=[X(0, 0, 0), X(0.05, 0, 0), X(0, 0.05, 0), X(0, 0.05, s*0.0005)]
        verify(closure, x, 4)
        x[4]=X(0, 0.05, s*0.00001)
        @test isinf(closure(nothing, nothing, x))
    end
end
