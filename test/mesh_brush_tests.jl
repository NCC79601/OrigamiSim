@testitem "Material brush positions are replayable, confined to the starting cell and shape preserving" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    h=O.append_op(O.History(), O.Score(V(0.1, 0), V(0.1, 0.2), VALLEY))
    h=O.append_op(h, O.Anchor(V(0.15, 0.04), true))
    h=O.append_op(h, O.Anchor(V(0.04, 0.02), false, V[], true))
    b=O.active(h)
    m=b.mesh
    n=length(m.positions)
    path=[V(0.015, 0.13), V(0.081, 0.137), V(0.18, 0.126)]
    op=O.RefineMesh(V[], true, path, 0.024)
    result=O.append_op(h, op)
    new=O.active(result).mesh
    @test n<length(new.rest_uv)<=n+96
    @test all(p->p[1]<0.10 && O._mesh_distance2(p, path)<=0.024^2+1e-15, new.rest_uv[(n + 1):end])
    @test new.rest_uv[1:n]==m.rest_uv
    @test new.positions[1:n]==m.positions
    @test new.pinned[1:n]==m.pinned
    @test !any(new.pinned[(n + 1):end])
    @test sheet_area(new)≈sheet_area(m)
    @test O._min_altitude(new)>=0.001-1e-14
    @test new.hinge_edges==O._extract_hinge_edges(new.triangles)
    marked(q) = [(q.rest_uv[i], q.rest_uv[j], q.crease_kinds[e], q.rest_angles[e])
                 for (e, (i, j, k, l)) in pairs(q.hinge_edges) if !iszero(q.rest_angles[e])]
    @test marked(m)==marked(new)
    untouched(q) = filter(f->all(i->q.rest_uv[i][1]>=0.1, f), q.triangles)
    @test untouched(new)==untouched(m)
    raw=O.JSON.parse(O.JSON.json(O.document(result)))
    replay=O.active(O.read_history(raw)).mesh
    @test replay.triangles==new.triangles
    @test replay.rest_uv==new.rest_uv
    @test replay.positions==new.positions
    @test replay.pinned==new.pinned
    @test_throws ArgumentError O.refine_sheet(b, V[]; quality = true, path, radius = 0.0001)
    @test_throws ArgumentError O.refine_sheet(
        b, V[]; quality = true, path = [V(-0.01, 0.04)], radius = 0.02)
    @test_throws ArgumentError O.refine_sheet(
        b, [V(0.15, 0.1)]; quality = true, path = [V(0.02, 0.04)], radius = 0.01)

    # A deformed chart and live material stitches must keep their original
    # interpolation, including velocities across a former edge.
    bent=deepcopy(b)
    r=bent.mesh
    for (i, (u, v)) in pairs(r.rest_uv)
        r.positions[i]=X(u, v, 0.2u*v)
        r.velocities[i]=X(0.5u*v, v, u)
    end
    p, q=V(0.064, 0.13), V(0.064, 0.1298)
    push!(bent.bonds, O.FaceBond(p, q, [(p, q)], V[], V[], V[], V[]))
    finer=O.advance(bent, op)
    f=finer.mesh
    @test finer.bonds==bent.bonds
    @test length(f.positions)>n
    for p in f.rest_uv[(n + 1):end]
        id=O.bench_node(f, p)
        face=O._hit_face(r, p)
        @test isapprox(f.positions[id], O._pin_sample(r.rest_uv, r.positions, face, p); atol = 1e-13)
        @test isapprox(f.velocities[id], O._pin_sample(r.rest_uv, r.velocities, face, p); atol = 1e-13)
    end
    function stitch(state)
        w=O.bond_work(state.mesh, state.bonds)
        return O._bond_delta(state.mesh.positions, only(w.samples))
    end
    @test isapprox(stitch(bent), stitch(finer); atol = 1e-13)
end

@testitem "Quality sampling reduces stock-grid alignment without directional marks" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    b=O.active(O.History())
    legacy=O.refine_sheet(b, V[]).mesh
    sampled=O.refine_sheet(b, V[]; quality = true)
    new=sampled.mesh
    @test length(new.positions)==length(legacy.positions)
    function alignment(m)
        edges=O.ContactData(m).edges
        aligned=count(edges) do (i, j)
            x, y=m.rest_uv[i]-m.rest_uv[j]
            abs(sin(4atan(y, x)))<sind(20.0)
        end
        return aligned/length(edges)
    end
    @test alignment(new)<0.65alignment(legacy)
    @test all(t->first(O._face_shape(new.rest_uv, t...))>=sind(16.0), new.triangles)
    @test all(iszero, new.rest_angles)
    @test all(==(FLAT), new.crease_kinds)
    @test O._min_altitude(new)>=0.001
    @test O._min_altitude(O.refine_sheet(sampled, V[]; quality = true).mesh)>=0.001
    dab=O.refine_sheet(b, V[]; quality = true, path = [V(0.05, 0.05)], radius = 0.004)
    @test all(p->sum(abs2, p-V(0.05, 0.05))<=0.004^2+1e-14, dab.mesh.rest_uv[50:end])
    picked=O.refined_pull_mesh(b, V(0.05, 0.05); quality = true)
    @test length(picked.positions)>length(b.mesh.positions)
    @test picked.positions!=O.refined_pull_mesh(b, V(0.05, 0.05)).positions
    @test all(iszero, picked.rest_angles)
end

