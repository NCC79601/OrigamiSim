@testitem "A narrow strip can recover a missed crossing without changing old material" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    path=[[X(0.04, 0.0, 0.002)]]
    op=O.MoveHands(path, :soft, true, true, true, true, true, true)
    raw=JSON.parse(JSON.json(O.record(op)))
    @test O.record(O.read_op(raw))==O.record(op)
    @test !O.read_op(merge(raw, Dict("narrow"=>false))).narrow
    @test_throws ArgumentError O.read_op(merge(raw, Dict("adaptive"=>false)))
    @test_throws ArgumentError O.read_op(merge(raw, Dict("narrow"=>1)))
    @test_throws ArgumentError O.read_op(merge(raw, Dict("forceOnly"=>false, "touch"=>"feather")))
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 2, ny = 2)
    for (i, p) in pairs(m.rest_uv)
        p[2]==0.1 || continue
        m.rest_uv[i]=V(p[1], 0.0012)
        m.positions[i]=X(p[1], 0.0012, 0.0)
    end
    n=length(m.rest_uv)
    v=O.bench_node(m, V(0, 0))
    m.pinned[end]=true
    m.rest_angles[1]=0.31
    m.crease_kinds[1]=O.PRESSED
    @test O._reach_strip(m, v, path)===m
    r=O._narrow_strip(m, v, path)
    @test n<length(r.rest_uv)<=n+32
    @test r.rest_uv[1:n]==m.rest_uv
    @test r.positions[1:n]==m.positions
    @test r.pinned[1:n]==m.pinned
    @test O._min_altitude(r)>=0.0002-1e-12
    @test all(a->a in (0.0, 0.31), r.rest_angles)
    @test 0.31 in r.rest_angles
    @test all(i->abs(r.rest_uv[i][1]-0.02005)<1e-9, (n + 1):length(r.rest_uv))
    @test O._narrow_strip(m, v, [[X(0.001, 0, 0)]])===m
end

@testitem "Only a supported, previously pressed hinge yields when opened flat" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    op=O.SeatSheet(:soft, 0.0016, true, true, true)
    raw=JSON.parse(JSON.json(O.record(op)))
    @test O.read_op(raw)==op
    @test !O.read_op(merge(raw, Dict("rework"=>false))).rework
    @test_throws ArgumentError O.read_op(merge(raw, Dict("transmit"=>false)))
    @test_throws ArgumentError O.read_op(merge(raw, Dict("rework"=>1)))
    @test !hasproperty(O.record(O.SeatSheet(:soft, 0.0016, true, true)), :rework)
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 3, ny = 3)
    for (i, r) in enumerate((2.9, -2.9, 0.30, 2.9, 2.9))
        m.crease_kinds[i]=i==4 ? O.VALLEY : O.PRESSED
        m.rest_angles[i]=r
    end
    fixed=copy(m.rest_angles)
    w=O.ShellWork(m)
    prior=deepcopy(m)
    O._rework_open!(m, prior, 0.0016, w, 0.0)
    @test m.rest_angles==fixed
    load=fill(3, length(m.positions))
    for i in m.hinge_edges[5]
        load[i]=0
    end
    O._open_memory!(m, prior, load)
    @test m.rest_angles[1:5]==[0.32, -0.32, 0.30, 2.9, 2.9]
    @test m.crease_kinds[1]==O.PRESSED && m.crease_kinds[4]==O.VALLEY
    @test all(iszero, m.rest_angles[6:end])
    # A crease that still stands up must retain its previous memory.
    i, j, k, l=m.hinge_edges[1]
    m.positions[k]+=O.Offset3(0, 0, 0.1)
    m.rest_angles[1]=2.8
    O._open_memory!(m, prior, fill(3, length(load)))
    @test m.rest_angles[1]==2.8
end

@testitem "Distant backing and newly rolled bends cannot create false shallow creases" tags=[:unit] begin
    const O=OrigamiSim
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 6, ny = 6)
    m.crease_kinds[1]=O.PRESSED
    m.rest_angles[1]=-2.9
    prior=deepcopy(m)
    m.crease_kinds[end]=O.PRESSED
    m.rest_angles[end]=2.95
    load=zeros(Int, length(m.positions))
    i, j, k, l=m.hinge_edges[1]
    load[i]=1
    load[end]=2
    O._open_memory!(m, prior, load)
    @test m.rest_angles[1]==-2.9
    @test m.crease_kinds[end]==O.FLAT && iszero(m.rest_angles[end])
    @test prior.rest_angles[1]==-2.9 && iszero(prior.rest_angles[end])
    load[k]=2
    O._open_memory!(m, prior, load)
    @test m.rest_angles[1]==-0.32
    @test prior.rest_angles[1]==-2.9
end

@testitem "A stalled platen can only squeeze bends already present before its descent" tags=[:unit] begin
    const O=OrigamiSim
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 4, ny = 2)
    bonds=O.FaceBond[]
    @test isempty(O._rolling_bends(m, bonds))
    # An accordion supplies several distinct bends, all over 90 degrees.
    for (i, p) in pairs(m.rest_uv)
        strip=round(Int, 20p[1])
        m.positions[i]=O.Offset3(isodd(strip) ? 0.05 : 0.0, p[2], strip*0.0008)
    end
    fresh=O._rolling_bends(m, bonds)
    @test length(fresh)==6
    i, j, k=fresh[1:3]
    m.crease_kinds[i]=O.VALLEY
    m.rest_angles[j]=0.05
    for v in m.hinge_edges[k]
        m.pinned[v]=true
    end
    safe=O._rolling_bends(m, bonds)
    @test !isempty(safe) && issubset(safe, fresh)
    @test all(e->!(e in safe), (i, j, k))
    @test m.crease_kinds[i]==O.VALLEY && m.rest_angles[j]==0.05
end
