@testitem "Pressure resolves transverse curvature, with a local budget and reversible sampling" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    base=O.active(O.History())
    blank=O.adaptive_pressure(base, V[])
    @test blank.positions==base.mesh.positions && blank.positions!==base.mesh.positions

    # A cylindrical strip has one curvature direction. Rotate the same
    # test in material space to rule out a hard-coded diagonal preference.
    for axis in 1:2
        b=deepcopy(base)
        m=b.mesh
        for (i, p) in pairs(m.rest_uv)
            t=(p[axis]-0.1)/0.075
            mid=0.1+0.075sin(t)
            z=0.075*(1-cos(t))
            m.positions[i]=axis==1 ? X(mid, p[2], z) : X(p[1], mid, z)
        end
        n=length(m.positions)
        r=@inferred O.adaptive_pressure(b, V[])
        @test n<length(r.positions)<=n+6
        @test r.positions[1:n]==m.positions
        @test r.rest_uv[1:n]==m.rest_uv
        @test sheet_area(r)≈sheet_area(m)
        @test O._min_altitude(r)>=0.001
        @test all(iszero, r.rest_angles)
        parents=O._pressure_parents(m)
        function transverse(p)
            i, j=parents[p]
            axisdir=abs.(m.rest_uv[i]-m.rest_uv[j])
            return axisdir[axis]>=axisdir[3 - axis]-1e-12
        end
        @test all(transverse, r.rest_uv[(n + 1):end])
        @test O.adaptive_pressure(b, V[]).triangles==r.triangles
        at=V(0.1, 0.1)
        localmesh=O.adaptive_pressure(b, [at])
        @test length(localmesh.positions)>n
        # On an undivided sheet the picked triangle also belongs to
        # the load footprint, even when its far edge lies outside the disc.
        selected=O.pressure_patch(b, [at])
        @test all(p->all(i->i in selected, parents[p]), localmesh.rest_uv[(n + 1):end])

        motion=O.Motion(r.positions)
        O.sample_motion!(motion, r.positions)
        next=O.pressure_pass(b, r, V[]; motion)
        @test length(r.positions)<length(next.positions)<=n+12
        @test motion.frames[1]≈next.positions
        @test all(f->length(f)==length(next.positions), motion.frames)
        next.positions .= [X(u, v, 0) for (u, v) in next.rest_uv]
        compact=O.compact_pressure(b, next, m; motion)
        @test compact.triangles==m.triangles
        @test compact.rest_uv==m.rest_uv
        @test compact.positions==next.positions[1:n]
        @test motion.frames[1]==m.positions
        @test O.compact_pressure(b, compact, m)===compact
    end
end

@testitem "Compact only free, relaxed, unmarked and separated pressure samples" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    b=O.active(O.History())
    m=b.mesh
    n=length(m.positions)
    first=O._split_long_hinges(m, (i, j, k, l)->1.0, 0.025, 3)
    @test length(first.positions)==n+3
    @test O.compact_pressure(b, first, m).rest_uv==m.rest_uv
    v=n+2
    sample=first.rest_uv[v]
    function contains_sample(state, r)
        c=O.compact_pressure(state, r, m)
        return sample in c.rest_uv && c.positions[O.bench_node(c, sample)]==r.positions[v]
    end
    fixed=deepcopy(first)
    fixed.pinned[v]=true
    @test contains_sample(b, fixed)
    bent=deepcopy(first)
    bent.positions[v]+=X(0, 0, 0.002)
    @test contains_sample(b, bent)
    marked=deepcopy(first)
    edge=findfirst(t->v in t[1:2], marked.hinge_edges)
    marked.rest_angles[edge]=0.67
    c=O.compact_pressure(b, marked, m)
    @test 0.67 in c.rest_angles
    @test contains_sample(b, marked)
    # A neighbouring surface can touch a sample even when its own
    # triangle fan is perfectly planar. Keep that local contact stencil.
    contact=deepcopy(first)
    far=argmax(i->sum(abs2, m.rest_uv[i]-sample), 1:n)
    contact.positions[far]=first.positions[v]+X(0, 0, 0.0009)
    @test O._pressure_contact(contact, O.ContactData(contact).edges, v)
    @test contains_sample(b, contact)
    bound=deepcopy(b)
    push!(bound.bonds, O.FaceBond(
        sample, V(0.012, 0.02), [(sample, V(0.012, 0.02))], V[], V[], V[], V[]))
    @test contains_sample(bound, first)
    @test length(m.positions)==n && all(iszero, m.rest_angles)
end