@testitem "Adaptive pressure recovers only its own free samples and reindexes motion" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    b=O.refine_sheet(O.active(O.History()), V[]; quality = true,
        path = [V(0.056, 0.047)], radius = 0.019)
    m=b.mesh
    n=length(m.positions)
    for (i, (u, v)) in pairs(m.rest_uv)
        t=(u-0.10)/0.075
        m.positions[i]=X(0.10+0.075sin(t), v, 0.075*(1-cos(t)))
    end
    motion=O.Motion(m.positions)
    O.sample_motion!(motion, m.positions)
    r=O.adaptive_pressure(b, V[]; quality = true, dense = true, motion)
    @test n<length(r.positions)<=n+18
    p=O.pressure_pass(b, r, V[]; quality = true, dense = true, motion)
    @test length(r.positions)<=length(p.positions)<=n+36
    @test motion.frames[1]≈p.positions
    p.positions .= [X(u, v, 0) for (u, v) in p.rest_uv]
    p.pinned[n + 1]=true
    c=O.compact_pressure(b, p, m; motion, quality = true)
    @test length(c.positions)==n+1
    @test c.rest_uv[1:n]==m.rest_uv
    @test c.rest_uv[end]==p.rest_uv[n + 1] && c.pinned[end]
    @test motion.frames[1][1:n]==m.positions
    @test all(f->length(f)==n+1, motion.frames)
    @test all(iszero, c.rest_angles)
end

@testitem "Automatic refinement and a brush stroke keep the hand-folded stack usable" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    let h=O.History()
        for y in (0.0, 0.2)
            h=O.append_op(h, O.PointGrip(V(0, y), V(0.2, 0.2-y), 1.0))
            h=O.append_op(h, O.Sweep([V(0.002, 0.2-y), V(0.198, y)], true, true, true))
            h=O.append_op(h, O.Unfold(true))
        end
        for op in (O.Flip(), O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true),
            O.Sweep([V(0.002, 0.1), V(0.198, 0.1)], true, true, true), O.Unfold(true), O.Flip(),
            O.Anchor(V(0.1, 0.032), true), O.Pull(
            V(0, 0.1), [X(0.065, -0.08, 0.018)], true, V[], true),
            O.Pull(V(0.2, 0.1), [X(-0.065, -0.08, 0.018)], true, V[], true))
            h=O.append_op(h, op)
        end
        b=O.active(h)
        motion=O.Motion(b.mesh.positions)
        base=O.advance(b, O.Lower([V(0.1, 0.167)], true, true, true), motion)
        @test maximum(last, base.mesh.positions)<0.01
        @test length(base.sampling.mesh.rest_uv)<length(base.mesh.positions)<=length(base.sampling.mesh.rest_uv)+32
        @test all(f->length(f)==length(base.mesh.positions), motion.frames)
        @test all(f->all(p->all(isfinite, p), f), motion.frames[1:motion.used])
        @test length(O.lip_sites(base))==2
        brushed=O.advance(base, O.RefineMesh(V[], true, [V(0.07, 0.19), V(0.134, 0.19)], 0.020))
        @test length(brushed.mesh.positions)>length(base.mesh.positions)
        @test length(O.lip_sites(brushed))==2
        @test isempty(brushed.scores)
        # A material guide must cut the same piecewise-linear sheet even
        # if the previous loading action added post-seating samples.
        @test O._cut_basis(brushed)===brushed.mesh
        @test O._cut_basis(base)===base.sampling.mesh
        guided=O.advance(base, O.Mark(
            V(0.1, 0.166), V(0.1, 0.1), V(0.1, 0.2), MOUNTAIN, false))
        @test guided.mesh.positions==base.sampling.mesh.positions
        @test guided.anchors==base.anchors
        @test guided.mesh.pinned==base.sampling.mesh.pinned
        for mark in (O.Mark(V(2/30, 5/30), V(0.05, 0.15), V(0.1, 0.15), VALLEY, true),
            O.Mark(V(1/30, 4/30), V(0.05, 0.15), V(0.05, 0.1), VALLEY, true))
            guided=O.advance(guided, mark)
        end
        @test length(guided.scores)==3
        @test O._min_altitude(guided.mesh)>=O.ADAPT_ALTITUDE
        for (state, index) in ((base, 1), (brushed, 2))
            at=O.lip_sites(state)[index].at
            lifted=O.advance(state, O.LipGrip(at, 1.0, false))
            @test maximum(last, lifted.mesh.positions)>0.08
            open=O.advance(lifted, O.LipGrip(at, 1.0, true))
            @test open.mesh.rest_angles==lifted.mesh.rest_angles
            @test open.mesh.crease_kinds==lifted.mesh.crease_kinds
            result=O.advance(open, O.Press(false, true, true, true))
            @test maximum(last, result.mesh.positions)<0.018
            @test O._edge_strain_ok(result.mesh, O.ShellWork(result.mesh, result))
        end
    end
end

@testitem "An earlier fine cut cannot freeze distant adaptive patches" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    b=O.active(O.History())
    m=b.mesh
    edges=O.ContactData(m).edges
    i, j=first(edges)
    split=Dict((i, j)=>0.022)
    @test isnothing(O._adapt_edges(m, edges, split))
    fine=O._adapt_edges(m, edges, split; min_altitude = 0.0004)
    @test 0.0004<=O._min_altitude(fine)<0.001
    small=filter(tri->maximum(tri)>length(m.positions), fine.triangles)
    state=O.bench_result(b, fine, O.ShellWork(fine, b))
    a=O.refined_pull_mesh(state, V(0.15, 0.16); quality = true)
    c=O.refine_sheet(state, V[]; quality = true, path = [V(0.145, 0.158)], radius = 0.022).mesh
    marked=O.refine_score(fine, O.Score(V(0.155, 0), V(0.155, 0.2), VALLEY, true))
    for q in (a, c, marked)
        @test length(q.rest_uv)>length(fine.rest_uv)
        @test all(t->t in q.triangles, small)
        @test O._children_safe(q.rest_uv, q.triangles, length(fine.positions))
    end
end
