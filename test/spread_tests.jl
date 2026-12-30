@testitem "Point gestures, partial pressure and spread motion" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    h=O.History()
    cmd(type, op) = O.parse_command(JSON.json((; type, op)))
    point=(; op = "point", at = [0, 0], target = [0.2, 0.2], progress = 1)
    same, t, trial=O.transition(h, cmd("preview", point))
    @test same===h && trial && O.active(h).spread
    @test isempty(O.imprints(t.mesh)) &&
          length(t.mesh.positions)>length(O.active(h).mesh.positions)
    @test_throws ArgumentError O.transition(h, cmd("commit", merge(point, (;
        progress = 0))))
    @test_throws ArgumentError O.transition(h, cmd("commit", merge(point, (;
        target = [0, 0]))))
    @test_throws ArgumentError O.transition(h, cmd("preview", (; op = "flip")))
    @test_throws ArgumentError O.advance(O.active(h), O.Unfold())
    held, b, _=O.transition(h, cmd("commit", point))
    @test b.mesh.positions==t.mesh.positions
    @test_throws ArgumentError O.advance(b, O.Unfold())
    @test_throws ArgumentError O.advance(b, O.Flip())
    partial=O.advance(b, O.Sweep([V(0, 0.2), V(0.068, 0.132)], true))
    @test !isempty(O.imprints(partial.mesh))
    @test all(s->s.a[1]<0.11 && s.b[1]<0.11, O.imprints(partial.mesh))
    @test isempty(O.imprints(b.mesh))
    @test_throws ArgumentError O.advance(partial, b.held)
    spread=O.advance(partial, O.Unfold())
    @test length(O.bench_info(spread).panels)==1
    @test !isempty(O.imprints(spread.mesh))
    pinned=O.advance(spread, O.Anchor(V(0.1, 0.05), false))
    @test_throws ArgumentError O.advance(pinned, O.Flip())
    stroke=O.Sweep([V(0, 0.2), V(0.2, 0)], true)
    let history=O.append_op(held, stroke)
        for name in ("unfold", "flip")
            next, _, (meta, bytes)=O.respond(history, nothing, cmd("commit", (; op = name)), UInt32(5))
            info=JSON.parse(meta)
            sheet=O.active(next)
            @test sheet.spread && sheet.back==(name=="flip")
            @test length(info["bench"]["panels"])==2
            @test 2<=length(info["motion"])<=24
            @test all(f->length(f)==3length(sheet.mesh.positions), info["motion"])
            @test bytes==O.mesh_bytes(sheet.mesh, UInt32(5))
            @test all(p->iszero(p[3]), sheet.mesh.positions)
            @test all(s->0<s.angle<=0.32, O.imprints(sheet.mesh))
            history=next
        end
        restored=O.read_history(JSON.parse(JSON.json(O.document(history))))
        @test O.active(restored).mesh.positions==O.active(history).mesh.positions
        @test O.active(restored).mesh.rest_angles==O.active(history).mesh.rest_angles
        @test O.active(restored).back
        @test O.active(restored).mesh.positions[1]==O.Offset3(0.2, 0, 0)
    end
end

