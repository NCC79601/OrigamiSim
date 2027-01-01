@testitem "A curled shared edge keeps both material charts and its memory" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    uv=V[(0, 0.02), (0.06, 0.02), (0.03, 0.04), (0.033, 0)]
    # Fold the second face almost back over the first, retaining clearance.
    x=X[(0, 0.02, 0), (0.06, 0.02, 0), (0.03, 0.04, 0),
        (0.033, 0.02+0.02cosd(1), 0.02sind(1))]
    v=[X(u*w, w, u) for (u, w) in uv]
    faces=[(1, 2, 3), (2, 1, 4)]
    hinges=O._extract_hinge_edges(faces)
    mask=BitVector([true, false, false, false])
    level=O.SamplingLevel([uv[[1, 2, 3]]], [V(0.03, 0.02)], 0.004, true)
    for kind in (MOUNTAIN, VALLEY, PRESSED, FLAT)
        old=SheetMesh(uv, x, v, faces, hinges, [-1.7], [kind], mask)
        m=O._isotropic_refine(old, level; budget = 1)
        @test length(m.rest_uv)==5 && length(m.triangles)==4
        @test m.rest_uv[1:4]==uv && m.positions[1:4]==x && m.velocities[1:4]==v
        @test m.pinned[1:4]==mask && !m.pinned[5]
        @test O._mesh_covered(level, m.rest_uv[5])
        t=first(m.rest_uv[5])/0.06
        @test 0<t<1 && m.rest_uv[5][2]==0.02
        @test m.positions[5]≈x[1]+t*(x[2]-x[1])
        @test m.velocities[5]≈v[1]+t*(v[2]-v[1])
        @test m.hinge_edges==O._extract_hinge_edges(m.triangles)
        inherited=findall(!iszero, m.rest_angles)
        @test length(inherited)==2
        for id in inherited
            @test m.rest_angles[id]==-1.7 && m.crease_kinds[id]==kind
            theta=dihedral_angle((m.positions[i] for i in m.hinge_edges[id])...)
            @test abs(theta)≈deg2rad(179) atol=1e-11
        end
        @test count(iszero, m.rest_angles)==2
        @test O.contact!(
            nothing, nothing, m.positions, O.ContactData(m), O.SEATED_GAP, O.CONTACT_K)[3]>1e-6
        @test length(old.rest_uv)==4 && old.rest_angles==[-1.7]
    end
end

@testitem "Local direction balancing refines the physical mesh deterministically" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    m=O.stock_grid(:square)
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=X(u, v, 0.2u*v)
        m.velocities[i]=X(v, u, u*v)
    end
    m.pinned[3]=true
    n=length(m.rest_uv)
    level=O.SamplingLevel(Vector{V}[], V[], 0.0, true)
    r=O._isotropic_refine(m, level)
    replay=O._isotropic_refine(m, level)
    @test length(r.rest_uv)==n+64
    @test r.rest_uv==replay.rest_uv && r.triangles==replay.triangles
    @test r.positions==replay.positions && r.velocities==replay.velocities
    @test r.pinned[1:n]==m.pinned
    @test O._isotropic_refine(m, level; budget = 0)===m
    @test length(O._isotropic_refine(m, level; budget = 5).positions)==n+5
    @test O._min_altitude(r)>=O.ADAPT_ALTITUDE
    @test sheet_area(r)≈sheet_area(m)
    @test all(t->O._face_shape(r.rest_uv, t...)[1]>=sind(18)-1e-12, r.triangles)
    # The first four axial moments measure repeated directions independently
    # of chart rotation. Weighting by length ignores a pure edge subdivision.
    function bias(q)
        uv=q.rest_uv
        es=O.ContactData(q).edges
        len(i, j) = sqrt(sum(abs2, uv[i]-uv[j]))
        total=sum(len(i, j) for (i, j) in es)
        return sum(abs2, sum(len(i, j)*O._edge_moments(uv[i], uv[j]) for (i, j) in es)/total)
    end
    @test bias(r)<0.7bias(m)
    for i in (n + 1):length(r.rest_uv)
        p=r.rest_uv[i]
        tri=O._hit_face(m, p)
        @test isapprox(r.positions[i], O._pin_sample(m.rest_uv, m.positions, tri, p); atol = 1e-13)
        @test isapprox(r.velocities[i], O._pin_sample(m.rest_uv, m.velocities, tri, p); atol = 1e-13)
    end
    # A brush smaller than the distance to any side still inserts a free node.
    centre=sum(i->m.rest_uv[i], last(m.triangles))/3
    brush=O.SamplingLevel(Vector{V}[], [centre], 0.004, true)
    captured=O._isotropic_refine(m, brush; budget = 1)
    @test captured.rest_uv[end]==centre
    @test !captured.pinned[end]
    @test all(i->O._mesh_covered(brush, captured.rest_uv[i]), (n + 1):length(captured.rest_uv))
    allfixed=deepcopy(m)
    fill!(allfixed.pinned, true)
    @test O._isotropic_refine(allfixed, brush)===allfixed
end

@testitem "A narrow fan admits a transverse spoke without creating a sliver" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function fan(h)
        uv=V[(0, 0), (0.04, 0), (0.02, h)]
        x=[X(u, v, 0) for (u, v) in uv]
        return SheetMesh(uv, x, zero(x), [(1, 2, 3)], NTuple{4, Int}[],
            Float64[], CreaseKind[], falses(3))
    end
    level=O.SamplingLevel(Vector{V}[], [V(0.02, 0)], 0.004, true)
    m=fan(0.002)
    out=O._isotropic_refine(m, level; budget = 1)
    @test length(out.positions)==4 && length(out.triangles)==2
    @test O._min_altitude(out)>=O.ADAPT_ALTITUDE
    @test minimum(f->O._face_shape(out.rest_uv, f...)[1], out.triangles)>=O._face_shape(m.rest_uv, 1, 2, 3)[1]-1e-12
    sliver=fan(0.0005)
    @test O._isotropic_refine(sliver, level)===sliver
end

@testitem "A small brush at a tapered corner adds interior bending freedom" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    # A 22.5 degree fan bounded by two already bent panels. Splitting
    # only the spokes would leave the selected tip effectively rigid.
    uv=V[(0, 0), (0.03333, 0), (0.01486, 0.00616), (0.00833, 0.00833),
        (0.00616, 0.01486), (0, 0.03333), (0.01667, 0.01667)]
    # Rotate each side isometrically about the diagonal.
    x=[X(u+v, (u-v)*cosd(35), abs(u-v)*sind(35))/sqrt(2) for (u, v) in uv]
    faces=[(1, 2, 3), (1, 3, 4), (1, 4, 5), (1, 5, 6), (4, 3, 7), (4, 7, 5)]
    hinges=O._extract_hinge_edges(faces)
    m=SheetMesh(uv, x, zero(x), faces, hinges, zeros(length(hinges)),
        fill(FLAT, length(hinges)), falses(length(uv)))
    panel=uv[[1, 3, 7]]
    level=O.SamplingLevel([panel], [V(0.00197, 0.00182)], 0.015, true)
    out=O._isotropic_refine(m, level)
    added=out.rest_uv[(length(uv) + 1):end]
    @test all(p->O._mesh_covered(level, p), added)
    @test any(p->O.in_panel(panel, p; strict = true), added)
    @test O._min_altitude(out)>=O.ADAPT_ALTITUDE
end
