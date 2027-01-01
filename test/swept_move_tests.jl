@testitem "A planned load retries a transient stretch even when its endpoint passes" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    mutable struct Trace
        frames::Vector{Vector{X}}
        used::Int
    end
    function O.sample_motion!(trace::Trace, x)
        resize!(trace.frames, trace.used)
        push!(trace.frames, copy(x))
        trace.used+=1
    end
    h=O.append_op(O.History(:square), O.Anchor(V(0.1, 0.1), false))
    q=V(2/15, 0.1)
    h=O.append_op(h, O.Hold(q, [zero(X)], true))
    b=O.active(h)
    initial=b.mesh.positions
    function trial(swept, k, delta)
        m=deepcopy(b.mesh)
        v=O.bench_node(m, q)
        w, _, _=O.soft_work(m, b, :feather)
        springs=[GrabState(true, v, initial[v]+delta, k)]
        motion=Trace([copy(initial)], 1)
        stiffness=copy(w.p.mem_stiffness)
        compliance=copy(w.p.mem_compliance)
        ok=O._pressure_trial!(
            m, w, similar(initial), Inf, springs, motion; initial_steps = 7, swept)
        @test stiffness==w.p.mem_stiffness
        @test compliance==w.p.mem_compliance
        @test O._edge_strain_ok(m, w)
        frames=motion.frames[1:motion.used]
        @test last(frames)==m.positions
        @test all(x->x[m.pinned]==initial[m.pinned], frames)
        safe=all(i->O._swept_strain_ok(frames[i - 1], frames[i], m.rest_uv, w.contact.edges), 2:length(frames))
        return ok, safe, frames
    end
    # The seventh iterate hides a short-lived overshoot of an interior edge.
    delta=X(-0.015, 0, 0.01)
    old, valid, legacy=trial(false, 400.0, delta)
    @test old && !valid
    ok, valid, guarded=trial(true, 400.0, delta)
    @test ok && valid
    @test last(guarded)!=initial && last(guarded)!=last(legacy)
    ok, _, failed=trial(true, 1e5, X(0.035, 0, 0))
    @test !ok
    @test failed==[initial]

    wire(x) = JSON.parse(JSON.json(x))
    raw=(; op = "move", touch = "feather", path = [[(0.0, 0.0, 0.005)]])
    oldop=O.read_op(wire(raw))
    @test !oldop.swept && !hasproperty(O.record(oldop), :swept)
    @test_throws ArgumentError O.read_op(wire(merge(raw, (; swept = 1))))
    op=O.read_op(wire(merge(raw, (; swept = true))))
    @test O.record(op).swept
    @test !op.glide && !hasproperty(O.record(op), :glide)
    @test_throws ArgumentError O.read_op(wire(merge(raw, (; glide = true))))
    @test_throws ArgumentError O.read_op(wire(merge(raw, (; swept = true, glide = 1))))
    op=O.read_op(wire(merge(raw, (; swept = true, glide = true))))
    @test O.record(op).glide
    moved=O.append_op(h, op)
    replay=O.read_history(wire(O.document(moved)))
    @test replay.ops[end].swept && replay.ops[end].glide
    @test O.active(replay).mesh.positions==O.active(moved).mesh.positions
    @test O.active(moved).mesh.positions==O.active(O.append_op(h, oldop)).mesh.positions
    @test O.active(moved).grips==b.grips
end
