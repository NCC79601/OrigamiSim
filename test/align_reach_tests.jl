@testitem "Local material witnesses straighten an existing supported reach band" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    # The bowed rows bias the spatial reach measurement by about 0.125 mm.
    # On an odd column count, a central cut still needs new interpolation sites.
    function bowed(two_ends)
        flat=create_rect_mesh(paper_spec(:square); nx = 5, ny = 4)
        cuts=Dict((27, 28)=>0.5)
        two_ends && (cuts[(3, 4)]=0.5)
        m=O._adapt_edges(flat, O.ContactData(flat).edges, cuts)
        for (i, p) in pairs(m.rest_uv)
            m.positions[i]+=X(0.00025sinpi(5p[2]), 0, 0)
        end
        m.pinned[6]=true
        m.pinned[end]=true
        # This worked hinge is outside the strip and must survive unchanged.
        m.crease_kinds[1]=PRESSED
        m.rest_angles[1]=0.7
        return m
    end
    path=[[X(0.1*(1-cospi(t)), 0, 0.1sinpi(t)+0.002t)] for t in 0.1:0.1:1.0]
    for two_ends in (false, true)
        m=bowed(two_ends)
        before=deepcopy(m)
        n=length(m.positions)
        strip=O._narrow_strip(m, 1, path)
        ids=(n + 1):length(strip.rest_uv)
        @test maximum(i->abs(strip.rest_uv[i][1]-0.1), ids)>0.0001
        out=O._align_reach(m, 1, path, strip)
        @test out!==strip
        @test length(out.positions)==length(strip.positions)
        @test all(i->abs(out.rest_uv[i][1]-0.1)<1e-12, ids)
        @test out.rest_uv[1:n]==m.rest_uv==before.rest_uv
        @test out.positions[1:n]==m.positions==before.positions
        @test out.pinned[1:n]==m.pinned==before.pinned
        @test out.velocities[1:n]==before.velocities
        @test O._min_altitude(out)>=O.PIN_LOCAL_ALTITUDE/2
        @test O._swept_strain_ok(out.positions, out.positions, out.rest_uv, O.ContactData(out).edges)
        @test count(==(PRESSED), out.crease_kinds)==1
        @test count(!iszero, out.rest_angles)==1
        @test out.rest_angles[1]==0.7
        @test O._align_reach(m, 1, path, strip).rest_uv==out.rest_uv
        @test O._align_reach(m, 1, path, m)===m
        @test O._align_reach(m, 1, [last(path)], strip)===strip
        straight=[[X(t, 0, 0)] for t in (0.05, 0.1, 0.2)]
        @test O._align_reach(m, 1, straight, strip)===strip
        @test O._align_reach(m, 1, reverse(path), strip)===strip
        @test O._align_reach(m, 1, [vcat(p, p) for p in path], strip)===strip
        loose=deepcopy(m)
        loose.pinned.=false
        @test O._align_reach(loose, 1, path, strip)===strip
        # The far target pin cannot replace a missing stationary witness.
        loose.pinned[6]=true
        @test O._align_reach(loose, 1, path, strip)===strip
        if !two_ends
            # A single end witness needs independent evidence at the other rim.
            loose.pinned.=m.pinned
            loose.pinned[6]=false
            @test O._align_reach(loose, 1, path, strip)===strip
        end
        # Do not silently extend an interior sample across untested material.
        middle=(; a = V(0.1, 0.07), b = V(0.1, 0.13))
        short=O._sample_chord(m, middle, O.PIN_LOCAL_ALTITUDE)
        @test n+2<=length(short.positions)<length(strip.positions)
        @test O._align_reach(m, 1, path, short)===short
        # A marked edge and a shallow old bend each veto resampling.
        e=only(findall(h->h[1:2]==(15, 16), m.hinge_edges))
        for (kind, angle) in ((PRESSED, 0.0), (FLAT, -0.1))
            worked=deepcopy(m)
            worked.crease_kinds[e]=kind
            worked.rest_angles[e]=angle
            existing=O._narrow_strip(worked, 1, path)
            @test O._align_reach(worked, 1, path, existing)===existing
        end
        # Expose the last two guards independently of the hand-reach test.
        a, b=V(0.1, 0), V(0.1, 0.2)
        @test O._reach_resample(m, strip, a, b)!==strip
        bent=deepcopy(m)
        for (i, p) in pairs(m.positions)
            p[2]>0.1 || continue
            t=p[2]-0.1
            bent.positions[i]=X(p[1], 0.1+t*cos(1.0), t*sin(1.0))
        end
        @test abs(O._bend_angle(bent, e))>0.9
        @test O._reach_resample(bent, strip, a, b)===strip
        taut=deepcopy(m)
        taut.positions[17]+=X(0.004, 0, 0)
        @test O._reach_resample(taut, strip, a, b)===strip
    end
end
