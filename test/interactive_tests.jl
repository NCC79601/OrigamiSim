@testitem "Dense interactive grabs replay the sampled trajectory and settle on release" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    msg(x) = JSON.parse(JSON.json(x))
    op=O.read_op(msg((; op = "refine", points = [], quality = true, relax = true)))
    @test O.record(op).relax
    h=O.append_op(O.append_op(O.History(), op), op)
    @test isnothing(O.active(h).sampling)
    @test length(O.active(h).mesh.positions)>O.ADAPT_LIMIT
    h=O.append_op(h, O.Anchor(V(0, 0), false))
    original=copy(O.active(h).mesh.positions)
    for hold in (false, true)
        beginmsg=(; type = "pull", at = (0.2, 0.2), interactive = true,
            hold, delta = (0, 0, 0.003), finish = false)
        old, d, reply=O.respond(h, nothing, msg(beginmsg), UInt32(1))
        @test old===h && O._intermediate(d, false) && !O._intermediate(d, true)
        @test JSON.parse(reply[1])["preview"]
        @test O._edge_strain_ok(d.mesh, d.work)
        next=(; type = "pull", delta = (0, 0, 0.009), finish = false)
        @test_throws ArgumentError O.respond(
            h, d, msg(merge(next, (;
                interactive = false))), UInt32(2))
        _, d, _=O.respond(h, d, msg(next), UInt32(3))
        @test d.mesh.positions[d.vertex][3]>0
        stop=merge(next, (; finish = true))
        final, draft, _=O.respond(h, d, msg(stop), UInt32(4))
        @test isnothing(draft) && final.cursor==h.cursor+1
        @test O.active(h).mesh.positions==original
        @test last(O.document(final).ops).interactive
        b=O.active(final)
        @test b.mesh.positions[O.bench_node(b.mesh, V(0, 0))]==zero(O.Offset3)
        @test b.mesh.positions[d.vertex][3]>0.004
        replay=O.active(O.read_history(msg(O.document(final))))
        @test replay.mesh.positions==b.mesh.positions
        @test replay.mesh.rest_angles==b.mesh.rest_angles
        @test replay.contacts==b.contacts
        @test replay.grips==b.grips
        @test_throws ArgumentError O.respond(
            h, nothing, msg(merge(beginmsg, (;
                interactive = 1))), UInt32(5))
    end
    # Idle samples cannot use up the full solve for placing a new hand.
    for idle in (false, true)
        at=V(0.2, 0.2)
        regular=O.begin_hand(O.active(h), at)
        fast=O.begin_hand(O.active(h), at; interactive = true)
        idle && O.hand_sample!(fast, zero(O.Offset3); finish = false)
        step=O.Offset3(0, 0, 0.005)
        O.hand_sample!(regular, step)
        O.hand_sample!(fast, step; finish = false)
        @test fast.mesh.positions==regular.mesh.positions
    end
    # A near-centre pin creates a short edge. A coalesced cursor jump
    # must not turn a legal drag on the free half into a torn sheet.
    p=V(0.10049999525510094, 0.10030000489622438)
    b=O.active(O.append_op(O.append_op(O.append_op(O.History(), op), op), O.Anchor(p, false, V[], true)))
    a=V(0.17699999262537985, 0.163999994210335)
    drag=O.begin_pull(b, a, true; quality = true, interactive = true)
    stiffness=copy(drag.work.p.mem_stiffness)
    O.pull_sample!(drag,
        O.Offset3(-0.0020847803230596407, -0.0037932407851079294, 0.002396958684334089);
        finish = false)
    O.pull_sample!(drag, O.Offset3(-0.02084784296934454, -0.03793242214743623, 0.02396960876277862))
    @test O._edge_strain_ok(drag.mesh, drag.work)
    @test drag.mesh.positions[drag.vertex][3]>0.005
    @test drag.work.p.mem_stiffness==stiffness
    @test drag.mesh.positions[drag.mesh.pinned]==b.mesh.positions[b.mesh.pinned]
    @test O.replay_pull(b, drag.op).mesh.positions==drag.mesh.positions
    @test_throws ArgumentError O.read_op(msg((; op = "refine", points = [], relax = true)))
    @test_throws ArgumentError O.read_op(msg((;
        op = "refine", points = [], quality = true, relax = "yes")))
    @test_throws ArgumentError O.read_op(msg((;
        op = "pull", at = [0, 0], path = [[0, 0, 0]], interactive = 1)))
    @test !haskey(O.record(O.Hold(V(0, 0), [zero(O.Offset3)])), :interactive)
end

@testitem "Material bins retain all exact bond witnesses including their clearance" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    left=V[(0, 0), (0.1, 0), (0.1, 0.2), (0, 0.2)]
    right=[p+V(0.1, 0) for p in left]
    patch=V[(0, 0), (0.02, 0.003), (0.01, 0.04), (0.05, 0.10), (0.09, 0.13), (0.08, 0.14)]
    b=O.FaceBond(
        left[1], right[1], Tuple{V, V}[], left, right, patch, [p+V(0.1, 0) for p in patch])
    index=(O.PatchIndex(b.patchA), O.PatchIndex(b.patchB))
    function check_witness(b, index, p, q)
        ref=O._bond_contains(b.left, b.patchA, p) && O._bond_contains(b.right, b.patchB, q)
        @test O._bond_witness(b, index, p, q)==ref
        @test (@allocated O._bond_witness(b, index, p, q))==0
    end
    for u in (-0.001, -0.000999, 0.0, 0.001, 0.007, 0.008, 0.015, 0.073, 0.121),
        v in (0.0, 0.003, 0.039, 0.120, 0.140, 0.175)

        p=V(u, v)
        check_witness(b, index, p, p+V(0.1, 0))
        check_witness(b, index, p, V(0.15, 0.04))
    end
    @test isnothing(O._patch_cell(O.PatchIndex(V[]), V(0, 0)))
end
