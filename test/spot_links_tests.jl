@testitem "Local layer links are independent of triangulation and split by site, face or component" tags=[:unit] begin
    using LinearAlgebra, JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    # A nearly closed four-ply accordion. Tiny positive slopes separate
    # the faces while leaving the same projection on each panel.
    function stack(n = 4)
        width=0.2/n
        h=O.History(:square)
        for i in 1:(n - 1)
            h=O.append_op(h, O.Score(V(width*i, 0), V(width*i, 0.2), isodd(i) ? VALLEY :
                                                                     MOUNTAIN))
        end
        b=O.active(h)
        m=deepcopy(b.mesh)
        for (i, (u, v)) in pairs(m.rest_uv)
            m.positions[i]=X(width-abs(mod(u, 2width)-width), v, 0.02+0.004u)
        end
        return O.bench_result(b, m, O.ShellWork(m, b))
    end
    flat=O.active(O.append_op(O.History(:square), O.Score(V(0.1, 0), V(0.1, 0.2), VALLEY)))
    @test_throws ArgumentError O.advance(flat, O.MergeFaces(
        [
            V(0.0996, 0.083), V(0.1004, 0.083)], true, true))
    # A grazing third face can block just the middle of the segment.
    tri=[X(0.0, 0.0, 0.0), X(0.0, 0.0002, 0.0), X(0.0, 0.0, 0.0002)]
    @test O._spot_overlap(
        tri, (1, 2, 3), X(0.0, -0.0002, 0.0001), X(0.0, 0.0004, 0.0001), 1e-6)
    @test !O._spot_overlap(
        tri, (1, 2, 3), X(0.0, -0.0002, 0.0003), X(0.0, 0.0004, 0.0003), 1e-6)
    b=stack()
    cell=O._bond_cells(b)
    at(y) = [V(x, y) for x in (0.025, 0.075, 0.125, 0.175)]
    p, q=at(0.048), at(0.156)
    join(points) = O.MergeFaces(points, true, true)
    split(point) = O.SplitFaces([point], false, true)
    wire(op) = O.read_op(JSON.parse(JSON.json(O.record(op))))
    crossed=O.advance(b, join([V(0.0248, 0.08), V(0.0748, 0.08)]))
    @test_throws ArgumentError O.advance(crossed, join([V(0.0252, 0.08), V(0.0752, 0.08)]))
    f=O.advance(b, wire(join(p)))
    @test f.mesh===b.mesh
    @test_throws ArgumentError O.advance(f, O.FacePair(p[1], p[2], true))
    @test length(f.bonds)==3
    @test all(t->t.site==1 && t.spot, O.bench_info(f).bonds)
    @test O.bond_groups(f, cell)==[sort(cell; by = x->sum(x)[1]/length(x))]
    @test_throws ArgumentError O.advance(f, join(p))
    @test_throws ArgumentError O.advance(b, join(p[[1, 3]]))
    @test_throws ArgumentError O.advance(b, join(p[[1, 2, 4]]))
    @test_throws ArgumentError O.advance(b, join(p[[1, 2, 2]]))
    @test_throws ArgumentError O.advance(b, join([p[1], q[2]]))
    @test_throws ArgumentError O.advance(f, split(q[1]))
    @test isempty(b.bonds)
    g=O.advance(f, join(reverse(q)))
    @test length(g.bonds)==6
    @test O.advance(g, wire(split(q[2]))).bonds==f.bonds
    @test length(only(O.bond_groups(g, cell)))==4
    cut=O.advance(g, O.SplitFaces([p[2]], false))
    @test cut.mesh===g.mesh
    @test length(cut.bonds)==2
    @test length(only(O.bond_groups(cut, cell)))==2
    @test isempty(O.advance(g, O.SplitFaces([p[1]], true)).bonds)
    @test length(O.advance(cut, split(q[3])).bonds)==1
    # A second route through the same faces must not reconnect a cut
    # at this pick. Releasing a single interface keeps the fingers too.
    path(points) = wire(O.SplitFaces(points, false, true))
    middle=O.advance(g, path(reverse(p[2:3])))
    @test middle.bonds==g.bonds[[1, 3, 4, 5, 6]]
    @test length(only(O.bond_groups(middle, cell)))==4
    @test O.advance(middle, path(p[1:2])).bonds==g.bonds[3:6]
    @test O.advance(middle, wire(split(p[1]))).bonds==g.bonds[4:6]
    @test O.advance(g, path(reverse(q))).bonds==f.bonds
    @test O.advance(g, path(p[1:3])).bonds==g.bonds[3:6]
    for stale in (p, p[[1, 3]], [p[1], q[2]], p[2:3], [p[1], p[2], q[4]])
        @test_throws ArgumentError O.advance(middle, path(stale))
    end
    @test middle.bonds==g.bonds[[1, 3, 4, 5, 6]]
    for bad in ((; op = "split", points = p, span = true),
        (; op = "split", points = p, span = true, spot = true, group = true),
        (; op = "split", points = p[1:1], span = true, spot = true),
        (; op = "split", points = p, span = 1, spot = true),
        (; op = "split", a = p[1], b = p[2], span = true),
        (; op = "merge", points = p, span = true, spot = true, stack = true))
        @test_throws ArgumentError O.read_op(JSON.parse(JSON.json(bad)))
    end
    # Removing the centre of a five-layer pick leaves two independent runs.
    r=[V(0.02+0.04i, 0.048) for i in 0:4]
    five=O.advance(stack(5), join(r))
    two=O.advance(five, O.SplitFaces([r[3]], false))
    @test two.bonds==five.bonds[[1, 4]]
    @test length(O.bond_groups(two, O._bond_cells(two)))==2
    @test O.advance(two, path(r[4:5])).bonds==five.bonds[1:1]
    @test isempty(O.advance(two, split(r[1])).bonds)
    @test_throws ArgumentError O.advance(two, path(r))
    # Divide all four faces after attachment. Each new child has a
    # unique material owner. The two locations are now independent.
    halves=[V[V(x, y), V(x+0.05, y), V(x+0.05, y+0.1), V(x, y+0.1)]
            for x in (0.0, 0.05, 0.10, 0.15) for y in (0.0, 0.1)]
    @test length.(O.bond_groups(g, halves))==[4, 4]
    @test O.bond_groups(g, reverse(halves))==O.bond_groups(g, halves)
    @test only(O.bond_groups(f, halves))==halves[1:2:end]
    @test O._spot_owner(halves, V(0.025, 0.1))==1
    @test reverse(halves)[O._spot_owner(reverse(halves), V(0.025, 0.1))]==halves[1]
    @test_throws ArgumentError O._spot_owner(cell, V(-0.1, 0))
    # Perturb the connectivity by sampling the material under a link.
    fine=O.advance(g, O.RefineMesh(V[], true, [p[1]], 0.035, true, true, true))
    @test length(fine.mesh.positions)>length(g.mesh.positions)
    @test fine.bonds==g.bonds
    @test O._bonds_closed(fine.mesh, O.bond_work(fine.mesh, fine.bonds))
    @test O.advance(fine, split(q[1])).bonds==f.bonds
    hand=O._gripped(b, [V(0.02, 0.047)])
    held=O.advance(hand, join(p))
    @test O.advance(held, split(p[2])).grips==hand.grips
    @test O.advance(held, split(p[2])).mesh===hand.mesh
    for bad in ((; op = "merge", points = p, spot = true),
        (; op = "merge", points = p, stack = true, spot = 1),
        (; op = "split", points = p, spot = true), (;
        op = "split", points = p[1:1], spot = true, group = true),
        (; op = "merge", a = p[1], b = p[2], spot = true))
        @test_throws ArgumentError O.read_op(JSON.parse(JSON.json(bad)))
    end
