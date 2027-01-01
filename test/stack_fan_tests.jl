@testitem "Two finite pin spans sample a folded stack without forcing a crease" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    # Three plies on one another, with a worked transverse seam. Only
    # the first ply carries pins. The arms end inside the sheet.
    m=create_rect_mesh(paper_spec(:square); nx = 6, ny = 6)
    for (i, p) in pairs(m.rest_uv)
        j=round(Int, 30p[1])
        m.positions[i]=O.Offset3(min(mod(j, 4), 4-mod(j, 4))/30, p[2], j/6000)
    end
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        if abs(O._bend_angle(m, e))>2.5
            m.crease_kinds[e]=PRESSED
            m.rest_angles[e]=copysign(3.0, O._bend_angle(m, e))
        elseif m.rest_uv[i][2]==m.rest_uv[j][2] && isapprox(m.rest_uv[i][2], 0.1)
            m.crease_kinds[e]=PRESSED
            m.rest_angles[e]=0.5
        end
    end
    a, p, b=8, 37, 17
    m.pinned[[a, p, b]].=true
    original=deepcopy(m)
    out=O._sample_fan(m, a, p, b)
    n=length(m.positions)
    @test !isnothing(out)
    @test length(out.positions)>n
    @test out.positions[1:n]==m.positions==original.positions
    @test out.rest_uv[1:n]==m.rest_uv==original.rest_uv
    @test out.velocities[1:n]==m.velocities
    @test out.triangles==O._sample_fan(m, b, p, a).triangles
    @test out.positions==O._sample_fan(m, a, p, b).positions
    @test m.triangles==original.triangles
    @test findall(out.pinned)==findall(original.pinned)
    @test O._min_altitude(out)>=O.PIN_LOCAL_ALTITUDE/2
    function span_distance(x, s, t)
        q=O._fan_xy(x-s)
        d=O._fan_xy(t-s)
        return norm(q-clamp(dot(q, d)/sum(abs2, d), 0.0, 1.0)*d)
    end
    fresh=(n + 1):length(out.positions)
    @test all(fresh) do i
        any(j->span_distance(out.positions[i], m.positions[p], m.positions[j])<1e-12, (
            a, b))
    end
    @test all(0:2) do layer
        any(i->layer<15out.rest_uv[i][1]<layer+1, fresh)
    end
    function memory(sheet, angle)
        return sum(norm(sheet.rest_uv[i]-sheet.rest_uv[j])
        for (e, (i, j, _, _)) in pairs(sheet.hinge_edges) if sheet.rest_angles[e]==angle)
    end
    for angle in (-3.0, 0.5, 3.0)
        @test memory(out, angle)≈memory(original, angle)>0
    end
    @test all(
        e->out.crease_kinds[e]==FLAT ? iszero(out.rest_angles[e]) :
           out.crease_kinds[e]==PRESSED && out.rest_angles[e] in (-3.0, 0.5, 3.0),
        eachindex(out.rest_angles))
    @test isnothing(O._sample_fan(out, a, p, b))
    @test isnothing(O._sample_fan(m, a, a, b))
    @test isnothing(O._sample_fan(m, 0, p, b))
    @test isnothing(O._sample_fan(m, a, p, b+1))
    m.pinned[4]=true
    @test isnothing(O._sample_fan(m, a, p, b))
    m.pinned[4]=false
    m.positions[4]+=O.Offset3(0.0, 0.0, 0.02)
    @test isnothing(O._sample_fan(m, a, p, b))
    m.positions[4]=original.positions[4]+O.Offset3(0.01, 0.0, 0.0)
    @test isnothing(O._sample_fan(m, a, p, b))
    @test m.rest_uv==original.rest_uv
end

