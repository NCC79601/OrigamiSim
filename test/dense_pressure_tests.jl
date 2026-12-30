@testitem "A local platen retains hand springs, membrane parameters and crease memory" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    b=O.active(O.History())
    m=b.mesh
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=X(u, 0.8v, 0.6v)
        m.pinned[i]=v==0
    end
    w=O.ShellWork(m)
    w.p.mem_stiffness .*= 4
    w.p.mem_compliance ./= 4
    stiffness=copy(w.p.mem_stiffness)
    compliance=copy(w.p.mem_compliance)
    before=copy(m.positions)
    motion=O.Motion(m.positions)
    toe=argmax(last.(m.positions))
    springs=[GrabState(true, toe, X(0, 0.2, 0.01), 6.0)]
    @test O.press_patch!(m, w, eachindex(m.positions); motion, springs)===nothing
    @test maximum(last, m.positions)<0.0032
    @test m.positions[m.pinned]==before[m.pinned]
    @test motion.used>1
    @test O._edge_strain_ok(m, w)
    @test all(iszero, m.rest_angles) && all(iszero, w.p.rest_angles)
    @test_throws ArgumentError O.press_patch!(m, w, findall(m.pinned))

    # An impossible pinned edge must not leave behind failed iterates or
    # accumulate a stiffness multiplier over the caller's existing one.
    m.positions[1]+=X(0, 0, 0.05)
    m.pinned.=true
    O.sync_pins!(w.p, m)
    saved=copy(m.positions)
    mark=motion.used
    @test !O._pressure_trial!(m, w, similar(saved), 0.001, (), motion)
    @test motion.used==mark && m.positions==saved
    @test w.p.mem_stiffness==stiffness
    @test w.p.mem_compliance==compliance
    @test_throws ArgumentError O._pressure_interval!(
        m, w, similar(saved), fill(Inf, length(saved)), [1], 0.01, 0.003, (), motion)
end

@testitem "A dense pressure can refine and compact past the legacy mesh budget" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    m=create_rect_mesh(paper_spec(:square); nx = 10, ny = 16)
    for (i, (u, v)) in pairs(m.rest_uv)
        angle=(u-0.1)/0.072
        m.positions[i]=X(0.1+0.072sin(angle), v, 0.072*(1-cos(angle)))
    end
    b=O.BenchState(O.Score[], O.Anchor[], m, true, 0, 0.0, nothing, false, false)
    n=length(m.positions)
    motion=O.Motion(m.positions)
    O.sample_motion!(motion, m.positions)
    dense=O.adaptive_pressure(b, V[]; dense = true, motion)
    @test 180<n<n+6<length(dense.positions)<=n+16
    @test dense.rest_uv[1:n]==m.rest_uv
    @test motion.frames[1]≈dense.positions
    @test O._min_altitude(dense)>=0.001
    @test sheet_area(dense)≈sheet_area(m)
    next=O.pressure_pass(b, dense, V[]; dense = true, motion)
    @test length(dense.positions)<length(next.positions)<=n+32
    @test motion.frames[1]≈next.positions
    next.positions .= [X(u, v, 0) for (u, v) in next.rest_uv]
    next.pinned[end]=true
    compact=O.compact_pressure(b, next, m; motion)
    @test length(compact.positions)==n+1
    @test compact.pinned[end] && compact.rest_uv[end]==next.rest_uv[end]
    @test motion.frames[1][1:n]==m.positions
    @test all(f->length(f)==length(compact.positions), motion.frames)
end
