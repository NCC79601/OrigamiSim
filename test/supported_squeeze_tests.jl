@testitem "A stalled squeeze retries from the held pose without keeping the failed motion" tags=[:unit] begin
    using LinearAlgebra, JSON
    const O=OrigamiSim
    const V=O.PointUV
    const X=O.Offset3
    function fixture()
        h=O.append_op(O.History(:square), O.CarrySheet(0.06))
        for p in (V(1/30, 0), V(1/30, 0.2), V(1/15, 0.1))
            h=O.append_op(h, O.Anchor(p, false))
        end
        h=O.append_op(h, O.Hold(V(0.2, 0.1), [zero(X)], true))
        h=O.append_op(h, O.MoveHands([[X(-0.045, 0.0, 0.077)], [X(-0.13, 0.0, 0.055)]], :feather))
        return O.append_op(h, O.MoveHands([[X(-0.139+0.13, 0.0, -0.02-0.055)]], :firm))
    end
    h=fixture()
    b=O.active(h)
    m=b.mesh
    op=O.Squeeze([V(2/15, 0.006)], 0.005)
    es=O._squeezed_edges(m, op, b.bonds)
    initial=copy(m.positions)
    original=copy(m.rest_angles)
    trial=deepcopy(m)
    @test !O._squeeze_trial!(b, trial, es, nothing, false)
    @test trial.rest_angles==original
    expected=deepcopy(m)
    frames=O.Motion(initial)
    O.sample_motion!(frames, initial)
    @test O._squeeze_trial!(b, expected, es, frames, true)
    motion=O.Motion(initial)
    O.sample_motion!(motion, initial)
    after=O.advance(b, op, motion)
    @test after.mesh.positions==expected.positions
    @test after.mesh.rest_angles==expected.rest_angles
    @test after.grips==b.grips && after.anchors==b.anchors
    @test after.mesh.positions[m.pinned]==initial[m.pinned]
    @test m.positions==initial && m.rest_angles==original
    @test first(motion.frames)==initial
    @test motion.used==frames.used
    @test motion.frames[1:motion.used]==frames.frames[1:frames.used]
    @test any(e->abs(O._bend_angle(after.mesh, e))>abs(O._bend_angle(m, e))+deg2rad(0.25), es)
    @test O._edge_strain_ok(after.mesh, O.ShellWork(after.mesh, b))
    replay=O.read_history(JSON.parse(JSON.json(O.document(O.append_op(h, op)))))
    @test O.active(replay).mesh.positions==expected.positions
    @test O.active(replay).mesh.rest_angles==expected.rest_angles
end

@testitem "Supported squeeze uses the same scalar potential and derivatives" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    const V=O.PointUV
    x=X[zero(X), X(0.103, 0.0, 0.0), X(0.0, 0.1, 0.0), X(0.1, -0.05, 0.08)]
    uv=V[V(0.0, 0.0), V(0.1, 0.0), V(0.0, 0.1), V(0.1, -0.1)]
    s=O.SupportedRidge(O.RidgeLoad(O.GrabState[], [(1, 2, 3, 4)], [0.1], 0.4), [(1, 2)], uv)
    g=fill(zero(X), 4)
    H=zeros(12, 12)
    val(y) = O.springs!(nothing, nothing, y, s)
    E=O.springs!(g, H, x, s)
    @test E≈val(x)
    @test E≈val([X(z, a, b)+X(0.21, 0.11, -0.02) for (a, b, z) in x])
    @test H≈transpose(H)
    @test norm(sum(g))<1e-10
    for i in eachindex(x), j in 1:3

        step=Base.setindex(zero(X), 1e-8, j)
        y=copy(x)
        y[i]+=step
        plus=val(y)
        y[i]-=2step
        @test (plus-val(y))/2e-8≈g[i][j] atol=1e-7
    end
    function count_alloc(g, H, x, s)
        O.springs!(g, H, x, s)
        return @allocated O.springs!(g, H, x, s)
    end
    @test count_alloc(g, H, x, s)==0
end
