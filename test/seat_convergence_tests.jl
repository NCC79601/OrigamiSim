@testitem "Additional pressure iterations need progress under unchanged loads" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    # Three folded leaves are still moving when a short solve ends. Keep
    # the first block small so this exercises the boundary deterministically.
    stack=O.create_rect_mesh(O.paper_spec(:square); nx = 3, ny = 1)
    for (i, p) in pairs(stack.rest_uv)
        strip=round(Int, 15p[1])
        stack.positions[i]=X(isodd(strip) ? 1/15 : 0.0, p[2], strip*0.0004)
    end
    work(m) = O.ShellWork(m, O.FaceBond[], O.COMPACT_GAP)
    top=0.0004
    initial=deepcopy(stack)
    stalled=O._plate_balance!(initial, work(initial), top, (), 1, nothing)
    @test stalled>O.SEAT_RESIDUAL
    trial=deepcopy(stack)
    w=work(trial)
    result=O._plate_balance!(trial, w, top, (), 1, nothing, true)
    @test result<=O.SEAT_RESIDUAL
    @test O._in_seat(trial.positions, top)
    @test O._edge_strain_ok(trial, w)
    @test trial.rest_angles==stack.rest_angles
    potential(x) = first(O.shell_terms!(
        nothing, nothing, x, w, O.GrabState(), top, (), w.cache))
    @test potential(trial.positions)<potential(initial.positions)<potential(stack.positions)
    O.shell_terms!(w.gradient, nothing, trial.positions, w, O.GrabState(), top, (), w.cache)
    @test maximum(norm, w.gradient)≈result

    # Equal energy at a block boundary must not enable another block.
    still=deepcopy(stack)
    r=O._plate_balance!(still, work(still), top, (), 0, nothing, true)
    @test r>O.SEAT_RESIDUAL
    @test still.positions==stack.positions
    # Geometrically impossible pin positions are not a pressure equilibrium
    # between the plates, even with zero residual on the free coordinates.
    blocked=deepcopy(stack)
    fill!(blocked.pinned, true)
    @test isnothing(O._check_plate!(
        blocked, work(blocked), top, O.GrabState[], nothing, true))
    @test blocked.positions==stack.positions
end

@testitem "Extended pressure keeps the original hand transfer and replay defaults" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    legacy=O.SeatSheet(:firm, 0.0016, true, true, true)
    op=O.SeatSheet(:firm, 0.0016, true, true, true, true)
    raw=JSON.parse(JSON.json(O.record(op)))
    @test O.read_op(raw)==op
    @test !hasproperty(O.record(legacy), :continueSolve)
    @test O.read_op(merge(raw, Dict("continueSolve"=>false)))==legacy
    @test_throws ArgumentError O.read_op(merge(raw, Dict("continueSolve"=>1)))
    @test_throws ArgumentError O.read_op(merge(raw, Dict("rework"=>false)))

    # Once the paper fits between the plates, let go before spending
    # any further iterations against a loaded fingertip.
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 2, ny = 2)
    w=O.ShellWork(m)
    springs=[O.GrabState(true, 1, O.Offset3(0.0, 0.0, 0.003), 30.0)]
    initial=deepcopy(m)
    expected=O._plate_balance!(initial, O.ShellWork(initial), op.gap, springs, 1, nothing)
    result=O._plate_balance!(m, w, op.gap, springs, 1, nothing, true; transfer_top = op.gap)
    @test result>O.SEAT_RESIDUAL
    @test result==expected && m.positions==initial.positions
    @test O._in_seat(m.positions, op.gap)
end

@testitem "A strained pad rolls back before settling at the preceding load" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    # Pin both tips of a small V against the plates. Closing any further
    # stretches the two leaves, even though the ridge itself is free.
    h=0.005
    top=0.0016
    z=top/2
    a=sqrt(h^2-z^2)
    uv=V[V(h, 0), V(h, h), V(0, h/2), V(2h, h/2)]
    x=X[X(0, 0, z), X(0, h, z), X(a, h/2, 0), X(a, h/2, top)]
    m=O.SheetMesh(
        uv, x, zero(x), [(1, 2, 3), (2, 1, 4)], [(1, 2, 3, 4)], [0.0], [O.PRESSED],
        BitVector([false, false, true, true]))
    m.rest_angles[1]=O._bend_angle(m, 1)
    work(s) = O.ShellWork(s, O.FaceBond[], O.COMPACT_GAP)
    original=deepcopy(m)
    @test_throws ArgumentError O._seat_pads!(original, work(original), top,
        original.hinge_edges, [h], nothing, false)
    expected=deepcopy(m)
    w=work(expected)
    pad(force) = O.RidgeLoad(O.GrabState[], m.hinge_edges, [h], force)
    O.minimize!(
        expected.positions, w, O.GrabState(), 24; ceiling = top, springs = pad(0.4),
        strain_uv = expected.rest_uv, glide = true)
    r=O._plate_balance!(expected, w, top, pad(4.0), 200, nothing, true)
    @test r<=O.SEAT_RESIDUAL
    accepted=deepcopy(m)
    w=work(accepted)
    trace=O.Motion(accepted.positions)
    O._seat_pads!(accepted, w, top, accepted.hinge_edges, [h], trace, true)
    @test accepted.positions==expected.positions
    @test accepted.positions!=original.positions
    @test accepted.rest_angles==m.rest_angles
    @test O._in_seat(accepted.positions, top)
    @test O._edge_strain_ok(accepted, w)
    @test trace.used>0
    @test sqrt(maximum(O._normsq, w.gradient))<=O.SEAT_RESIDUAL
end
