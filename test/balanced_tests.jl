@testitem "A hinge's curvature modes agree with actual dihedral bending" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    # Both the edge and its opposite vertices are oblique. This exercises
    # the mixed term and the phase of each angular harmonic.
    uv=V[(0.01, 0.03), (0.05, 0.04), (0.02, 0.05), (0.035, 0.01)]
    faces=[(1, 2, 3), (2, 1, 4)]
    edges=O._extract_hinge_edges(faces)
    flat=[X(u, v, 0) for (u, v) in uv]
    m=SheetMesh(uv, flat, zero(flat), faces, edges, [0.0], [FLAT], falses(4))
    mat=O.BENCH_MATERIAL
    physics=O.build_physics_data(m, mat)
    D=mat.youngs_modulus*mat.bending_thickness^3/(12*(1-mat.poisson^2))
    c=O._cylinder_modes(uv, only(edges))
    for angle in 0:15:165
        u=V(cosd(angle), sind(angle))
        k=0.01
        x=[X(p[1], p[2], 0.5k*sum(p .* u)^2) for p in uv]
        exact=only(physics.hinge_stiffness)*dihedral_angle(x...)^2/(k^2*D)
        estimate=c[1]+c[2]*cosd(2angle)+c[3]*sind(2angle)+
                 c[4]*cosd(4angle)+c[5]*sind(4angle)
        @test isapprox(exact, estimate; rtol = 2e-6, atol = 1e-12)
    end
end

@testitem "A balanced brush lowers measured cylinder bias without changing the parent shell" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    m=O.stock_grid(:square)
    n=length(m.rest_uv)
    m.pinned[3]=true
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=X(u, v, 0.2u*v)
        m.velocities[i]=X(v, u, u*v)
    end
    pivot=V(0.072, 0.085)
    level=O.SamplingLevel(Vector{V}[], [pivot], 0.035, true)
    function covered(mesh)
        uv=mesh.rest_uv
        return [O._mesh_covered(level, (uv[i]+uv[j])/2)
                for (i, j, _, _) in mesh.hinge_edges]
    end
    function bending(mesh)
        physics=O.build_physics_data(mesh, O.BENCH_MATERIAL)
        R=0.25
        ids=findall(covered(mesh))
        energies=map(0:5:175) do angle
            u=V(cosd(angle), sind(angle))
            v=V(-u[2], u[1])
            x=map(mesh.rest_uv) do p
                s=sum((p-pivot) .* u)/R
                X(R*sin(s), sum((p-pivot) .* v), R*(1-cos(s)))
            end
            sum(ids) do e
                i, j, k, l=mesh.hinge_edges[e]
                physics.hinge_stiffness[e]*dihedral_angle(x[i], x[j], x[k], x[l])^2/2
            end
        end
        return maximum(energies)/minimum(energies), sum(energies)/length(energies)
    end
    firstpass=O._isotropic_refine(m, level)
    r=O._balanced_refine(m, level)
    replay=O._balanced_refine(m, level)
    before, initial=bending(firstpass)
    after, final=bending(r)
    @test after<0.90before
    @test abs(final/initial-1)<0.1
    @test r.triangles==firstpass.triangles && r.hinge_edges==firstpass.hinge_edges
    @test covered(r)==covered(firstpass)
    @test r.rest_uv==replay.rest_uv && r.positions==replay.positions
    @test r.rest_uv[1:n]==m.rest_uv && r.positions[1:n]==m.positions
    @test r.velocities[1:n]==m.velocities && r.pinned[1:n]==m.pinned
    @test sheet_area(r)≈sheet_area(m)
    @test O._min_altitude(r)>=O.ADAPT_ALTITUDE
    for i in (n + 1):length(r.rest_uv)
        p=r.rest_uv[i]
        tri=O._hit_face(m, p)
        @test O._mesh_covered(level, p)
        @test isapprox(r.positions[i], O._pin_sample(m.rest_uv, m.positions, tri, p); atol = 1e-13)
        @test isapprox(r.velocities[i], O._pin_sample(m.rest_uv, m.velocities, tri, p); atol = 1e-13)
    end
    for face in r.triangles
        bound=min(sind(20.0), O._face_shape(firstpass.rest_uv, face...)[1])
        @test O._face_shape(r.rest_uv, face...)[1]>=bound-1e-12
    end
    @test O._balanced_refine(m, level; budget = 0)===m
    @test length(O._balanced_refine(m, level; budget = 4).rest_uv)==n+4
    fill!(m.pinned, true)
    @test O._balanced_refine(m, level)===m
end

@testitem "Sliding new samples retains an oblique folded chart and crease memory" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    m=O.stock_grid(:square)
    across=V(1, -1)/sqrt(2)
    for (i, p) in pairs(m.rest_uv)
        d=max(0.0, sum(p .* across))
        q=p+d*(cosd(148)-1)*across
        m.positions[i]=X(q[1], q[2], d*sind(148))
    end
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        all(k->sum(m.rest_uv[k] .* across)==0, (i, j)) || continue
        m.rest_angles[e]=-1.7
        m.crease_kinds[e]=PRESSED
    end
    m.pinned[1]=true
    level=O.SamplingLevel(Vector{V}[], [V(0.084, 0.078)], 0.040, true)
    firstpass=O._isotropic_refine(m, level)
    fine=O._balanced_refine(m, level)
    @test fine.rest_uv!=firstpass.rest_uv
    @test sheet_area(fine)≈sheet_area(m)
    @test fine.pinned[1]
    @test fine.rest_angles==firstpass.rest_angles
    @test fine.crease_kinds==firstpass.crease_kinds
    @test count(==(PRESSED), fine.crease_kinds)>count(==(PRESSED), m.crease_kinds)
    @test all(eachindex(fine.hinge_edges)) do e
        i, j, k, l=fine.hinge_edges[e]
        theta=dihedral_angle(fine.positions[i], fine.positions[j], fine.positions[k], fine.positions[l])
        expected=fine.crease_kinds[e]==PRESSED ? deg2rad(148.0) : 0.0
        isapprox(abs(theta), expected; atol = 1e-11)
    end
end

@testitem "Refining registered stock balances the chart and preserves exact planar coordinates" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    ratio(m) = O._mode_ratio(sum(e->O._cylinder_modes(m.rest_uv, e), m.hinge_edges))
    for paper in (:square, :a4)
        original=O.History(paper)
        for h in (original, O.append_op(original, O.Flip()))
            b=O.active(h)
            op=O.RefineMesh(V[], true, V[], 0.0, true, true, true)
            old=O.advance(b, O.RefineMesh(V[], true, V[], 0.0, true, true))
            refined=O.append_op(h, op)
            state=O.active(refined)
            m=state.mesh
            width=maximum(first, m.rest_uv)
            @test ratio(m)<ratio(old.mesh)
            @test ratio(m)<1.1
            @test m.positions==[X(b.back ? width-u : u, v, 0) for (u, v) in m.rest_uv]
            @test all(iszero, m.velocities)
            @test isnothing(state.sampling)
            @test sheet_area(m)≈sheet_area(b.mesh)
            @test O.active(O.read_history(JSON.parse(JSON.json(O.document(refined))))).mesh.rest_uv==m.rest_uv
        end
    end
end
