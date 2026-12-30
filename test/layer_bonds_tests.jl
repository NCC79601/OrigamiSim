@testitem "Persistent stitches on the first pressed A4 fold, drag and split" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function distances(b, bonds = b.bonds)
        w=O.bond_work(b.mesh, bonds)
        return [sqrt(sum(abs2, O._bond_delta(b.mesh.positions, s))) for s in w.samples]
    end
    a, b=V(0.035, 0.15), V(0.175, 0.15)
    op=O.FacePair(a, b, false)
    h=O.History(:a4)
    @test_throws ArgumentError O.append_op(h, op)
    h=O.append_op(h, O.EdgeGrip(V(0, 0.15), V(0.21, 0.15), 1.0))
    h=O.append_op(h, O.Sweep([V(0.105, 0), V(0.105, 0.297)], true))
    old=O.active(h)
    initial=copy(old.mesh.positions)
    @test length(O.bench_panels(old.scores, old.mesh))==1
    @test length(O._bond_cells(old))==2
    @test !all(iszero, old.mesh.rest_angles)
    @test all(==(FLAT), old.mesh.crease_kinds)
    @test_throws ArgumentError O.advance(old, O.FacePair(a, V(0.09, 0.10), false))
    @test_throws ArgumentError O.advance(old, O.FacePair(a, V(0.105, 0.15), false))
    h=O.append_op(h, op)
    joined=O.active(h)
    @test length(joined.bonds)==1
    @test length(only(joined.bonds).samples)>6
    @test old.mesh.positions==initial
    @test joined.mesh.rest_angles==old.mesh.rest_angles
    @test joined.mesh.crease_kinds==old.mesh.crease_kinds
    @test joined.mesh.rest_uv==old.mesh.rest_uv
    @test joined.mesh.triangles==old.mesh.triangles
    @test all(d->0<d<0.0004, distances(joined))
    @test_throws ArgumentError O.advance(joined, O.FacePair(b, a, false))
    @test_throws ArgumentError O.advance(joined, O.Unfold())
    @test_throws ArgumentError O.advance(joined, O.Flip())

    h=O.append_op(h, O.Pull(a, [X(0, 0, 0.018)], true))
    moved=O.active(h)
    @test length(moved.mesh.positions)>length(joined.mesh.positions)
    @test maximum(last, moved.mesh.positions)>maximum(last, joined.mesh.positions)+0.006
    @test all(d->0<d<0.0005, distances(moved))
    h=O.append_op(h, O.Settle())
    settled=O.active(h)
    @test all(d->0<d<0.0005, distances(settled))
    replay=O.active(O.read_history(JSON.parse(JSON.json(O.document(h)))))
    @test replay.mesh.positions==settled.mesh.positions
    @test only(replay.bonds).samples==only(settled.bonds).samples
    split=O.advance(settled, O.FacePair(b, a, true))
    @test isempty(split.bonds)
    @test split.mesh.positions==settled.mesh.positions
    @test split.mesh.rest_angles==settled.mesh.rest_angles
    @test_throws ArgumentError O.advance(split, O.FacePair(a, b, true))
    reopened=O.advance(split, O.Pull(a, [X(0, 0, 0.018)], true))
    @test maximum(distances(reopened, settled.bonds))>0.005
end

