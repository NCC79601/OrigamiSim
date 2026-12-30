@testitem "All selected waterbomb subsets fold only the requested line" tags=[:unit] begin
    using OrigamiSim: Waterbomb, partial_mesh, pattern_lines, _pattern_distance,
                      BEND_MATERIAL

    lines = pattern_lines(Waterbomb(0.087, nothing, 1, 0.0))
    for mask in UInt8(1):UInt8(7), selected in UInt8(1):UInt8(3)

        if iszero(mask & (1 << (selected-1)))
            @test_throws ArgumentError partial_mesh(mask, selected, 0.0)
            continue
        end
        flat = partial_mesh(mask, selected, 0.0)
        @test all(iszero, flat.rest_angles)
        @test length(flat.triangles) <= 576
        uv = flat.rest_uv
        edges = Set((i, j) for (i, j, _, _) in flat.hinge_edges)
        for (k, line) in pairs(lines)
            iszero(mask & (1 << (k-1))) && continue
            path = findall(p -> iszero(_pattern_distance(line, p)), uv)
            sort!(path; by = i -> sum(abs2, uv[i]-line.a))
            @test uv[first(path)] == line.a
            @test uv[last(path)] == line.b
            @test all(minmax(i, j) in edges
            for (i, j) in zip(path, Iterators.drop(path, 1)))
        end
        for angle in deg2rad.((-175.0, 35.0))
            m = partial_mesh(mask, selected, angle)
            @test m.rest_uv == uv
            @test m.triangles == flat.triangles
            @test sheet_area(m) ≈ 0.210*0.297 rtol = 1e-12
            @test max_residual_norm(m.positions, build_physics_data(m, BEND_MATERIAL)) <
                  1e-8
            active = lines[selected]
            expected = [iszero(_pattern_distance(active, uv[i])) &&
                        iszero(_pattern_distance(active, uv[j])) ? angle : 0.0
                        for (i, j, _, _) in m.hinge_edges]
            @test m.rest_angles == expected
            @test any(!iszero, expected)
        end
    end
    for (mask, selected) in ((0, 1), (8, 1), (7, 0), (7, 4))
        @test_throws ArgumentError partial_mesh(UInt8(mask), UInt8(selected), 0.0)
    end
    for angle in (NaN, Inf, deg2rad(-176.0))
        @test_throws ArgumentError partial_mesh(0x07, 0x02, angle)
    end
end

