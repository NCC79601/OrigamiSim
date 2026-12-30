@testitem "Mesh binary round trip and malformed packets" tags=[:unit] begin
    const O=OrigamiSim
    mesh=create_rect_mesh(paper_spec(:a4); nx = 1, ny = 1)
    pkt=O.mesh_bytes(mesh, UInt32(17))
    @test pkt[1:8]==UInt8[0x4f, 0x53, 0x4d, 0x31, 17, 0, 0, 0]
    m=O.decode_mesh(pkt)
    @test m.id==17
    @test m.positions==Float32[x for p in mesh.positions for x in p]
    @test m.uvs==Float32[x for p in mesh.rest_uv for x in p]
    @test m.indices==UInt32[i-1 for f in mesh.triangles for i in f]
    for bad in (pkt[1:15], pkt[1:(end - 1)], [pkt; 0x00])
        @test_throws ArgumentError O.decode_mesh(bad)
    end
    for offset in (1, 9, 13, 17, 17+12length(mesh.positions), length(pkt)-3)
        bad=copy(pkt)
        bad[offset:(offset + 3)].=0xff
        @test_throws ArgumentError O.decode_mesh(bad)
    end
end
