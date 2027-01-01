@testitem "A masked compliant platen has one-sided force and a stiff floor" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    function verify(stiffness)
        x=X[(0, 0, 0.011), (0.1, 0.1, 0.015), (0, 0.1, -0.00005), (0, 0, 0.001)]
        plate=O.CompliantPlaten(0.003, stiffness, BitVector([true, false, false, true]))
        g=zeros(X, length(x))
        H=zeros(3length(x), 3length(x))
        E=O.table!(g, H, x, plate)
        @test E≈0.5*120*0.008^2+0.5*O.TABLE_K*0.00005^2
        @test g[2]==g[4]==zero(X)
        @test H[3, 3]==120 && H[9, 9]==O.TABLE_K
        for i in eachindex(x), d in 1:3

            v=Base.setindex(zero(X), 1e-8, d)
            a=copy(x)
            a[i]+=v
            plus=O.table!(nothing, nothing, a, plate)
            a[i]-=2v
            minus=O.table!(nothing, nothing, a, plate)
            @test isapprox(g[i][d], (plus-minus)/2e-8; atol = 1e-8)
        end
        @test (@allocated O.table!(g, H, x, plate))==0
    end
    verify(120.0)
    verify([120.0, 710.0, 35.0, 120.0])
    b=O.active(O.History(:square))
    for a in (b, O.advance(b, O.RefineMesh(O.PointUV[])))
        m=a.mesh
        active=trues(length(m.positions))
        w=O.ShellWork(m, a)
        weights=O._pad_load(m, w, active, 1.5e6)
        @test sum(weights)≈1.5e6*0.2^2
        active[1]=false
        @test sum(O._pad_load(m, w, active, 1.5e6))≈sum(weights)-weights[1]
    end
end

@testitem "Point pressure adds working nodes and leaves anchors and source untouched" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    wire(op) = JSON.parse(JSON.json(O.record(op)))
    h=O.append_op(O.History(), O.Anchor(V(0.2, 0.2), false))
    at=V(0.02, 0.04)
    h=O.append_op(h, O.Pull(at, [X(0, 0, 0.014)]))
    b=O.active(h)
    before=copy(b.mesh.positions)
    count=length(before)
    op=O.Dab([at], 0.027, true)
    motion=O.Motion(before)
    c=O.advance(b, op, motion)
    @test c.anchors==b.anchors
    @test c.mesh.positions[c.mesh.pinned]==before[b.mesh.pinned]
    @test count<length(c.mesh.positions)<=count+12
    @test last(c.mesh.positions[O.bench_node(b.mesh, at)])<last(before[O.bench_node(b.mesh, at)])
    @test motion.used>0 && all(f->length(f)==length(c.mesh.positions), motion.frames)
    @test b.mesh.positions==before
    @test isempty(c.grips)
    rebuilt=O.active(O.read_history(JSON.parse(JSON.json(O.document(O.append_op(h, op))))))
    @test rebuilt.mesh.positions==c.mesh.positions
    @test rebuilt.mesh.rest_angles==c.mesh.rest_angles
    flat=O._compliant_press(c, motion)
    @test maximum(last, flat.mesh.positions)<0.012
    @test flat.mesh.positions[flat.mesh.pinned]==before[b.mesh.pinned]
    @test flat.anchors==b.anchors
    @test all(isfinite, flat.mesh.rest_angles)
    full=O.Press(true, true, true, true, true, true)
    refine=O.RefineMesh(V[], true, [at], 0.019, true, true)
    more=O.advance(b, refine)
    @test length(more.mesh.positions)>count
    @test more.mesh.positions[1:count]==before
    @test more.sampling.balanced
    @test isnothing(O._grip_sampling(more))
    @test O._cut_basis(more)===more.mesh
    sampled=O._resample_press(more, motion, more.sampling)
    @test length(sampled.mesh.positions)>count
    @test sampled.mesh.positions[sampled.mesh.pinned]==before[b.mesh.pinned]
    @test all(f->length(f)==length(sampled.mesh.positions), motion.frames)
    @test before==b.mesh.positions
    for edit in (op, full, refine)
        raw=wire(edit)
        @test wire(O.read_op(raw))==raw
        raw["balanced"]=1
        @test_throws ArgumentError O.read_op(raw)
        delete!(raw, "balanced")
        @test wire(O.read_op(raw))==raw
    end
    for name in ("press", "refine")
        @test_throws ArgumentError O.read_op(Dict("op"=>name, "balanced"=>true, "points"=>[]))
    end
end

@testitem "Raised material junctions gain free samples without scoring a bridge" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    m=O.stock_grid(:square)
    a=O.bench_node(m, V(0.033, 0.067))
    b=O.bench_node(m, V(0.167, 0.133))
    @test O._pressure_span(m)===m
    for i in (a, b)
        m.positions[i]+=X(0, 0, 0.006)
        for (e, (j, k, _, _)) in pairs(m.hinge_edges)
            if i==j || i==k
                m.rest_angles[e]=0.4
                m.crease_kinds[e]=O.PRESSED
            end
        end
    end
    @test sort(O._raised_junctions(m))==sort([a, b])
    fine=O._pressure_span(m)
    n=length(m.positions)
    @test length(fine.positions)>n
    @test fine.positions[1:n]==m.positions
    @test O._min_altitude(fine)>=O.PIN_LOCAL_ALTITUDE
    @test !any(fine.pinned)
    @test all(t->t==0 || t==0.4, fine.rest_angles)
    for (e, (u, v, _, _)) in pairs(fine.hinge_edges)
        if u>n && v>n
            @test iszero(fine.rest_angles[e]) && fine.crease_kinds[e]==O.FLAT
        end
    end
    m.pinned[a]=true
    @test O._pressure_span(m)===m
end