@testitem "A fan repairs a short base only on an unworked spoke" tags=[:unit] begin
    const O=OrigamiSim
    # A provisional fan with a 0.17 mm altitude. One interpolation on
    # the long side makes it possible to remove the sliver safely.
    m=create_rect_mesh(paper_spec(:square); nx = 1, ny = 1)
    m.rest_uv.=[O.PointUV(0.0, 0.01), O.PointUV(0.03, 0.0095),
        O.PointUV(0.0246, 0.01017), O.PointUV(0.025, 0.01)]
    m.positions.=[O.Offset3(u..., 0.0) for u in m.rest_uv]
    origin=m.rest_uv[1]
    arms=(m.rest_uv[2]-origin, O.PointUV(0.0, 0.02))
    h=O.PIN_LOCAL_ALTITUDE/2
    tri=(1, 4, 3)
    out=O._fan_support(m, tri, origin, arms, h)
    @test O._min_altitude(m)<h<=O._min_altitude(out)
    @test out.positions[1:4]==m.positions
    @test out.rest_uv[1:4]==m.rest_uv
    @test length(out.rest_uv)==5
    @test all(iszero, out.rest_angles)
    @test all(==(FLAT), out.crease_kinds)
    m.pinned[1]=true
    @test isnothing(O._fan_support(m, tri, origin, arms, h))
    m.pinned[1]=false
    m.crease_kinds[1]=PRESSED
    @test isnothing(O._fan_support(m, tri, origin, arms, h))
    m.crease_kinds[1]=FLAT
    m.rest_angles[1]=0.1
    @test isnothing(O._fan_support(m, tri, origin, arms, h))
end

@testitem "Ambiguous or over-budget pin spans decline atomically" tags=[:unit] begin
    const O=OrigamiSim
    m=create_rect_mesh(paper_spec(:square); nx = 1, ny = 1)
    origin=O.PointUV(0.16, 0.10)
    arms=(O.PointUV(-0.16, 0.05), O.PointUV(-0.10, 0.10))
    @test !O._fan_turn_supported(m, origin)
    @test isnothing(O._fan_cuts(m, origin, arms, O.ContactData(m).edges))
    fine=create_rect_mesh(paper_spec(:square); nx = 24, ny = 24)
    fine.pinned[[1, 608, 25]].=true
    @test isnothing(O._sample_fan(fine, 1, 608, 25))
    @test length(fine.positions)==625
    @test findall(fine.pinned)==[1, 25, 608]
end

@testitem "An off-grid turn adds a free point on the other ply" tags=[:unit] begin
    const O=OrigamiSim
    m=create_rect_mesh(paper_spec(:square); nx = 4, ny = 2)
    for (i, (u, v)) in pairs(m.rest_uv)
        m.positions[i]=O.Offset3(min(u, 0.2-u), v, 0.005u)
    end
    at=O.PointUV(0.033, 0.032)
    sheet=O._insert_face_pin(m, O._hit_face(m, at), at)
    p=length(sheet.positions)
    sheet.pinned[[1, 12, p]].=true
    origin=O._fan_xy(sheet.positions[p])
    @test !O._fan_turn_supported(sheet, origin)
    out=O._sample_fan(sheet, 1, p, 12)
    @test !isnothing(out)
    @test O._fan_turn_supported(out, origin)
    @test findall(out.pinned)==[1, 12, p]
    @test out.positions[1:p]==sheet.positions
    @test out.rest_uv[p + 1]≈O.PointUV(0.167, 0.032)
    @test O._fan_xy(out.positions[p + 1])≈origin
    @test out.positions[p + 1][3]>out.positions[p][3]
    @test all(iszero, out.rest_angles)
    @test out.triangles==O._sample_fan(sheet, 12, p, 1).triangles
    @test isnothing(O._sample_fan(out, 1, p, 12))
end

@testitem "A through-stack sampling request preserves its material supports" tags=[:unit] begin
    using JSON
    const O=OrigamiSim
    const V=O.PointUV
    a, b, c=V(0.1, 0.1), V(0.0, 0.2), V(0.2, 0.2)
    op=O.SupportFan((a, b, c))
    raw=JSON.parse(JSON.json(O.record(op)))
    @test O.read_op(raw)==op
    for pins in ([a, b], [a, b, b], [a, b, c, V(0, 0)])
        @test_throws ArgumentError O.read_op(Dict("op"=>"fan", "points"=>[collect(p)
                                                                          for p in pins]))
    end
    h=O.History()
    @test_throws ArgumentError O.append_op(h, op)
    h=foldl((history, p)->O.append_op(history, O.Anchor(p, false, V[], true)), op.points; init = h)
    old=O.active(h)
    @test_throws ArgumentError O.advance(old, O.SupportFan((a, c, V(0.03, 0.01))))
    next=O.append_op(h, op)
    result=O.active(next)
    @test result.anchors==old.anchors
    @test length(result.mesh.positions)>length(old.mesh.positions)
    @test isempty(result.scores) && all(iszero, result.mesh.rest_angles)
    @test O.active(O.read_history(JSON.parse(JSON.json(O.document(next))))).mesh.triangles==result.mesh.triangles
end