@testitem "Unequal triangulations bind only the projected part of an off-centre fold" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    m=create_rect_mesh(paper_spec(:a4); nx = 6, ny = 4)
    # The short flap covers just the first 70 mm of the wider base. Split
    # one of the covered base edges so the charts have no one-to-one indexing.
    ids=(O.bench_node(m, V(0.105, 0)), O.bench_node(m, V(0.105, 0.07425)))
    m=O._adapt_edges(m, O.ContactData(m).edges, Dict(ids=>0.37))
    for (i, (u, v)) in pairs(m.rest_uv)
        if u<0.07-1e-12
            m.positions[i]=X(0.07+(0.07-u)*cos(0.07), v, (0.07-u)*sin(0.07))
        else
            m.pinned[i]=true
        end
    end
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        if max(abs(m.rest_uv[i][1]-0.07), abs(m.rest_uv[j][1]-0.07))<1e-12
            m.crease_kinds[e]=PRESSED
            m.rest_angles[e]=pi-0.07
        end
    end
    a, b=V(0.013, 0.127), V(0.127, 0.127)
    initial=O.BenchState(O.Score[], O.Anchor[], m, true, 0, 0.0, nothing, false, false)
    merged, bonds=O.apply_bond(initial, a, b)
    pair=only(bonds)
    @test O._in_bond(pair.patchB, V(0.115, 0.216))
    @test !O._in_bond(pair.patchB, V(0.182, 0.216))
    @test all(p->p[2][1] < 0.141, pair.samples)
    @test merged.positions[m.pinned]==m.positions[m.pinned]
    @test merged.rest_angles==m.rest_angles
    @test O._edge_strain_ok(merged, O.ShellWork(merged, bonds))
    work=O.bond_work(merged, bonds)
    @test any(s->count(t->abs(t)>1e-6, s.weights)>2, work.samples)
    @test maximum(s->sqrt(sum(abs2, O._bond_delta(merged.positions, s))), work.samples)<0.0005
    @test isempty(O.BondWork().samples)

    # The wide base belongs to a single panel. Only the covered part has
    # the thinner clearance. The same limit applies to either witness order.
    ia, ib, ic=(O.bench_node(m, V(u, 0.1485)) for u in (0.035, 0.105, 0.175))
    facegap(i, j) = O._bond_gap(
        Val(:vf), (i, j, j+1, j+7), (1.0, -1.0, 0.0, 0.0), O.CONTACT_GAP, work)
    edgegap(i, j) = O._bond_gap(
        Val(:ee), (i, i+1, j, j+1), (1.0, 0.0, -1.0, 0.0), O.CONTACT_GAP, work)
    @test facegap(ia, ib)==edgegap(ib, ia)==O.BOND_GAP
    @test facegap(ia, ic)==edgegap(ic, ia)==O.CONTACT_GAP
    @test facegap(ib, ic)==O.CONTACT_GAP
    locked=deepcopy(initial)
    fill!(locked.mesh.pinned, true)
    @test_throws ArgumentError O.apply_bond(locked, a, b)

    # Exercise the force and metric away from equilibrium, where a sign
    # error would be visible even when the merged pose is already flush.
    x=copy(m.positions)
    g, H=zero(x), zeros(3length(x), 3length(x))
    energy(z) = O.bond_terms!(nothing, nothing, z, work)
    @test O.bond_terms!(g, H, x, work)==energy(x)
    @test maximum(abs, sum(g))<1e-10
    @test H≈transpose(H)
    v=[X(sin(i), cos(i), sin(0.25i)) for i in eachindex(x)]
    h=1e-7
    xp, xm=x+h*v, x-h*v
    @test (energy(xp)-energy(xm))/(2h) ≈ sum(i->sum(g[i] .* v[i]), eachindex(v)) atol=1e-7
    plus, minus=zero(x), zero(x)
    O.bond_terms!(plus, nothing, xp, work)
    O.bond_terms!(minus, nothing, xm, work)
    flat(y) = collect(Iterators.flatten(y))
    @test flat((plus-minus)/(2h))≈H*flat(v) rtol=1e-7
    rotate(p) = X(p[3], p[1], p[2])+X(0.1, 0.05, 0.02)
    @test energy(rotate.(x))≈energy(x)
    function allocations(g, H, x, w)
        O.bond_terms!(g, H, x, w)
        return @allocated O.bond_terms!(g, H, x, w)
    end
    @test allocations(g, H, x, work)==0
end

@testitem "An intervening layer blocks a merge even at the edge of the overlap" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    # Three local patches. The small third patch is not under either pick.
    left=V[(0, 0), (0.06, 0), (0, 0.06)]
    right=[p+V(0.07, 0) for p in left]
    other=V[(0.16, 0), (0.17, 0), (0.16, 0.01)]
    uv=[left; right; other]
    x=[X(u, v, 0.0) for (u, v) in left]
    append!(x, [X(u, v, 0.012) for (u, v) in left])
    append!(x, X[(0.002, 0.002, 0.006), (0.012, 0.002, 0.006), (0.002, 0.012, 0.006)])
    m=SheetMesh(uv, x, zero(x), [(1, 2, 3), (4, 5, 6), (7, 8, 9)], NTuple{4, Int}[],
        Float64[], CreaseKind[], falses(length(uv)))
    register() = O._bond_register(m, left, right, V(0.02, 0.02), V(0.09, 0.02))
    @test_throws ArgumentError register()
    x[7:9].+=Ref(X(0, 0, 0.012))
    @test length(register().samples)==3
    x[4:6].+=Ref(X(0.1, 0, 0))
    @test_throws ArgumentError register()
    x[4:6].+=Ref(X(-0.1, 0, 0.04))
    @test_throws ArgumentError register()
    x[6]=X(0, 0, 0.1)
    @test_throws ArgumentError register()
end
