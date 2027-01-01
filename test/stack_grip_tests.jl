@testitem "Stack grip samples contact locally and can turn without axial torque" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    # The two adjacent layers have the same winding. A second, more
    # distant triangle on one side must not receive a duplicate tether.
    uv=V[V(0.02, 0.02), V(0, 0), V(0.1, 0), V(0, 0.1)]
    verts=X[X(p[1], p[2], 0.0) for p in uv]
    x=[verts; [v+X(0, 0, h) for h in (-0.0003, 0.0005, 0.0008) for v in verts[2:4]]]
    m=(; positions = x, rest_uv = [uv; [v+V(0.12i, 0.0) for i in 1:3 for v in uv[2:4]]],
        triangles = [(1, 2, 3), (1, 3, 4), (1, 4, 2), (5, 6, 7), (8, 9, 10), (11, 12, 13)], pinned = falses(length(x)))
    w=(; contact = (; edges = NTuple{2, Int}[]))
    grip=O._stack_grip(m, w, [1], O.GrabState[])
    picked=filter(t->t.nodes[1]==1, grip.ties)
    @test length(picked)==2
    @test issetequal([t.nodes[2] for t in picked], [5, 8])
    @test all(t->t.capped, grip.ties)
    @test O.springs!(nothing, nothing, x, grip)==0
    @test all(t->t.nodes[1]!=1, O._stack_grip(m, w, [3, 4], O.GrabState[]).ties)
    m.pinned[2]=true
    supported=O._stack_grip(m, w, [1], O.GrabState[])
    @test count(t->!t.capped, supported.ties)==3
    @test O.springs!(nothing, nothing, x, supported)==0
    y=copy(x)
    y[5]+=X(0.001, 0, 0)
    @test O.springs!(nothing, nothing, y, supported)>O.springs!(nothing, nothing, y, grip)
    z=copy(x)
    z[1]+=X(0.03, 0, 0)
    g=fill(zero(X), length(z))
    O._pad_energy!(g, nothing, z, picked)
    @test 0<norm(g[1])<=0.2
end

@testitem "Temporary grip energy is objective, differentiable and allocation free" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    x=X[zero(X), X(0.103, 0, 0), X(0.103, 0.096, 0), X(0.045, 0.02, 0.002)]
    ties=[O.PadTether((4, 1, 2, 3), (1.0, -0.5, -0.3, -0.2), 0.0005, 100.0, true),
        O.PadTether((4, 2, 2, 2), (1.0, -1.0, 0.0, 0.0), 0.06, 250.0, false)]
    load=O.StackGrip(O.GrabState[], ties, [(1, 2), (2, 3)], V[zero(V), V(0.1, 0), V(0.1, 0.1)])
    energy(y) = O.springs!(nothing, nothing, y, load)
    g=fill(zero(X), 4)
    H=zeros(12, 12)
    cost=O.springs!(g, H, x, load)
    @test 0<cost≈energy(x)
    @test cost≈energy([X(c, a, b)+X(0.21, -0.09, 0.13) for (a, b, c) in x])
    @test norm(sum(g))<1e-12
    @test H≈transpose(H)
    @test minimum(eigvals(Symmetric(H)))>=-1.e-10
    for i in 1:4, j in 1:3

        y=copy(x)
        d=Base.setindex(zero(X), 1e-8, j)
        y[i]+=d
        plus=energy(y)
        y[i]-=2d
        @test (plus-energy(y))/2e-8≈g[i][j] atol=1e-7
    end
    y=copy(x)
    y[2]=X(0.106, 0, 0)
    @test energy(y)==Inf
    function allocated(g, H, x, load)
        O.springs!(g, H, x, load)
        return @allocated O.springs!(g, H, x, load)
    end
    @test allocated(g, H, x, load)==0
end

@testitem "Stack grip is optional and releases all temporary contacts after replay" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(t) = JSON.parse(JSON.json(t))
    z=[0.001, 0.0, 0.002]
    args=(; op = "move", path = [[z, z]], swept = true, glide = true, forceOnly = true)
    @test !O.read_op(wire(args)).stack_grip
    @test !haskey(O.record(O.read_op(wire(args))), :stackGrip)
    input=merge(args, (; stackGrip = true))
    op=O.read_op(wire(input))
    @test op.stack_grip
    @test wire(O.record(op))==wire(input)
    for bad in ((; path = [[z]]), (; swept = false), (; glide = false),
        (; forceOnly = false), (; stackGrip = 1))
        @test_throws ArgumentError O.read_op(wire(merge(input, bad)))
    end
    h=O.append_op(O.History(:square), O.CarrySheet(0.03))
    h=O.append_op(h, O.Hold(V(0, 0), [zero(X)], true))
    h=O.append_op(h, O.Hold(V(0.2, 0.2), [zero(X)], true))
    old=O.active(h)
    saved=copy(old.mesh.positions)
    moved=O.append_op(h, op)
    result=O.active(moved)
    @test isempty(result.bonds) && isempty(result.anchors)
    @test old.mesh.positions==saved
    @test result.mesh.positions!=saved
    @test result.mesh.rest_angles==old.mesh.rest_angles
    @test result.grips==old.grips
    @test O.active(O.read_history(wire(O.document(moved)))).mesh.positions==result.mesh.positions
end