end

@testitem "A spot spring limits separation at each solve and is objective" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    a=X(0.1, 0.2, 0.3)
    x=[a, a, a, a+X(0.0002, 0.0004, 0.0), a, a]
    s=O.BondSample((1, 2, 3, 4, 5, 6), (0.4, 0.3, 0.3, -0.5, -0.3, -0.2))
    w=O.BondWork()
    push!(w.samples, s)
    push!(w.spots, true)
    g=fill(zero(X), 6)
    H=zeros(18, 18)
    E=O.bond_terms!(g, H, x, w)
    energy(y) = O.bond_terms!(nothing, nothing, y, w)
    @test E≈energy(x)
    @test E≈energy([X(c, a, b)+X(0.07, 0.015, 0.03) for (a, b, c) in x])
    @test norm(sum(g))<1e-10
    @test H≈transpose(H)
    @test minimum(eigvals(Symmetric(H)))>=-1e-9
    for i in eachindex(x), j in 1:3

        y=copy(x)
        d=Base.setindex(zero(X), 1e-8, j)
        y[i]+=d
        plus=energy(y)
        y[i]-=2d
        @test (plus-energy(y))/2e-8≈g[i][j] atol=1e-7
    end
    y=copy(x)
    y[4]+=X(0.003, 0, 0)
    @test energy(y)==Inf
    function allocated(g, H, x, w)
        O.bond_terms!(g, H, x, w)
        return @allocated O.bond_terms!(g, H, x, w)
    end
    @test allocated(g, H, x, w)==0
