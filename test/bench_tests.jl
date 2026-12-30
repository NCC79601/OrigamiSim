@testitem "Free folding - independent grips, no prescribed trajectory" tags=[:unit] begin
    using OrigamiSim: Bench, Anchor, Score, Pull, Press, Settle, PointUV, Offset3,
                      bench_node, advance, _cross2, contact!, ShellWork, CONTACT_K,
                      CONTACT_GAP

    function layers(m, uv)
        hits=Tuple{Float64, Symbol}[]
        for (i, j, k) in m.triangles
            a, b, c=m.positions[i], m.positions[j], m.positions[k]
            u, v=b-a, c-a
            area=_cross2(u, v)
            abs(area)>1e-14 || continue
            d=uv-PointUV(a[1], a[2])
            s, t=_cross2(d, v)/area, _cross2(u, d)/area
            min(s, t, 1-s-t)>0 || continue
            x, y=(m.rest_uv[i]+m.rest_uv[j]+m.rest_uv[k])/3-PointUV(0.105, 0.192)
            part=y < -abs(x) ? :base : y>abs(x) ? :top : y<0 ? :lower : :upper
            push!(hits, (a[3]+s*u[3]+t*v[3], part))
        end
        return sort!(hits)
    end

    function maxstrain(m)
        return maximum(abs(sqrt(sum(abs2, m.positions[i]-m.positions[j]) /
                                sum(abs2, m.rest_uv[i]-m.rest_uv[j]))-1)
        for tri in m.triangles for i in tri for j in tri if i<j)
    end

    blank=advance(nothing, Bench())
    for first in (1, -1)
        b=blank
        for (a, c, k) in [
            ((0.0, 0.297), (0.21, 0.087), VALLEY), ((0.21, 0.297), (0.0, 0.087), VALLEY),
            ((0.0, 0.192), (0.21, 0.192), MOUNTAIN)]
            b=advance(b, Score(PointUV(a), PointUV(c), k))
        end
        b=advance(b, Anchor(PointUV(0.105, 0.046), true))
        flat=copy(b.mesh.positions)
        fixed=b.mesh.pinned
        @test 1<count(fixed)<length(fixed)
        @test all(iszero∘last, flat)
        for (step, (u, v, a, dy, dz)) in enumerate(((0.0, 0.192, 0.068, -0.058, 0.040),
            (0.21, 0.192, -0.060, -0.047, 0.010), (0.105, 0.297, 0.018, -0.138, -0.064)))
            at=PointUV(first==1 ? u : 0.21-u, v)
            before=b
            b=advance(b, Pull(at, [Offset3(first*a*t, dy*t, dz*t) for t in 0.1:0.1:1.0]))
            @test b.mesh.positions[fixed]==flat[fixed]
            @test maxstrain(b.mesh)<0.01
            if step==1
                @test before.mesh.positions==flat
                i=bench_node(b.mesh, at)
                j=bench_node(b.mesh, PointUV(0.21-at[1], v))
                @test first*(b.mesh.positions[i][1]-at[1])>0.035
                @test b.mesh.positions[i][3]>b.mesh.positions[j][3]+0.012
                @test b.mesh.rest_angles!=before.mesh.rest_angles
            end
            if step==3
                # Away from the score, the pulled panels still bend.
                turns=[abs(dihedral_angle((b.mesh.positions[v] for v in edge)...))
                       for (e, edge) in pairs(b.mesh.hinge_edges)
                       if b.mesh.crease_kinds[e]==FLAT]
                @test maximum(turns)>0.01
            end
        end
        @test b.contacts>0
        pressed=advance(b, Press())
        final=advance(pressed, Settle())
        m=final.mesh
        @test m.positions[fixed]==flat[fixed]
        @test maximum(last, m.positions)<0.02
        @test maxstrain(m)<0.003
        @test final.residual<1e-4
        w=ShellWork(m)
        cost, n, gap=contact!(
            w.gradient, nothing, m.positions, w.contact, CONTACT_GAP, CONTACT_K)
        @test n==final.contacts>0
        @test cost>0
        @test 0.0008<gap<CONTACT_GAP
        for x in (0.062, 0.142)
            hits=layers(m, PointUV(x, 0.115))
            @test last.(hits)==[:base, :lower, :upper, :top]
            @test all(>(0.0001), diff(Base.first.(hits)))
        end
        if first==1
            # Lift the upper flap of the four-layer state. Continue on that
            # material only, using the two sloping edges as construction lines.
            upper=advance(final, Pull(PointUV(0.105, 0.297), [Offset3(0, -0.012, 0.027)*t
                                                              for t in 0.1:0.1:1]))
            mark=OrigamiSim.Mark(PointUV(0.105, 0.262), PointUV(0.0525, 0.2445),
                PointUV(0.1575, 0.2445), MOUNTAIN, true)
            cut=advance(upper, mark)
            s=last(cut.scores)
            @test length(cut.mesh.positions)>length(upper.mesh.positions)
            @test cut.mesh.positions[eachindex(upper.mesh.positions)]==upper.mesh.positions
            @test length(OrigamiSim.material_panels(cut.scores))==7
            @test all(p->p[1]≈0.105 && p[2]>=0.192-1e-12, (s.a, s.b))
            turn=advance(cut, Pull(PointUV(0, 0.297), [Offset3(0.215, 0, 0)*t
                                                       for t in (1 / 32):(1 / 32):1]))
            hinge(m) = [dihedral_angle((m.positions[v] for v in edge)...)
                        for edge in m.hinge_edges
                        if all(i->OrigamiSim._within_score(s, m.rest_uv[i]), edge[1:2])]
            @test length(hinge(turn.mesh))==4
            @test maximum(hinge(turn.mesh)) < -2.0
            @test turn.contacts>0
            @test turn.mesh.positions[turn.mesh.pinned]==cut.mesh.positions[cut.mesh.pinned]
            released=advance(advance(turn, only(turn.anchors)), Settle())
            @test !any(released.mesh.pinned)
            @test maximum(hinge(released.mesh)) < -1.0
            @test released.residual<1e-3
            @test maxstrain(released.mesh)<0.005
        end
    end
