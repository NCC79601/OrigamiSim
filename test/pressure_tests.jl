@testitem "Distributed grip springs and local platen share a consistent metric" tags=[:unit] begin
    using OrigamiSim: Offset3, springs!, table!, TABLE_K

    function apply!(g, H, x, grips, lids)
        fill!(g, zero(Offset3))
        H===nothing || fill!(H, 0.0)
        return springs!(g, H, x, grips)+table!(g, H, x, lids)
    end
    function allocations(g, H, x, grips, lids)
        apply!(g, H, x, grips, lids)
        return @allocated apply!(g, H, x, grips, lids)
    end
    x=Offset3[(0.01, 0.02, -0.001), (0.06, 0.03, 0.005), (0.08, 0.02, 0.005)]
    grips=[GrabState(true, 1, Offset3(0.01, 0.0, 0.001), 150.0),
        GrabState(true, 2, Offset3(0.015, 0.03, 0.003), 80.0),
        GrabState(true, 2, Offset3(0.07, 0.01, 0.01), 20.0),
        GrabState(false, 3, zero(Offset3), 1000.0)]
    lids=[0.004, 0.003, Inf]
    g, H=zero(x), zeros(9, 9)
    e=apply!(g, H, x, grips, lids)
    @test e ≈
          sum(0.5*s.stiffness*sum(abs2, x[s.vertex]-s.target) for s in grips if s.active) +
          0.5*TABLE_K*(0.001^2+0.002^2)
    @test g[1][3]<0<g[2][3]
    @test iszero(g[3]) && iszero(H[9, 9])
    @test H==transpose(H)
    @test H[3, 3]==150+TABLE_K && H[6, 6]==100+TABLE_K
    gp, gm=zero(x), zero(x)
    for i in eachindex(x), k in 1:3

        h=1e-7
        dx=zero(x)
        dx[i]=Base.setindex(dx[i], h, k)
        ep=apply!(gp, nothing, x+dx, grips, lids)
        em=apply!(gm, nothing, x-dx, grips, lids)
        @test isapprox((ep-em)/(2h), g[i][k]; atol = 1e-8)
        @test collect(Iterators.flatten((gp-gm)/(2h))) ≈ H[:, 3i - 3 + k]
    end
    @test allocations(g, H, x, grips, lids)==0
    @test allocations(g, nothing, x, grips, lids)==0
end