end

@testitem "Local joins coexist with panel closure through history and redo" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    h=O.History(:a4)
    a, b=V(0.035, 0.15), V(0.175, 0.15)
    h=O.append_op(h, O.EdgeGrip(V(0, 0.15), V(0.21, 0.15), 1.0))
    h=O.append_op(h, O.Sweep([V(0.105, 0), V(0.105, 0.297)], true))
    h=O.append_op(h, O.FacePair(a, b, false))
    panel=only(O.active(h).bonds)
    p, q=first(panel.samples)
    h=O.append_op(h, O.MergeFaces([p, q], true, true))
    mixed=O.active(h)
    @test length(mixed.bonds)==2
    @test only(filter(t->t.site>0, mixed.bonds)).samples==[(p, q)]
    h=O.append_op(h, O.SplitFaces([q], false, true))
    @test O.active(h).bonds==[panel]
    undone=first(O.transition(h, Dict("type"=>"undo")))
    @test O.active(undone)===mixed
    replay=O.read_history(JSON.parse(JSON.json(O.document(undone))))
    @test O.bench_info(O.active(replay)).bonds==O.bench_info(mixed).bonds
    @test O.active(replay).mesh.positions==mixed.mesh.positions
    again=first(O.transition(replay, Dict("type"=>"redo")))
    @test only(O.active(again).bonds).site==0
end

@testitem "A new cut leaves the child away from a local join available for either merge" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    b=O.active(O.append_op(O.History(:square), O.Score(V(0.1, 0), V(0.1, 0.2), VALLEY)))
    m=deepcopy(b.mesh)
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=O.Offset3(0.1-abs(u-0.1), v, 0.02+0.003u)
    end
    q=O.bench_result(b, m, O.ShellWork(m, b))
    p=[V(0.025, 0.048), V(0.175, 0.048)]
    f=O.advance(q, O.MergeFaces(p, true, true))
    g=O.advance(f, O.Mark(V(0.025, 0.140), V(0.025, 0.10), V(0.075, 0.1), MOUNTAIN, false))
    z=O.advance(g, O.Mark(V(0.175, 0.140), V(0.125, 0.10), V(0.175, 0.1), MOUNTAIN, false))
    @test length(O._bond_cells(z))==4
    @test length(only(O.bench_info(z).stacks))==2
    t=[V(0.025, 0.148), V(0.175, 0.148)]
    for stack in (false, true)
        r=O.advance(z, O.MergeFaces(t, stack))
        @test length.(O.bench_info(r).stacks)==[2, 2]
        k=O.advance(r, O.SplitFaces([p[1]], false, true))
        @test only(k.bonds).site==0
        @test all(at->any(c->O.in_panel(c, at), only(O.bench_info(k).stacks)), t)
    end
end