end

@testitem "Free-fold shell gradient, fixed topology and plastic memory" tags=[:unit] begin
    using OrigamiSim: ShellWork, Bench, Anchor, Score, Pull, PointUV, Offset3,
                      advance, shell_terms!, shell_metric!, table!, bench_node
    b=advance(nothing, Bench())
    b=advance(b, Score(PointUV(0.0, 0.157), PointUV(0.21, 0.136), VALLEY))
    b=advance(b, Score(PointUV(0.13, 0.297), PointUV(0.13, 0.0), MOUNTAIN))
    @test length(b.scores)==2
    @test any(==(VALLEY), b.mesh.crease_kinds)
    @test any(==(MOUNTAIN), b.mesh.crease_kinds)
    pin=Anchor(PointUV(0.05, 0.018), false)
    b=advance(b, pin)
    @test count(b.mesh.pinned)==1
    @test !any(advance(b, pin).mesh.pinned)
    @test_throws ArgumentError advance(b, Pull(pin.at, [Offset3(0, 0, 0.02)]))
    moved=advance(b, Pull(PointUV(0.05, 0.297), [Offset3(0.0, -0.09, 0.08)]))
    @test moved.mesh.rest_uv==b.mesh.rest_uv
    @test moved.mesh.positions[b.mesh.pinned]==b.mesh.positions[b.mesh.pinned]
    @test moved.mesh.rest_angles!=b.mesh.rest_angles
    @test_throws ArgumentError advance(moved, b.scores[1])
    w=ShellWork(moved.mesh)
    x=copy(moved.mesh.positions)
    v=argmax(last.(x))
    # Activate the upper platen locally. Deep compression would hide
    # small differences of the elastic energy in the finite difference.
    ceiling=x[v][3]-1e-4
    g=w.gradient
    grip=GrabState(true, v, x[v]+Offset3(0.003, 0, 0.01), 4.0)
    f(y) = shell_terms!(g, nothing, y, w, grip, ceiling)[1]
    shell_terms!(g, w.H, x, w, grip, ceiling)
    grad=g[v]
    for k in 1:3
        d=Offset3(ntuple(i->k==i ? 1e-7 : 0.0, 3))
        plus, minus=copy(x), copy(x)
        plus[v]+=d
        minus[v]-=d
        @test (f(plus)-f(minus))/2e-7≈grad[k] atol=1e-6
    end
    @test maximum(abs, w.H-transpose(w.H))<1e-8
    function allocations(g, H, x, w, grip)
        shell_terms!(g, H, x, w, grip, 0.015)
        return @allocated shell_terms!(g, H, x, w, grip, 0.015)
    end
    @test allocations(g, w.H, x, w, grip)==0
end
