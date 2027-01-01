@testitem "Pressure at a shared wire pick separates the two material faces" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    function stroke(delta)
        mesh=create_rect_mesh(paper_spec(:square); nx = 2, ny = 2)
        for (e, (i, j, _, _)) in enumerate(mesh.hinge_edges)
            if mesh.rest_uv[i][2]==mesh.rest_uv[j][2]==0.1
                mesh.crease_kinds[e]=PRESSED
            end
        end
        k=only(findall(==(V(0.1, 0.1)), mesh.rest_uv))
        mesh.rest_uv[k]+=V(0, delta)
        return mesh
    end
    exact=stroke(0.0)
    raw=stroke(Float64(Float32(0.1))-0.1)
    original=deepcopy(raw)
    @test length(O._memory_runs(raw))==2
    cells=O.bench_panels(O.Score[], raw)
    @test length(cells)==2
    @test Set(Set.(cells))==Set(Set.(O.bench_panels(O.Score[], exact)))
    @test all(p->length(p)==4, cells)
    @test !any(p->O.in_panel(p, V(0.08, 0.13)) && O.in_panel(p, V(0.08, 0.07)), cells)
    @test raw.rest_uv==original.rest_uv
    @test raw.hinge_edges==original.hinge_edges
    @test raw.crease_kinds==original.crease_kinds
    @test raw.rest_angles==original.rest_angles
    @test length(O.bench_panels(O.Score[], stroke(1e-5)))==1
end

@testitem "Joined stroke recovery respects gaps, turns and existing corners" tags=[:unit] begin
    const O=OrigamiSim
    const V=O.PointUV
    uv=V[(0, 0.1), (0.1, 0.100000004), (0.2, 0.1),
        (0.1, 0.100000004), (0.1, 0.2), (0.15, 0.1)]
    @test isempty(O._joint_chords(uv, [(1, 2), (4, 3)]))
    @test isempty(O._joint_chords(uv, [(1, 2), (2, 5)]))
    @test isempty(O._joint_chords(uv, [(2, 3), (2, 6)]))
    for runs in ([(1, 2), (2, 3)], [(2, 1), (3, 2)], [(2, 3), (2, 1)], [(1, 2), (3, 2)])
        chord=only(O._joint_chords(uv, runs))
        @test minmax(chord...)==(1, 3)
    end
    # The chord grazes an unrelated corner. Do not introduce a tiny triangle.
    cells=[V[(0.0, 0.100000004), (0.1, 0.0), (0.2, 0.2)]]
    copy0=deepcopy(cells)
    O._partition_strokes!(cells, uv, [(1, 3)]; recovered = true)
    @test cells==copy0
end
