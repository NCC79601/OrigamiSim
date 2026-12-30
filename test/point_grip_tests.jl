@testitem "A local grip carries a corner across a blank sheet and releases without scoring" tags=[:unit] begin
    using OrigamiSim: PointUV, ShellWork, Motion, adapt_grip, point_grip!, release_point!,
                      contact!, CONTACT_GAP, CONTACT_K, POINT_CEILING
    spec=paper_spec(:square)
    blank=create_rect_mesh(spec; nx = 6, ny = 6)
    for u in (0.0, spec.width), v in (0.0, spec.height)

        at=PointUV(u, v)
        target=PointUV(spec.width-u, spec.height-v)
        m=adapt_grip(blank, at, target)
        initial=copy(m.positions)
        source=only(findall(==(at), m.rest_uv))
        destination=only(findall(==(target), m.rest_uv))
        w=ShellWork(m)
        point_grip!(m, w, at, target, 1.0)
        @test m.pinned[source] && m.pinned[destination]
        @test w.p.pinned==m.pinned
        @test m.positions[destination]==initial[destination]
        @test all(iszero, m.rest_angles) && all(==(FLAT), m.crease_kinds)
        @test maximum(last, m.positions)<POINT_CEILING+0.00025
        d=m.positions[source]-m.positions[destination]
        @test hypot(d[1], d[2]) < 0.0002
        @test 0.8CONTACT_GAP<d[3]<1.2CONTACT_GAP
        _, _, gap=contact!(
            zero(initial), nothing, m.positions, w.contact, CONTACT_GAP, CONTACT_K)
        @test gap>0.8CONTACT_GAP
        @test maximum(abs(sqrt(sum(abs2, m.positions[i]-m.positions[j]) /
                               sum(abs2, initial[i]-initial[j]))-1)
        for (i, j) in w.contact.edges)<0.005
        # The mesh contains a possible bend but no preferred rest angle.
        # Test the measured dihedral of every segment on the material bisector.
        onbend(p) = abs(sum(abs2, p-at)-sum(abs2, p-target))<1e-12
        turns=[dihedral_angle((m.positions[i] for i in edge)...)
               for edge in m.hinge_edges
               if onbend(m.rest_uv[edge[1]]) && onbend(m.rest_uv[edge[2]])]
        @test !isempty(turns)
        @test all(t->deg2rad(165)<t<pi, turns)
        motion=Motion(m.positions)
        release_point!(m, w, at, target; motion)
        @test motion.used>1
        @test !m.pinned[source] && m.pinned[destination]
        @test m.pinned==w.p.pinned
        @test all(iszero, m.rest_angles)
        @test maximum(p->maximum(abs, p), m.positions-initial)<0.0003
    end
end

@testitem "Arbitrary registration, edge targets and interior pickups" tags=[:unit] begin
    using OrigamiSim: PointUV, ShellWork, adapt_grip, point_grip!, _cross2

    # Evaluate a material point on the actual triangular surface. The
    # nearest vertex can be several millimetres away from an interior pick.
    function sample(m, p)
        uv, x=m.rest_uv, m.positions
        for (a, b, c) in m.triangles
            e, f, r=uv[b]-uv[a], uv[c]-uv[a], p-uv[a]
            s, t=_cross2(r, f)/_cross2(e, f), _cross2(e, r)/_cross2(e, f)
            if min(s, t, 1-s-t)>=-1e-12
                return x[a]+s*(x[b]-x[a])+t*(x[c]-x[a])
            end
        end
        error("Material point outside mesh")
    end
    blank=create_rect_mesh(paper_spec(:square); nx = 6, ny = 6)
    for (u, v) in (((0.0, 0.0), (0.16, 0.12)), ((0.0, 0.0), (0.2, 0.1)),
        ((0.033, 0.11), (0.17, 0.09)), ((0.04, 0.07), (0.14, 0.17)))
        at, target=PointUV(u), PointUV(v)
        m=adapt_grip(blank, at, target)
        point_grip!(m, ShellWork(m), at, target, 1.0)
        d=sample(m, at)-sample(m, target)
        @test hypot(d[1], d[2])<0.001
        @test 0.0006<d[3]<0.002
        @test maximum(dihedral_angle((m.positions[j] for j in edge)...)
        for edge in m.hinge_edges)>deg2rad(165)
        @test all(iszero, m.rest_angles)
    end
end

