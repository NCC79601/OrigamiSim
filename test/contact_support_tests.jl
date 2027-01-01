@testitem "Supported interior bends participate only under a loaded pair of plates" tags=[:unit] begin
    using JSON, LinearAlgebra
    const O=OrigamiSim
    const X=O.Offset3
    cmd=O.SeatSheet(:soft, 0.0016, true, true)
    raw=JSON.parse(JSON.json(O.record(cmd)))
    @test O.read_op(raw)==cmd
    @test_throws ArgumentError O.read_op(merge(raw, Dict("verified"=>false)))
    @test_throws ArgumentError O.read_op(merge(raw, Dict("transmit"=>1)))
    old=O.SeatSheet(:soft, 0.0016, true)
    @test !hasproperty(O.record(old), :transmit)
    @test !O.read_op(JSON.parse(JSON.json(O.record(old)))).transmit
    @test O._opposed_support(1, 2) && O._opposed_support(2, 1)
    @test O._opposed_support(3, 2) && O._opposed_support(1, 3)
    @test !O._opposed_support(1, 1) && !O._opposed_support(0, 3)
    # Fold a strip back and forth. The middle hinge cannot touch either
    # plate, but both incident faces have self-contact reactions.
    m=O.create_rect_mesh(O.paper_spec(:square); nx = 6, ny = 2)
    for (i, p) in pairs(m.rest_uv)
        strip=round(Int, 30p[1])
        m.positions[i]=X(isodd(strip) ? 1/30 : 0.0, p[2], strip*0.00010-0.00005)
    end
    w=O.ShellWork(m, O.FaceBond[], 0.0004)
    lid=0.0005
    plain=O._seat_zone(m, lid, 0.0)
    loaded=O._seat_zone(m, lid, 0.0, w)
    @test issubset(plain, loaded)
    @test length(loaded)>length(plain)
    @test all(iszero, m.rest_angles)
    @test isempty(O._seat_zone(m, lid+0.001, 0.0, w))
    @test isempty(O._seat_zone(m, lid, 1.0, w))
    m.positions .+= Ref(X(0, 0, 0.01))
    @test isempty(O._seat_zone(m, lid, 0.0, w))
    # Check the stronger plate against energy differences, including both signs.
    plate=O.SeatPlates(0.001, 4O.TABLE_K)
    x=X[X(0.0, 0.0, -0.0003), X(0.0, 0.0, 0.002)]
    g=zero(x)
    H=zeros(6, 6)
    O.table!(g, H, x, plate)
    d=X[X(0.0, 0.0, 1.0), X(0.0, 0.0, -0.5)]
    value(t) = O.table!(nothing, nothing, x+t*d, plate)
    @test (value(1e-7)-value(-1e-7))/2e-7≈sum(dot.(d, g)) rtol=1e-7
    @test H[3, 3]==H[6, 6]==plate.stiffness
end
