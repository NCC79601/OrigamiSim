@testitem "Improving a spread mesh preserves material state and removes narrow fans" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function angles(m)
        uv=m.rest_uv
        return map(m.triangles) do t
            minimum(1:3) do i
                a, b, c=t[i], t[mod1(i+1, 3)], t[mod1(i+2, 3)]
                u, v=uv[b]-uv[a], uv[c]-uv[a]
                rad2deg(atan(O._cross2(u, v), sum(u .* v)))
            end
        end
    end
    function marks(m)
        return [(i, j, m.crease_kinds[e], m.rest_angles[e])
                for (e, (i, j, _, _)) in pairs(m.hinge_edges)
                if m.crease_kinds[e]!=FLAT || !iszero(m.rest_angles[e])]
    end
    function boundary(m)
        edges=Set(O.ContactData(m).edges)
        return setdiff(edges, Set(t[1:2] for t in m.hinge_edges))
    end
    for alternate in (false, true)
        base=create_rect_mesh(paper_spec(:square); nx = 6, ny = 6, alternating = alternate)
        @test O.improve_mesh(base)===base
    end

    # Splitting the long crease gives a fan of right and obtuse triangles.
    # Record the fold before spreading, with both paper orientations.
    base=O.active(O.History())
    held=O.advance(base, O.EdgeGrip(V(0.1, 0.2), V(0.1, 0), 1.0, true))
    @test O.improve_mesh(held.mesh)===held.mesh
    released=O.advance(held, O.Sweep([V(0, 0.1), V(0.2, 0.1)], true, true, true))
    spread=O.advance(released, O.Unfold())
    for b in (spread, O.advance(spread, O.Flip()))
        m=b.mesh
        original=copy(m.triangles)
        r=@inferred O.improve_mesh(m)
        @test minimum(angles(m))<20
        @test minimum(angles(r))>25
        @test O._min_altitude(r)>O._min_altitude(m)
        @test m.triangles==original
        @test r.triangles!=original
        @test length(r.triangles)==length(original)
        @test r.hinge_edges==O._extract_hinge_edges(r.triangles)
        @test r.rest_uv==m.rest_uv && r.positions==m.positions
        @test r.pinned==m.pinned && r.velocities==m.velocities
        @test sheet_area(r)≈sheet_area(m)
        @test boundary(m)==boundary(r)
        @test !isempty(marks(m)) && marks(r)==marks(m)
        @test O.improve_mesh(r)===r
        @test O.improve_mesh(m).triangles==r.triangles
        @test O.contact!(zero(r.positions), nothing, r.positions, O.ContactData(r),
            O.CONTACT_GAP, O.CONTACT_K)[2]==0
    end
    m=spread.mesh
    # A coplanar stack or a moving sheet must not change topology.
    stacked=deepcopy(m)
    stacked.positions .= [X(u, min(v, 0.2-v), 0) for (u, v) in stacked.rest_uv]
    @test O.improve_mesh(stacked)===stacked
    moving=deepcopy(m)
    moving.velocities[1]=X(0, 0, 0.001)
    @test O.improve_mesh(moving)===moving

    edges(m) = Set(t[1:2] for t in m.hinge_edges)
    removed=setdiff(edges(m), edges(O.improve_mesh(m)))
    @test !isempty(removed)
    for (kind, angle) in ((VALLEY, 0.32), (MOUNTAIN, -0.32), (PRESSED, 0.0), (FLAT, 0.7))
        tagged=deepcopy(m)
        for (e, (i, j, _, _)) in pairs(tagged.hinge_edges)
            (i, j) in removed || continue
            tagged.crease_kinds[e]=kind
            tagged.rest_angles[e]=angle
        end
        @test marks(O.improve_mesh(tagged))==marks(tagged)
    end
    i, j=minimum(removed)
    pinned=deepcopy(m)
    pinned.pinned[i]=true
    @test (i, j) in edges(O.improve_mesh(pinned))
    @test O.improve_mesh(pinned).pinned==pinned.pinned
    # An unmarked radial edge at a branched hinge is still needed for
    # subsequent folds. Protect it even if it would improve a local angle.
    junction=deepcopy(m)
    centre=argmax(v->count(t->v in t[1:2], m.hinge_edges), (i, j))
    for (e, (a, b, _, _)) in pairs(junction.hinge_edges)
        centre in (a, b) && (a, b)!=(i, j) || continue
        junction.crease_kinds[e]=PRESSED
    end
    @test (i, j) in edges(O.improve_mesh(junction))
end
