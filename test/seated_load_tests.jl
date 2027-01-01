@testitem "A balanced seat loads before recording and releases in equilibrium" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    mutable struct SeatTrace
        frames::Vector{Vector{X}}
        used::Int
    end
    function O.sample_motion!(trace::SeatTrace, x)
        resize!(trace.frames, trace.used)
        push!(trace.frames, copy(x))
        trace.used+=1
    end
    wire(x) = JSON.parse(JSON.json(x))
    op=O.SeatSheet(:firm, 0.0016, true)
    @test O.read_op(wire(O.record(op)))==op
    legacy=O.SeatSheet(:light, 0.0016)
    @test O.read_op(wire(O.record(legacy)))==legacy
    @test !hasproperty(O.record(legacy), :verified)
    @test_throws ArgumentError O.read_op(wire(merge(O.record(op), (; verified = false))))
    @test_throws ArgumentError O.read_op(wire(merge(O.record(op), (; verified = 1))))
    @test_throws ArgumentError O.advance(O.active(O.History(:square)), op)

    function lift(grip, pins, path, height)
        h=O.History(:square)
        height>0 && (h=O.append_op(h, O.CarrySheet(height)))
        for p in pins
            h=O.append_op(h, O.Anchor(p, false))
        end
        h=O.append_op(h, O.Hold(grip, [zero(X)], true))
        return O.append_op(h, O.MoveHands([[x] for x in path], :feather))
    end
    raised=lift(V(0.2, 0.1), (V(1/30, 0), V(1/30, 0.2), V(1/15, 0.1)),
        (X(-0.045, 0, 0.077), X(-0.13, 0, 0.055)), 0.06)
    @test_throws ArgumentError O.advance(O.active(raised), op)
    free=O.append_op(raised, O.Unpin(false))
    oblique=lift(V(0.2, 0), (V(1/30, 0.2), V(0, 0.1), V(0.1, 0.2)),
        (X(-0.045, 0.045, 0.1), X(-0.16, 0.16, 0.055)), 0.0)
    for (h, press) in ((free, O.SeatSheet(:feather, 0.0016, true)), (oblique, op))
        b=O.active(h)
        m=b.mesh
        start=copy(m.positions)
        trace=SeatTrace([start], 1)
        result=O.advance(b, press, trace)
        @test result.residual<=O.SEAT_RESIDUAL
        @test isempty(result.grips) && result.anchors==b.anchors
        @test m.positions==start && all(iszero, m.rest_angles)
        @test count(a->abs(a)>pi/2, result.mesh.rest_angles)>=4
        @test result.mesh.pinned==m.pinned
        @test last(trace.frames)==result.mesh.positions
        @test all(x->x[m.pinned]==start[m.pinned], trace.frames)
        edges=O.ContactData(m).edges
        @test all(2:trace.used) do i
            a, c=trace.frames[i - 1], trace.frames[i]
            O._swept_strain_ok(a, c, m.rest_uv, edges) && O.hinge_safe(a, c, m.hinge_edges)
        end
        replay=O.active(O.read_history(wire(O.document(O.append_op(h, press)))))
        @test replay.mesh.positions==result.mesh.positions
        @test replay.mesh.rest_angles==result.mesh.rest_angles

        # A sharp fold hovering above the desk only has an upper reaction.
        floating=deepcopy(result.mesh)
        floating.rest_angles.=0.0
        floating.positions .+= Ref(X(0, 0, 0.05))
        O._seated_memory!(floating, press.gap, 0.0)
        @test all(iszero, floating.rest_angles)
        @test isempty(O._seat_zone(floating, press.gap, 0.0))
    end

    # This coarse mesh has no continuous hinge chain in the other direction.
    # The platen stalls after moving. Keep both the hand and trace checkpoint.
    blocked=lift(V(0.2, 0.2), (V(1/30, 0), V(0, 0.1), V(0.1, 0)),
        (X(-0.045, -0.045, 0.1), X(-0.16, -0.16, 0.055)), 0.0)
    b=O.active(blocked)
    trace=SeatTrace([copy(b.mesh.positions)], 1)
    @test_throws ArgumentError O.advance(b, op, trace)
    @test trace.used==1 && first(trace.frames)==b.mesh.positions
    @test all(iszero, b.mesh.rest_angles) && b.grips==[V(0.2, 0.2)]
end