@testitem "From blank stock to four physical layers without construction guides" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function heights(m, at)
        z=Float64[]
        for (i, j, k) in m.triangles
            p=m.positions[i]
            a, b=m.positions[j]-p, m.positions[k]-p
            d=at-V(p[1], p[2])
            area=O._cross2(a, b)
            abs(area)>1e-12 || continue
            s, t=O._cross2(d, b)/area, O._cross2(a, d)/area
            min(s, t, 1-s-t)>0 && push!(z, p[3]+s*a[3]+t*b[3])
        end
        return sort!(z)
    end
    for reverse in (true, false)
        b=O.active(O.History())
        @test all(iszero, b.mesh.rest_angles)
        @test length(b.mesh.positions)==49
        for y in (reverse ? (0.2, 0.0) : (0.0, 0.2))
            at, target=V(0, y), V(0.2, 0.2-y)
            held=O.advance(b, O.PointGrip(at, target, 1.0))
            @test all(s->abs(s.angle)<=0.32, O.imprints(held.mesh))
            pressed=O.advance(held, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true))
            b=O.advance(pressed, O.Unfold())
            @test length(b.mesh.positions)>length(held.mesh.positions)
            @test all(s->s.kind=="valley", O.imprints(b.mesh))
        end
        @test length(O.bench_info(b).panels)==4
        src=reverse ? 0.2 : 0.0
        held=O.advance(O.advance(b, O.Flip()), O.EdgeGrip(V(0.09, src), V(0.09, 0.2-src), 1.0))
        pressed=O.advance(held, O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true))
        b=O.advance(O.advance(pressed, O.Unfold()), O.Flip())
        @test length(O.bench_info(b).panels)==6
        @test any(s->s.kind=="mountain", O.imprints(b.mesh))
        @test isempty(b.scores)
        clamp=O.Anchor(V(0.1, 0.032), true)
        base=O.advance(b, clamp)
        fixed=base.mesh.pinned
        @test 3<count(fixed)<length(fixed)÷2
        @test_throws ArgumentError O.advance(base, O.Unfold())
        # A new panel-local mark must stay in the upper flap. This is
        # an independent branch, never a prerequisite of the collapse.
        cut=O.advance(base, O.Mark(
            V(0.1, 0.17), V(0.05, 0.15), V(0.15, 0.15), MOUNTAIN, true))
        @test length(O.bench_info(cut).panels)==7
        @test all(p->p[2]>=0.1-1e-12, (only(cut.scores).a, only(cut.scores).b))
        b=base
        for (u, v, x, y, z) in ((0, 0.1, 0.065, -0.055, 0.04),
            (0.2, 0.1, -0.065, -0.055, 0.014), (0.1, 0.2, 0, -0.15, -0.06))
            at=V(reverse ? 0.2-u : u, v)
            b=O.advance(b, O.Pull(at, [X(reverse ? -x : x, y, z)*t for t in 0.1:0.1:1.0]))
            @test b.mesh.positions[fixed]==base.mesh.positions[fixed]
        end
        b=O.advance(b, O.Press())
        @test isempty(b.scores)
        b=O.advance(O.advance(b, clamp), O.Settle())
        @test isempty(b.anchors) && !any(b.mesh.pinned)
        m=b.mesh
        @test maximum(last, m.positions)<0.025
        @test b.contacts>0
        w=O.ShellWork(m)
        gap=O.contact!(
            w.gradient, nothing, m.positions, w.contact, O.CONTACT_GAP, O.CONTACT_K)[3]
        @test 0.0008<gap<=O.CONTACT_GAP
        @test maximum(abs(sqrt(sum(abs2, m.positions[i]-m.positions[j])/sum(abs2, m.rest_uv[i]-m.rest_uv[j]))-1)
        for (i, j) in w.contact.edges)<0.005
        for x in (0.062, 0.143)
            z=heights(m, V(x, 0.023))
            @test length(z)==4
            @test all(>(0.0008), diff(z))
        end
    end
end

@testitem "Reverse the order and press across an existing bend" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    for y in (0.0, 0.2)
        b=O.active(O.History())
        b=O.advance(b, O.EdgeGrip(V(0.08, 0.2), V(0.08, 0), 1.0))
        b=O.advance(b, O.Sweep([V(0, 0.1), V(0.2, 0.1)], true))
        b=O.advance(O.advance(b, O.Unfold()), O.Flip())
        for v in (y, 0.2-y)
            held=O.advance(b, O.PointGrip(V(0, v), V(0.2, 0.2-v), 1.0))
            b=O.advance(held, O.Sweep([V(0, 0.2-v), V(0.2, v)], true))
            b=O.advance(b, O.Unfold())
        end
        @test isempty(b.scores)
        @test length(O.bench_info(b).panels)==6
        @test all(s->(s.kind=="valley")==isapprox(s.a[2], s.b[2]; atol = 1.e-9), O.imprints(b.mesh))
    end
end