@testitem "Point grip respects the exposed face, existing memory and explicit pins" tags=[:unit] begin
    using OrigamiSim: PointUV, Offset3, ShellWork, adapt_grip, point_grip!, release_point!,
                      PRESSED

    base=create_rect_mesh(paper_spec(:square); nx = 6, ny = 6)
    at, target=PointUV(0.0, 0.0), PointUV(0.2, 0.2)
    m=adapt_grip(base, at, target)
    for (i, p) in pairs(m.rest_uv)
        m.positions[i]=Offset3(0.2-p[1], p[2], 0.0)
    end
    # A previous stroke across the open sheet retains signed memory.
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        if m.rest_uv[i][1]==m.rest_uv[j][1]==0.1
            m.rest_angles[e]=0.32
            m.crease_kinds[e]=PRESSED
        end
    end
    angle=copy(m.rest_angles)
    kind=copy(m.crease_kinds)
    @test any(==(PRESSED), kind)
    i, j=only(findall(==(at), m.rest_uv)), only(findall(==(target), m.rest_uv))
    m.pinned[j]=true
    goal=m.positions[j]
    function trial(progress)
        q=deepcopy(m)
        point_grip!(q, ShellWork(q), at, target, progress)
        return q
    end
    half=trial(0.4)
    @test half.positions[i][3]>0.08
    @test half.positions==trial(0.4).positions
    held=trial(1.0)
    @test held.positions[j]==goal
    @test maximum(abs, held.positions[i]-goal)<0.002
    @test minimum(dihedral_angle((held.positions[k] for k in edge)...)
    for edge in held.hinge_edges)<-deg2rad(165)
    @test held.rest_angles==angle && held.crease_kinds==kind
    release_point!(held, ShellWork(held), at, target)
    @test held.pinned[j] && !held.pinned[i]
    @test held.positions[j]==goal
    @test held.rest_angles==angle && held.crease_kinds==kind
    @test_throws ArgumentError trial(0.0)
    @test_throws ArgumentError trial(1.1)
    @test_throws ArgumentError point_grip!(m, ShellWork(m), at, at, 1.0)
    @test_throws ArgumentError point_grip!(m, ShellWork(m), at, PointUV(0.21, 0), 1.0)
    m.pinned[i]=true
    @test_throws ArgumentError trial(0.4)
end

@testitem "Loose corner pickups tolerate a changing registration without scoring" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    blank=O.active(O.History())
    corner=O.advance(blank, O.PointGrip(V(0, 0), V(0.2, 0.2), 1.0))
    stroke=O.Sweep([V(0, 0.2), V(0.2, 0)], true)
    spread=O.advance(O.advance(corner, stroke), O.Unfold())

    # These UV registrations and lifts were sampled during two successive
    # fourteen-step diagonal drags. The second stroke crosses a soft hinge.
    function check(b, at, target, progress)
        m=O.adapt_grip(b.mesh, at, target)
        w=O.ShellWork(m)
        memory=copy(m.rest_angles)
        source=only(findall(==(at), m.rest_uv))
        O.point_grip!(m, w, at, target, progress)
        @test O._edge_strain_ok(m, w)
        @test m.pinned[source] && m.positions[source][3]>0.01
        @test m.rest_angles==memory
        @test w.p.pinned==m.pinned
        return m
    end
    for (u, v, p) in ((0.10857630113392384, 0.09079414850383084, 0.6693473449939773),
        (0.12187938665877501, 0.10437946573587033, 0.6859790154650758),
        (0.13542299290015178, 0.11811260540003364, 0.6989134741405904),
        (0.1768532671321599, 0.15984680735441664, 0.7246943482875927),
        (0.19082042395176005, 0.17387041367686126, 0.7306144070778723))
        check(blank, V(0, 0), V(u, v), p)
    end
    for (u, v, p) in ((0.0194155544881886, 0.17361029704976214, 0.5442318910906019),
        (0.0388311089763772, 0.14722059409952426, 0.5442318910906019),
        (0.09322682958729092, 0.09239417325415333, 0.6701908212808897))
        check(spread, V(0, 0.2), V(u, v), p)
    end
    at=V(0, 0)
    target=V(0.13542299290015178, 0.11811260540003364)
    op=O.PointGrip(at, target, 0.6989134741405904)
    held=O.advance(blank, op)
    replay=O.advance(blank, op)
    @test held.mesh.positions==replay.mesh.positions
    @test held.mesh.pinned==replay.mesh.pinned
    released=O.advance(held, O.Settle())
    @test !any(released.mesh.pinned) && isempty(O.imprints(released.mesh))

    # A user pin on the moving flap must not retreat with the hand.
    fixed=O.advance(blank, O.Anchor(V(0.033, 0.033), false))
    @test_throws ArgumentError O.advance(fixed, op)
    @test count(fixed.mesh.pinned)==1
end