@testitem "Only loaded bends retain memory after an edge grip" tags=[:unit] begin
    using OrigamiSim: Bench, Anchor, PointUV, EdgeGrip, Sweep, Settle, advance,
                      ShellWork, contact!, CONTACT_GAP, CONTACT_K, BRUSH_RADIUS, imprints

    function profile(m, axis, center)
        x=m.positions
        turns=Tuple{Float64, Float64}[]
        for edge in m.hinge_edges
            a, b=m.rest_uv[edge[1]], m.rest_uv[edge[2]]
            a[axis]==b[axis]==center || continue
            theta=dihedral_angle((x[i] for i in edge)...)
            push!(turns, ((a[3 - axis]+b[3 - axis])/2, theta))
        end
        return last.(sort!(turns))
    end
    function separation(m)
        w=ShellWork(m)
        _, _, gap=contact!(
            w.gradient, nothing, m.positions, w.contact, CONTACT_GAP, CONTACT_K)
        return gap
    end

    for (paper, axis) in ((:square, 1), (:a4, 2))
        spec=paper_spec(paper)
        span, along=axis==1 ? (spec.width, spec.height) : (spec.height, spec.width)
        uv(u, v) = axis==1 ? PointUV(u*span, v*along) : PointUV(v*along, u*span)
        blank=advance(nothing, Bench(paper))
        pin=Anchor(uv(1, 0.5), false)
        anchored=advance(blank, pin)
        held=advance(anchored, EdgeGrip(uv(0, 0.5), uv(1, 0.5), 1.0))
        @test isempty(held.scores) && isempty(imprints(held.mesh))
        @test minimum(profile(held.mesh, axis, span/2))>deg2rad(165)
        @test_throws ArgumentError advance(held, Sweep([uv(0.9, 0), uv(0.9, 1)]))
        if paper==:square
            # This footprint reaches a hinge midpoint but misses every node.
            # Without a pressure reaction the pre-existing curvature is elastic.
            @test_throws ArgumentError advance(held, Sweep([PointUV(0.1195, 0.2/12)]))
        end
        @test isempty(imprints(held.mesh))
        plain=advance(held, Settle())
        @test isempty(imprints(plain.mesh))
        @test maximum(abs, profile(plain.mesh, axis, span/2))<deg2rad(1)
        @test maximum(last, plain.mesh.positions)<0.0005

        half=advance(held, Sweep([uv(0.5, 0), uv(0.5, 0.5)]))
        @test half.held==held.held
        @test isempty(imprints(held.mesh))
        memory=imprints(half.mesh)
        @test !isempty(memory)
        @test all(mark->mark.kind=="valley" && mark.angle>deg2rad(150), memory)
        for (e, (i, j, _, _)) in pairs(half.mesh.hinge_edges)
            mid=(half.mesh.rest_uv[i]+half.mesh.rest_uv[j])/2
            if abs(mid[axis]-span/2)>BRUSH_RADIUS || mid[3 - axis]>along/2+BRUSH_RADIUS
                @test iszero(half.mesh.rest_angles[e])
            end
        end
        partial=advance(half, Settle())
        angles=profile(partial.mesh, axis, span/2)
        @test first(angles)>last(angles)+deg2rad(40)
        @test last(angles)<deg2rad(100)
        @test partial.mesh.rest_angles==half.mesh.rest_angles
        # An explicit release and an atomic release must unload the same grip.
        atomic=advance(held, Sweep([uv(0.5, 0), uv(0.5, 0.5)], true))
        @test atomic.mesh.positions==partial.mesh.positions
        @test atomic.mesh.pinned==partial.mesh.pinned
        opposite=advance(held, Sweep([uv(0.5, 1), uv(0.5, 0.5)], true))
        reversed=profile(opposite.mesh, axis, span/2)
        @test last(reversed)>first(reversed)+deg2rad(40)
        both=advance(half, Sweep([uv(0.5, 1), uv(0.5, 0.5)], true))
        @test minimum(profile(both.mesh, axis, span/2))>deg2rad(150)
        full=advance(held, Sweep([uv(0.5, 1), uv(0.5, 0)]))
        final=advance(full, Settle())
        @test length(imprints(final.mesh))>length(memory)
        @test minimum(profile(final.mesh, axis, span/2))>deg2rad(150)
        for b in (plain, partial, final)
            @test isnothing(b.held)
            @test b.mesh.pinned==anchored.mesh.pinned
            @test b.mesh.positions[b.mesh.pinned]==anchored.mesh.positions[b.mesh.pinned]
            @test b.residual<1e-4
        end
        for b in (held, half, full, partial, final)
            @test separation(b.mesh)>0.8CONTACT_GAP
        end
    end
end

@testitem "A brush respects explicit score polarity and can reverse a free bend" tags=[:unit] begin
    using OrigamiSim: _brush_yields, BRUSH_YIELD, Bench, EdgeGrip, Score, Sweep, PointUV,
                      advance

    for sign in (-1, 1)
        @test !_brush_yields(FLAT, sign*BRUSH_YIELD/2)
        @test _brush_yields(FLAT, sign*BRUSH_YIELD)
        @test _brush_yields(VALLEY, sign*BRUSH_YIELD)==(sign>0)
        @test _brush_yields(MOUNTAIN, sign*BRUSH_YIELD)==(sign<0)
    end
    blank=advance(nothing, Bench(:square))
    a, b=PointUV(0.1, 0), PointUV(0.1, 0.2)
    scored=advance(blank, Score(a, b, VALLEY))
    held=advance(scored, EdgeGrip(PointUV(0, 0.1), PointUV(0.2, 0.1), 1.0))
    @test held.mesh.rest_angles==scored.mesh.rest_angles
    pressed=advance(held, Sweep([a, b]))
    crease=held.mesh.crease_kinds .== VALLEY
    @test pressed.mesh.crease_kinds==scored.mesh.crease_kinds
    @test minimum(pressed.mesh.rest_angles[crease])>deg2rad(150)
end
