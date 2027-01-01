@testitem "Two-sided pad has an objective potential and swept edge bounds" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    x=X[zero(X), X(0.1, 0, 0), X(0, 0.1, 0), X(0.1, -0.05, 0.08)]
    load=O.RidgeLoad(O.GrabState[], [(1, 2, 3, 4)], [0.1], 0.4)
    g=fill(zero(X), 4)
    H=zeros(12, 12)
    cost=O.springs!(g, H, x, load)
    energy(y) = O.springs!(nothing, nothing, y, load)
    @test cost≈energy(x)
    @test cost≈energy([X(c, a, b)+X(0.03, 0.7, -0.12) for (a, b, c) in x])
    @test norm(sum(g))<1e-13
    @test H≈transpose(H)
    @test minimum(eigvals(Symmetric(H)))>=-1e-12
    for i in 1:4, j in 1:3

        y=copy(x)
        d=Base.setindex(zero(X), 1e-7, j)
        y[i]+=d
        plus=energy(y)
        y[i]-=2d
        @test (plus-energy(y))/2e-7≈g[i][j] atol=1e-9
    end
    function allocated(g, H, x, load)
        O.springs!(g, H, x, load)
        return @allocated O.springs!(g, H, x, load)
    end
    @test allocated(g, H, x, load)==0
    uv=[O.PointUV(0, 0), O.PointUV(0.1, 0)]
    safe(y) = O._swept_strain_ok(x, [zero(X), y], uv, [(1, 2)])
    @test safe(x[2])
    @test safe(X(0.099, 0.01, 0))
    @test !safe(X(0.106, 0, 0))
    @test !safe(X(0, 0, 0.1))
    @test !safe(-x[2])
end

@testitem "Squeeze follows a suspended bend and keeps hands and pins" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(x) = JSON.parse(JSON.json(x))
    op=O.Squeeze([V(2/15, 0), V(2/15, 0.2)], 0.022)
    stroke=O.record(op)
    @test O.record(O.read_op(wire(stroke)))==stroke
    for bad in ((; radius = 0.001), (; radius = 0.081), (; path = []), (;
        path = fill((0, 0), 601)))
        @test_throws ArgumentError O.read_op(wire(merge(stroke, bad)))
    end
    for side in (1, -1)
        h=O.append_op(O.History(:square), O.CarrySheet(side==1 ? 0.06 : 0.16))
        for p in (V(1/30, 0), V(1/30, 0.2), V(1/15, 0.1))
            h=O.append_op(h, O.Anchor(p, false))
        end
        @test_throws ArgumentError O.append_op(h, op)
        h=O.append_op(h, O.Hold(V(0.2, 0.1), [zero(X)], true))
        @test_throws ArgumentError O.append_op(h, op)
        h=O.append_op(h, O.MoveHands(
            [
                [X(-0.045, 0, side*0.077)], [X(-0.13, 0, side*0.055)]], :feather))
        b=O.active(h)
        m=b.mesh
        @test_throws ArgumentError O.advance(b, O.Squeeze([V(0.21, 0)], 0.01))
        es=O._squeezed_edges(m, op, b.bonds)
        @test length(es)==6
        @test all(e->deg2rad(55)<side*O._bend_angle(m, e)<pi/2, es)
        held=deepcopy(m)
        held.pinned.=true
        @test_throws ArgumentError O._squeezed_edges(held, op, b.bonds)
        tap=O.Squeeze([V(2/15, 0.006)], 0.005)
        close=O.Squeeze([V(2/15, 0.032)], 0.005)
        limited=O.Squeeze(close.path, close.radius, true)
        @test !O.read_op(wire(O.record(close))).bounded
        @test O.record(O.read_op(wire(O.record(limited))))==O.record(limited)
        @test_throws ArgumentError O.read_op(wire(merge(stroke, (; bounded = 2))))
        @test length(O._squeezed_edges(m, close, b.bonds))==2
        @test length(O._squeezed_edges(m, limited, b.bonds))==1
        @test length(O._squeezed_edges(m, O.Squeeze(op.path, op.radius, true), b.bonds))==6
        one=O.advance(b, tap)
        @test count(!iszero, one.mesh.rest_angles)==1
        @test any(e->side*one.mesh.rest_angles[e]>pi/2, es)
        result=O.append_op(h, op)
        after=O.active(result)
        @test after.grips==b.grips
        @test after.mesh.pinned==m.pinned
        @test after.mesh.positions[m.pinned]==m.positions[m.pinned]
        @test minimum(last, after.mesh.positions)>0.045
        @test all(iszero, m.rest_angles)
        @test count(!iszero, after.mesh.rest_angles)==6
        @test all(e->side*after.mesh.rest_angles[e]>deg2rad(175), es)
        replay=O.active(O.read_history(wire(O.document(result))))
        @test replay.mesh.positions==after.mesh.positions
        @test replay.mesh.rest_angles==after.mesh.rest_angles
        released=O.advance(after, O.LetGo(nothing))
        @test isempty(released.grips)
        @test released.residual<1e-5
        @test all(e->side*O._bend_angle(released.mesh, e)>deg2rad(170), es)
    end
end

@testitem "A point press stops at a junction even when both segments fit the pad" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    b=O.active(O.History(:square))
    m=deepcopy(b.mesh)
    # Two intersecting ridges, with no crease metadata to guide selection.
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=X(u, v, abs(u-0.1)+abs(v-0.1))
    end
    p=V(0.1, 0.096)
    old=O.Squeeze([p], 0.025)
    new=O.Squeeze([p], 0.025, true)
    line=O.Squeeze([V(0.1, 0.08), V(0.1, 0.12)], 0.025, true)
    picked(op) = O._squeezed_edges(m, op, b.bonds)
    @test length(picked(old))==2
    @test length(picked(new))==1
    @test picked(new)==[first(picked(old))]
    @test sort(picked(line))==sort(picked(old))
end
