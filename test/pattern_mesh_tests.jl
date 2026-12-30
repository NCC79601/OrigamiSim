@testitem "Material panels share chains independent of stroke order" tags=[:unit] begin
    using OrigamiSim: PointUV, Score, scored_mesh, _cross2
    for paper in (:square, :a4)
        spec=paper_spec(paper)
        w, h=spec.width, spec.height
        lines=[Score(PointUV(0, h/2), PointUV(w, h/2), VALLEY),
            Score(PointUV(w/2, 0), PointUV(w/2, h), MOUNTAIN)]
        mesh=scored_mesh(lines, paper)
        other=scored_mesh(reverse(lines), paper)
        uv=mesh.rest_uv
        @test uv==other.rest_uv
        @test mesh.triangles==other.triangles
        @test mesh.rest_angles==other.rest_angles
        @test length(uv)-2length(mesh.triangles)+length(mesh.hinge_edges)==1
        @test length(unique(uv))==length(uv)
        @test sheet_area(mesh)≈w*h
        for line in lines
            axis=line.b-line.a
            ids=findall(p->abs(_cross2(axis, p-line.a))<1e-14, uv)
            sort!(ids; by = i->sum(abs2, uv[i]-line.a))
            @test uv[first(ids)]==line.a && uv[last(ids)]==line.b
            edges=Set((a, b) for (a, b, _, _) in mesh.hinge_edges)
            @test all(minmax(i, j) in edges for (i, j) in zip(ids, Iterators.drop(ids, 1)))
        end
    end
end
