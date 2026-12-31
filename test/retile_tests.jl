@testitem "Relaxed registered charts improve angles and disperse internal edge directions at equal vertex counts" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    function geometry(m)
        quality=sort([first(O._face_shape(m.rest_uv, t...)) for t in m.triangles])
        length_sum=0.0
        aligned=0.0
        moment=0.0im
        for (e, (i, j, _, _)) in pairs(m.hinge_edges)
            m.crease_kinds[e]==FLAT && iszero(m.rest_angles[e]) || continue
            x, y=m.rest_uv[i]-m.rest_uv[j]
            w=hypot(x, y)
            theta=atan(y, x)
            length_sum+=w
            abs(sin(4theta))<=sind(20.0) && (aligned+=w)
            moment+=w*cis(8theta)
        end
        return (; minimum = first(quality), tenth = quality[cld(end, 10)],
            aligned = aligned/length_sum,
            concentration = abs(moment)/length_sum)
    end

    square=O.History()
    scored=O.append_op(square, O.Mark(V(0.1, 0.1), V(0, 0.1), V(0.2, 0.1), VALLEY, false))
    relaxed=O.RefineMesh(V[], true, V[], 0.0, true)
    legacy=O.RefineMesh(V[], true, V[], 0.0)
    @test !haskey(O.record(legacy), :relax)
    @test O.record(relaxed).relax
    for h in (square, scored, O.History(:a4))
        old=O.active(h).mesh
        uv=copy(old.rest_uv)
        before=O.active(O.append_op(h, legacy)).mesh
        result=O.append_op(h, relaxed)
        b=O.active(result)
        m=b.mesh
        @test isnothing(b.sampling)
        @test length(m.positions)==length(before.positions)==length(uv)+96
        @test old.rest_uv==m.rest_uv[eachindex(uv)]==uv
        @test m.positions==O._spread_targets(m, false)
        @test m.hinge_edges==O._extract_hinge_edges(m.triangles)
        @test sheet_area(m)≈sheet_area(old)
        @test O._min_altitude(m)>=O.ADAPT_ALTITUDE
        left, right=geometry(before), geometry(m)
        @test right.minimum>left.minimum && right.minimum>sind(25.0)
        @test right.tenth>left.tenth
        @test right.aligned<left.aligned
        @test right.concentration<left.concentration
        replay=O.active(O.read_history(O.JSON.parse(O.JSON.json(O.document(result))))).mesh
        @test (replay.positions, replay.rest_uv, replay.triangles)==(
            m.positions, m.rest_uv, m.triangles)
    end
end

@testitem "A mesh brush respects the selected side, exact pins, creases and back registration" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    h=O.append_op(O.History(), O.Flip())
    h=O.append_op(h, O.Mark(V(0.1, 0.1), V(0.1, 0), V(0.1, 0.2), MOUNTAIN, false))
    h=O.append_op(h, O.Anchor(V(0.15, 0.04), true))
    h=O.append_op(h, O.Anchor(V(0.04, 0.02), false, V[], true))
    b=O.active(h)
    m=b.mesh
    n=length(m.rest_uv)
    path=[V(0.015, 0.13), V(0.081, 0.137), V(0.18, 0.126)]
    radius=0.024
    # Legacy sampling requires exact registration to retile. Supply the
    # same flat baseline, without the last bit of pin interpolation error.
    registered=deepcopy(b)
    registered.mesh.positions .= O._spread_targets(m, true)
    before=O.refine_sheet(registered, V[]; quality = true, path, radius)
    @test !isnothing(O.refine_sheet(b, V[]; quality = true, path, radius).sampling)
    after=O.refine_sheet(b, V[]; quality = true, path, radius, relax = true)
    r=after.mesh
    @test length(r.rest_uv)==length(before.mesh.rest_uv)>n
    @test all(p->p[1]<0.1 && O._mesh_distance2(p, path)<=radius^2+1e-15, r.rest_uv[(n + 1):end])
    @test r.rest_uv[1:n]==m.rest_uv
    @test r.positions[1:n]==m.positions
    @test r.velocities[1:n]==m.velocities
    @test r.pinned[1:n]==m.pinned
    @test after.anchors==b.anchors
    @test sheet_area(r)≈sheet_area(m)
    @test O._min_altitude(r)>=O.ADAPT_ALTITUDE
    protected(q) = [(i, j, q.crease_kinds[e], q.rest_angles[e])
                    for (e, (i, j, _, _)) in pairs(q.hinge_edges)
                    if q.crease_kinds[e]!=FLAT || !iszero(q.rest_angles[e])]
    @test !isempty(protected(m)) && protected(r)==protected(m)
    outside(q) = filter(t->all(i->q.rest_uv[i][1]>=0.1, t), q.triangles)
    @test outside(r)==outside(m)
    @test isnothing(after.sampling)
    # Old exact pins keep the roundoff from their barycentric interpolation.
    # Fresh samples sit exactly on the analytical back registration.
    targets=O._spread_targets(r, true)
    @test r.positions[(n + 1):end]==targets[(n + 1):end]
    @test all(i->maximum(abs, r.positions[i]-targets[i])<=8eps(0.2), 1:n)

    # A moving chart may still look perfectly flat. It must retain its
    # parent triangulation and the velocity interpolant across every edge.
    for field in (:velocities, :positions)
        moving=deepcopy(b)
        getfield(moving.mesh, field)[1]+=O.Offset3(0, 0, 0.0001)
        plain=O.refine_sheet(moving, V[]; quality = true, path, radius)
        safe=O.refine_sheet(moving, V[]; quality = true, path, radius, relax = true)
        @test safe.mesh.rest_uv==plain.mesh.rest_uv
        @test safe.mesh.triangles==plain.mesh.triangles
        @test safe.mesh.positions==plain.mesh.positions
        @test safe.mesh.velocities==plain.mesh.velocities
        @test !isnothing(safe.sampling)
    end
end
