@testitem "A neutral strip samples every ply of a shallow accordion" tags=[:unit] begin
    using LinearAlgebra
    const O=OrigamiSim
    m=create_rect_mesh(paper_spec(:square); nx = 4, ny = 3)
    @test O._stack_strip(m, 1, 16)===m
    # Four equal panels fold back and forth in space. The stationary
    # layers are too far in the original sheet to be picked up by a
    # reach test from a single corner.
    for (i, p) in pairs(m.rest_uv)
        panel=round(Int, p[1]/0.05)
        m.positions[i]=O.Offset3(isodd(panel) ? 0.05 : 0.0, p[2], panel*0.0008)
    end
    for (e, (i, j, _, _)) in pairs(m.hinge_edges)
        m.rest_uv[i][1]==m.rest_uv[j][1] || continue
        m.crease_kinds[e]=PRESSED
        m.rest_angles[e]=copysign(3.0, O._bend_angle(m, e))
    end
    m.pinned[16]=true
    original=deepcopy(m)
    out=O._stack_strip(m, 1, 16)
    n=length(m.positions)
    @test length(out.positions)==n+9
    @test out.positions[1:n]==m.positions==original.positions
    @test out.rest_uv[1:n]==m.rest_uv==original.rest_uv
    @test findall(out.pinned)==[16]
    @test all(i->isapprox(out.rest_uv[i][2], 0.1; atol = 1e-12), (n + 1):length(out.rest_uv))
    @test extrema(first, out.rest_uv[(n + 1):end])==(0.0, 0.2)
    @test O._min_altitude(out)>=O.PIN_LOCAL_ALTITUDE/2
    function memory(sheet, direction)
        return sum(norm(sheet.rest_uv[i]-sheet.rest_uv[j])
        for (e, (i, j, _, _)) in pairs(sheet.hinge_edges)
        if sheet.rest_angles[e]==direction)
    end
    @test memory(out, 3.0)≈memory(original, 3.0)
    @test memory(out, -3.0)≈memory(original, -3.0)
    @test all(
        e->out.crease_kinds[e]==FLAT ? iszero(out.rest_angles[e]) :
           out.crease_kinds[e]==PRESSED && abs(out.rest_angles[e])==3.0,
        eachindex(out.rest_angles))
    @test O._stack_strip(m, 1, 16).triangles==out.triangles
    @test O._stack_strip(out, 1, 16)===out
    @test O._stack_strip(m, 1, 3)===m
    m.positions[1]+=O.Offset3(0, 0, 0.09)
    @test O._stack_strip(m, 1, 16)===m
    m.rest_uv[2]=m.rest_uv[1]
    @test O._stack_strip(m, 1, 16)===m
end

@testitem "A stack diagonal exchange preserves pins, memory and layer order" tags=[:unit] begin
    const O=OrigamiSim
    m=create_rect_mesh(paper_spec(:square); nx = 1, ny = 1)
    field=[0.001, 0.01, 0.0, -0.01]
    out=O._stack_retile(m, field)
    @test only(out.hinge_edges)[1:2]==(2, 3)
    @test only(m.hinge_edges)[1:2]==(1, 4)
    @test out.positions==m.positions
    m.pinned[2]=true
    @test O._stack_retile(m, field)===m
    m.pinned[2]=false
    m.crease_kinds[1]=PRESSED
    @test O._stack_retile(m, field)===m
    m.crease_kinds[1]=FLAT
    m.rest_angles[1]=0.05
    @test O._stack_retile(m, field)===m
    m.rest_angles[1]=0.0
    # Moving the intersection by four micrometres would sweep through
    # another layer. Both proposed diagonal lengths are admissible.
    m.positions[3]+=O.Offset3(0, 0, 8e-6)
    @test O._stack_flip_safe(m, only(m.hinge_edges)...)
    for (x, y) in ((0.09, 0.09), (0.11, 0.09), (0.10, 0.11))
        push!(m.rest_uv, O.PointUV(x+0.2, y))
        push!(m.positions, O.Offset3(x, y, 2e-6))
        push!(m.velocities, zero(O.Offset3))
        push!(m.pinned, false)
    end
    push!(m.triangles, (5, 6, 7))
    @test !O._stack_flip_safe(m, only(m.hinge_edges)...)
    @test O._stack_retile(m, vcat(field, ones(3)))===m
end