@testitem "Symmetric waterbomb branch preserves lengths, fold signs and layer order" tags=[:unit] begin
    using OrigamiSim: collapse_mesh, partial_mesh, BEND_MATERIAL, _cross3, SVector, PointUV

    const pivot = PointUV(0.105, 0.192)
    const tol = 1e-12
    flat = partial_mesh(0x07, 0x01, 0.0)
    uv = flat.rest_uv
    left = only(findall(p -> maximum(abs, p-PointUV(0.0, 0.192)) < tol, uv))
    right = only(findall(p -> maximum(abs, p-PointUV(0.21, 0.192)) < tol, uv))
    center = only(findall(p -> maximum(abs, p-pivot) < tol, uv))

    # Plane inequalities hold on entire triangles by convexity. The tail
    # and top bound the four side sectors. Opposite wings stay on opposite
    # sides of x=0. Within each wing, the plane through both horizontal
    # endpoints and the pivot separates the lower and upper facets.
    function separated(x, uv, tip, theta)
        s, c = sincos(theta)
        for (i, point) in pairs(x)
            u, v = uv[i]-pivot
            a, b, z = point - SVector(pivot..., 0.0)
            if v <= -abs(u)+tol
                maximum(abs, point-SVector(uv[i]..., 0.0)) < tol || return false
            else
                z > 0 || return false
            end
            top = -s*b+c*z
            if v >= abs(u)-tol
                abs(top)<tol || return false
            else
                top > 0 || return false
            end
            abs(v)<abs(u)-tol && u*a <= 0 && return false
            layer = (tip[2]-pivot[2])*z - tip[3]*b
            if abs(v)<tol
                abs(layer)<tol || return false
            else
                v*layer < 0 || return false
            end
        end
        return true
    end

    function same_metric(x, uv, (i, j, k))
        for (a, b) in ((i, j), (j, k), (k, i))
            isapprox(sum(abs2, x[b]-x[a]), sum(abs2, uv[b]-uv[a]); rtol = tol) ||
                return false
        end
        return true
    end

    function orientation(x, uv, theta)
        s, c = sincos(theta)
        for (i, j, k) in flat.triangles
            u, v = (uv[i]+uv[j]+uv[k])/3-pivot
            n = _cross3(x[j]-x[i], x[k]-x[i])
            area2 = sqrt(sum(abs2, n))
            area2 > 0 || return false
            expected = if v > abs(u)
                SVector(0.0, -s, c)
            elseif v < -abs(u)
                SVector(0.0, 0.0, 1.0)
            else
                side = sign(u)
                tip = (x[u>0 ? right : left] - SVector(pivot..., 0.0))/0.105
                v > 0 ? side*_cross3(tip, SVector(side, c, s)) :
                side*_cross3(SVector(side, -1.0, 0.0), tip)
            end
            maximum(abs, n/area2-expected)<tol || return false
        end
        return true
    end

    function hinge_check(mesh, theta)
        x = mesh.positions
        for (e, (i, j, k, l)) in pairs(mesh.hinge_edges)
            angle = dihedral_angle(x[i], x[j], x[k], x[l])
            abs(angle-mesh.rest_angles[e])<tol || return false
            u, v = mesh.rest_uv[i]-pivot
            a, b = mesh.rest_uv[j]-pivot
            if abs(v)<tol && abs(b)<tol
                mesh.crease_kinds[e]==MOUNTAIN && abs(angle+theta)<tol || return false
            elseif (abs(u-v)<tol && abs(a-b)<tol) || (abs(u+v)<tol && abs(a+b)<tol)
                mesh.crease_kinds[e]==VALLEY && angle>0 || return false
            else
                mesh.crease_kinds[e]==FLAT && iszero(mesh.rest_angles[e]) || return false
            end
        end
        return true
    end

    @test collapse_mesh(0.0).positions == flat.positions
    for degree in 1:179
        progress = degree/179
        theta = deg2rad(Float64(degree))
        m = collapse_mesh(progress)
        x = m.positions
        @test m.rest_uv == uv
        @test m.triangles == flat.triangles
        @test m.hinge_edges == flat.hinge_edges
        @test x[center] == flat.positions[center]
        @test x[left][1] < x[right][1]
        @test separated(x, uv, x[right], theta)
        @test all(t -> same_metric(x, uv, t), m.triangles)
        @test orientation(x, uv, theta)
        @test hinge_check(m, theta)
        @test count(==(VALLEY), m.crease_kinds)==32
        @test count(==(MOUNTAIN), m.crease_kinds)==16
        data = build_physics_data(m, BEND_MATERIAL)
        @test energy(x, data) < 1e-18
        @test max_residual_norm(x, data) < 1e-8
    end

    closed = collapse_mesh(1.0)
    @test closed.positions[right][1]-closed.positions[left][1] ≈ 7.99630876e-6 atol=1e-13
    @test length(unique(Float32.(p) for p in closed.positions)) == length(uv)
    @test rad2deg(maximum(closed.rest_angles)) ≈ 179.29288424386834
    @test rad2deg(minimum(closed.rest_angles)) ≈ -179.0
    for progress in (0.0, 0.15, 0.5, 1.0)
        a = collapse_mesh(progress)
        b = collapse_mesh(progress)
        @test a.positions == b.positions
        @test a.rest_angles == b.rest_angles
    end
    for p in (-eps(), nextfloat(1.0), NaN, Inf)
        @test_throws ArgumentError collapse_mesh(p)
    end
end

@testitem "Both sides present the four expected layers near closure" tags=[:unit] begin
    using OrigamiSim: collapse_mesh, PointUV, _cross2

    # Trace two vertical rays strictly inside the overlap. Recover depth
    # from each actual triangle and identify its panel by material centroid.
    function layers(mesh, at)
        hits = Tuple{Float64, Symbol}[]
        for (i, j, k) in mesh.triangles
            a, b, c = mesh.positions[i], mesh.positions[j], mesh.positions[k]
            ab, ac = b-a, c-a
            q = at - PointUV(a[1], a[2])
            area = _cross2(ab, ac)
            abs(area)<1e-15 && continue
            u, v = _cross2(q, ac)/area, _cross2(ab, q)/area
            min(u, v, 1-u-v)>0 || continue
            z = a[3]+u*ab[3]+v*ac[3]
            uv = mesh.rest_uv
            x, y = (uv[i]+uv[j]+uv[k])/3-PointUV(0.105, 0.192)
            panel = y < -abs(x) ? :tail : y > abs(x) ? :top : y < 0 ? :lower : :upper
            push!(hits, (z, panel))
        end
        return sort!(hits)
    end

    for degree in 130:179
        mesh = collapse_mesh(degree/179)
        for side in (-1, 1)
            hits = layers(mesh, PointUV(0.105+side*0.0281, 0.192-0.0617))
            @test last.(hits) == [:tail, :lower, :upper, :top]
            @test all(>(0), diff(first.(hits)))
        end
    end
end
