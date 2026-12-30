@testitem "Physics structs, precomputation, and sync_pins!" tags=[:unit] begin
    using OrigamiSim
    const SMatrix = OrigamiSim.SMatrix
    const SVector = OrigamiSim.SVector

    # Concrete SoA layout check for Enzyme.jl readiness
    @test all(isconcretetype, fieldtypes(MaterialParams))
    @test all(isconcretetype, fieldtypes(SolverParams))
    @test all(isconcretetype, fieldtypes(GrabState))
    @test all(isconcretetype, fieldtypes(PhysicsData))

    # Parameter defaults and validation
    mat = MaterialParams()
    @test mat.youngs_modulus == 4.0e9
    @test mat.poisson == 0.3
    @test mat.density == 800.0
    @test mat.bending_thickness == 1.0e-4
    @test mat.crease_stiffness_scale == 0.05

    @test_throws ArgumentError MaterialParams(; youngs_modulus = 0.0)
    @test_throws ArgumentError MaterialParams(; youngs_modulus = -1.0)
    @test_throws ArgumentError MaterialParams(; youngs_modulus = NaN)
    @test_throws ArgumentError MaterialParams(; poisson = -0.01)
    @test_throws ArgumentError MaterialParams(; poisson = 0.5)
    @test_throws ArgumentError MaterialParams(; poisson = Inf)
    @test_throws ArgumentError MaterialParams(; density = 0.0)
    @test_throws ArgumentError MaterialParams(; bending_thickness = 0.0)
    @test_throws ArgumentError MaterialParams(; crease_stiffness_scale = 0.0)

    solver = SolverParams()
    @test solver.dt ≈ 1.0 / 60.0
    @test solver.substeps == 10
    @test solver.damping == 30.0
    @test solver.grab_stiffness == 35.0

    @test_throws ArgumentError SolverParams(; dt = 0.0)
    @test_throws ArgumentError SolverParams(; substeps = 0)
    @test_throws ArgumentError SolverParams(; damping = -1.0)
    @test_throws ArgumentError SolverParams(; grab_stiffness = 0.0)

    g0 = GrabState()
    @test !g0.active
    @test g0.vertex == 1
    @test g0.target == SVector(0.0, 0.0, 0.0)
    @test g0.stiffness == 35.0

    g1 = GrabState(true, 3, SVector(0.1, 0.2, 0.3), 120.0)
    @test g1.active && g1.vertex == 3 && g1.stiffness == 120.0
    @test_throws ArgumentError GrabState(true, 0, SVector(0.0, 0.0, 0.0), 80.0)
    @test_throws ArgumentError GrabState(true, 1, SVector(NaN, 0.0, 0.0), 80.0)
    @test_throws ArgumentError GrabState(true, 1, SVector(0.0, 0.0, 0.0), -1.0)

    # Precomputation invariants: mass conservation, K * C = I, crease stiffness scaling
    spec = paper_spec(:a4)
    mesh = create_rect_mesh(spec; nx = 4, ny = 4)
    mesh.crease_kinds[1] = VALLEY
    mesh.crease_kinds[2] = MOUNTAIN
    pdata = build_physics_data(mesh, mat)
    pdata_flat = build_physics_data(create_rect_mesh(spec; nx = 4, ny = 4), mat)

    total_mass = sum(inv(w) for w in pdata.base_inv_mass)
    expected_mass = mat.density * mat.bending_thickness * spec.width * spec.height
    @test total_mass ≈ expected_mass rtol = 1e-12

    id3 = SMatrix{3, 3, Float64, 9}(1, 0, 0, 0, 1, 0, 0, 0, 1)
    for t in eachindex(pdata.triangles)
        @test pdata.mem_stiffness[t] * pdata.mem_compliance[t] ≈ id3 atol = 1e-12
    end

    @test pdata.hinge_stiffness[1] ≈
          pdata_flat.hinge_stiffness[1] * mat.crease_stiffness_scale rtol = 1e-12
    @test pdata.hinge_stiffness[2] ≈
          pdata_flat.hinge_stiffness[2] * mat.crease_stiffness_scale rtol = 1e-12
    @test pdata.hinge_stiffness[3] ≈ pdata_flat.hinge_stiffness[3] rtol = 1e-12

    # sync_pins! updates inv_mass and pin_targets in-place
    mesh.pinned[1] = true
    mesh.positions[1] = SVector(0.123, -0.456, 0.05)
    sync_pins!(pdata, mesh)
    @test pdata.pinned[1]
    @test pdata.inv_mass[1] == 0.0
    @test pdata.pin_targets[1] == mesh.positions[1]
    @test pdata.inv_mass[2] == pdata.base_inv_mass[2]

    mesh.pinned[1] = false
    sync_pins!(pdata, mesh)
    @test !pdata.pinned[1]
    @test pdata.inv_mass[1] == pdata.base_inv_mass[1]
end

@testitem "Dihedral angle sign convention and analytic gradient" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    # Flat hinge along +x: tri1 = (p1, p2, opp1) has +z normal, tri2 = (p2, p1, opp2) has +z normal
    p1 = SVector(0.0, 0.0, 0.0)
    p2 = SVector(1.0, 0.0, 0.0)
    opp1_flat = SVector(0.0, 1.0, 0.0)
    opp2_flat = SVector(0.0, -1.0, 0.0)

    @test dihedral_angle(p1, p2, opp1_flat, opp2_flat) ≈ 0.0 atol = 1e-15

    # 90 deg valley fold: tri2 flap lifted toward +z -> theta = +pi/2
    opp2_v90 = SVector(0.0, 0.0, 1.0)
    @test dihedral_angle(p1, p2, opp1_flat, opp2_v90) ≈ 0.5 * pi atol = 1e-14

    # 90 deg mountain fold: tri2 flap lowered toward -z -> theta = -pi/2
    opp2_m90 = SVector(0.0, 0.0, -1.0)
    @test dihedral_angle(p1, p2, opp1_flat, opp2_m90) ≈ -0.5 * pi atol = 1e-14

    # Symmetric valley & mountain folds across (-pi, pi)
    for deg in (-150.0, -90.0, -35.0, 0.0, 42.0, 90.0, 135.0)
        rad = deg * pi / 180.0
        half_r = 0.5 * rad
        o1 = SVector(0.2, cos(half_r), sin(half_r))
        o2 = SVector(0.7, -cos(half_r), sin(half_r))
        theta = dihedral_angle(p1, p2, o1, o2)
        @test theta ≈ rad atol = 1e-13
        # Swapping hinge direction and opposite vertices preserves the signed angle
        @test dihedral_angle(p2, p1, o2, o1) ≈ rad atol = 1e-13
    end

    # Finite-difference check of dihedral_angle_and_grad on a generic skewed 3D quad
    pts = [
        SVector(0.12, -0.05, 0.03),
        SVector(1.31, 0.24, -0.17),
        SVector(0.45, 0.92, 0.54),
        SVector(0.68, -0.78, 0.39)
    ]
    theta, g1, g2, go1, go2 = dihedral_angle_and_grad(pts[1], pts[2], pts[3], pts[4])
    @test theta ≈ dihedral_angle(pts[1], pts[2], pts[3], pts[4]) atol = 1e-15
    grads = (g1, g2, go1, go2)
    eps_fd = 1e-7
    for k in 1:4
        for c in 1:3
            d = SVector(c == 1 ? eps_fd : 0.0, c == 2 ? eps_fd : 0.0, c == 3 ? eps_fd : 0.0)
            p_plus = copy(pts)
            p_minus = copy(pts)
            p_plus[k] += d
            p_minus[k] -= d
            fd = (dihedral_angle(p_plus[1], p_plus[2], p_plus[3], p_plus[4]) -
                  dihedral_angle(p_minus[1], p_minus[2], p_minus[3], p_minus[4])) /
                 (2.0 * eps_fd)
            @test grads[k][c] ≈ fd atol=1e-7 rtol=1e-6
        end
    end

    # Degenerate guard
    theta_deg, dg1, dg2, dgo1, dgo2 = dihedral_angle_and_grad(p1, p1, opp1_flat, opp2_flat)
    @test theta_deg == 0.0
    @test iszero(dg1) && iszero(dg2) && iszero(dgo1) && iszero(dgo2)
end

@testitem "Energy and residual finite-difference gradient and rigid invariance" tags=[:unit] begin
    using OrigamiSim
    const SMatrix = OrigamiSim.SMatrix
    const SVector = OrigamiSim.SVector

    spec = paper_spec(:square)
    mesh = create_rect_mesh(spec; nx = 3, ny = 3)
    for e in eachindex(mesh.hinge_edges)
        mesh.rest_angles[e] = isodd(e) ? 0.25 : -0.15
        mesh.crease_kinds[e] = isodd(e) ? VALLEY : FLAT
    end

    # Deterministic 3D non-planar deformation
    for i in eachindex(mesh.positions)
        p = mesh.positions[i]
        mesh.positions[i] = SVector(
            p[1] * 1.015 + 0.004 * sin(12.0 * p[2]),
            p[2] * 0.988 + 0.003 * cos(9.0 * p[1]),
            0.015 * sin(10.0 * p[1] + 7.0 * p[2]) + 0.008 * p[1] * p[2] * 100.0
        )
    end

    pdata = build_physics_data(mesh)
    R = similar(mesh.positions)

    # 1. Free mesh without grab
    residual!(R, mesh.positions, pdata)
    eps_fd = 1e-7
    pos = copy(mesh.positions)
    function fd_rel_error(R_vec, pos_vec, pd, gr)
        err = 0.0
        ref = 0.0
        for i in eachindex(pos_vec)
            pd.pinned[i] && continue
            for c in 1:3
                d = SVector(
                    c == 1 ? eps_fd : 0.0,
                    c == 2 ? eps_fd : 0.0,
                    c == 3 ? eps_fd : 0.0
                )
                p_orig = pos_vec[i]
                pos_vec[i] = p_orig + d
                e_plus = energy(pos_vec, pd; grab = gr)
                pos_vec[i] = p_orig - d
                e_minus = energy(pos_vec, pd; grab = gr)
                pos_vec[i] = p_orig
                fd = (e_plus - e_minus) / (2.0 * eps_fd)
                err = max(err, abs(R_vec[i][c] - fd))
                ref = max(ref, abs(fd))
            end
        end
        return (err, ref)
    end
    max_err, max_ref = fd_rel_error(R, pos, pdata, GrabState())
    @test max_ref > 0.0
    @test max_err / max_ref < 1e-6

    # 2. With pinned vertices and active grab spring
    mesh.pinned[1] = true
    mesh.pinned[4] = true
    sync_pins!(pdata, mesh)
    grab = GrabState(; active = true, vertex = length(pos),
        target = pos[end] + SVector(0.01, -0.02, 0.05), stiffness = 80.0)
    residual!(R, pos, pdata; grab = grab)

    @test iszero(R[1])
    @test iszero(R[4])

    max_err_g, max_ref_g = fd_rel_error(R, pos, pdata, grab)
    @test max_err_g / max_ref_g < 1e-6

    # 3. Rigid-body translation and arbitrary 3D rotation invariance (unpinned, no grab)
    mesh.pinned[1] = false
    mesh.pinned[4] = false
    sync_pins!(pdata, mesh)

    e_ref = energy(pos, pdata)
    R_ref = similar(pos)
    residual!(R_ref, pos, pdata)

    # Arbitrary Rodrigues rotation matrix around axis (1, 2, -3) by 1.13 rad + translation
    axis = SVector(1.0, 2.0, -3.0)
    axis = axis / sqrt(sum(axis .* axis))
    ang = 1.13
    ca = cos(ang)
    sa = sin(ang)
    ux, uy, uz = axis[1], axis[2], axis[3]
    K_skew = SMatrix{3, 3, Float64, 9}(
        0.0, uz, -uy,
        -uz, 0.0, ux,
        uy, -ux, 0.0
    )
    I3 = SMatrix{3, 3, Float64, 9}(1, 0, 0, 0, 1, 0, 0, 0, 1)
    Q = I3 + sa * K_skew + (1.0 - ca) * (K_skew * K_skew)
    shift = SVector(1.25, -0.83, 2.41)

    pos_rot = [Q * p + shift for p in pos]
    e_rot = energy(pos_rot, pdata)
    @test abs(e_rot - e_ref) / max(1.0, abs(e_ref)) < 1e-12

    R_rot = similar(pos)
    residual!(R_rot, pos_rot, pdata)
    max_r_diff = maximum(
        maximum(abs.(R_rot[i] - Q * R_ref[i])) for i in eachindex(pos)
    )
    max_r_scale = maximum(maximum(abs.(r)) for r in R_ref)
    @test max_r_diff / max(1.0, max_r_scale) < 1e-12
end

@testitem "Zero-allocation physics kernels and XPBD step" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    function measure_allocs()
        spec = paper_spec(:a4)
        mesh = create_rect_mesh(spec; nx = 6, ny = 6)
        mesh.pinned[1] = true
        pdata = build_physics_data(mesh)
        solver = SolverParams()
        grab = GrabState(; active = true, vertex = length(mesh.positions),
            target = mesh.positions[end] + SVector(0.0, 0.0, 0.05))
        R = similar(mesh.positions)

        # Warm-up
        sync_pins!(pdata, mesh)
        energy(mesh.positions, pdata; grab = grab)
        residual!(R, mesh.positions, pdata; grab = grab)
        max_residual_norm(mesh.positions, pdata; grab = grab)
        xpbd_step!(mesh, pdata, solver; grab = grab)

        a_sync = @allocated sync_pins!(pdata, mesh)
        a_energy = @allocated energy(mesh.positions, pdata; grab = grab)
        a_res = @allocated residual!(R, mesh.positions, pdata; grab = grab)
        a_norm = @allocated max_residual_norm(mesh.positions, pdata; grab = grab)
        a_step = @allocated xpbd_step!(mesh, pdata, solver; grab = grab)
        return (a_sync, a_energy, a_res, a_norm, a_step)
    end

    a_sync, a_energy, a_res, a_norm, a_step = measure_allocs()
    @test a_sync == 0
    @test a_energy == 0
    @test a_res == 0
    @test a_norm == 0
    @test a_step == 0
end

@testitem "Interactive A4 drag stability, area preservation, and determinism" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    function run_drag_sim()
        spec = paper_spec(:a4)
        mesh = create_rect_mesh(spec; target_edge_length = 0.007)
        # Pin the entire left edge (u == 0)
        for i in eachindex(mesh.rest_uv)
            if mesh.rest_uv[i][1] <= 1e-12
                mesh.pinned[i] = true
            end
        end
        pdata = build_physics_data(mesh)
        solver = SolverParams(; dt = 1.0 / 60.0, substeps = 10, damping = 8.0, grab_stiffness = 80.0)

        # Opposite top-right corner is the last vertex
        corner_idx = length(mesh.positions)
        @test !mesh.pinned[corner_idx]
        start_pos = mesh.positions[corner_idx]
        target_pos = start_pos + SVector(0.0, 0.0, 0.10)
        grab = GrabState(; active = true, vertex = corner_idx,
            target = target_pos, stiffness = solver.grab_stiffness)

        rest_area = sheet_area(mesh)
        last_res = Inf
        for _ in 1:60
            last_res = xpbd_step!(mesh, pdata, solver; grab = grab)
        end
        return (mesh, pdata, corner_idx, start_pos, target_pos, rest_area, last_res)
    end

    mesh1, pdata1, corner_idx, start_pos, target_pos, rest_area, last_res = run_drag_sim()
    mesh2, _, _, _, _, _, _ = run_drag_sim()

    # Mesh resolution (~2500 tris)
    @test length(mesh1.triangles) == 2520

    # All positions and residual are finite
    @test isfinite(last_res)
    @test all(p -> isfinite(p[1]) && isfinite(p[2]) && isfinite(p[3]), mesh1.positions)

    # Pinned vertices stayed exactly fixed
    for i in eachindex(mesh1.positions)
        if pdata1.pinned[i]
            @test mesh1.positions[i] == pdata1.pin_targets[i]
            @test iszero(mesh1.velocities[i])
        end
    end

    # Dragged corner lifted substantially toward +z target
    end_pos = mesh1.positions[corner_idx]
    @test end_pos[3] > 0.05
    start_dist = sqrt(sum((start_pos - target_pos) .^ 2))
    end_dist = sqrt(sum((end_pos - target_pos) .^ 2))
    @test end_dist < 0.5 * start_dist

    # Total sheet area preserved within 2%
    final_area = sheet_area(mesh1)
    @test abs(final_area - rest_area) / rest_area < 0.02

    # Smooth out-of-plane bending (interior vertices lifted positively, no wild overshoot)
    z_vals = [p[3] for p in mesh1.positions]
    @test maximum(z_vals) <= 0.12
    @test minimum(z_vals) >= -0.05
    @test count(z -> z > 0.01, z_vals) > 50

    # Bit-identical determinism across runs
    @test mesh1.positions == mesh2.positions
    @test mesh1.velocities == mesh2.velocities
end

@testitem "XPBD equilibrium convergence on creased fold" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    # 1x1 square with a single diagonal valley crease targeting +45 degrees
    spec = paper_spec(:square)
    mesh = create_rect_mesh(spec; nx = 1, ny = 1)
    # Pin triangle 1 (v1, v2, opp1) to fix rigid body modes
    v1, v2, opp1, opp2 = mesh.hinge_edges[1]
    mesh.pinned[v1] = true
    mesh.pinned[v2] = true
    mesh.pinned[opp1] = true

    target_angle = pi / 4
    mesh.rest_angles[1] = target_angle
    mesh.crease_kinds[1] = VALLEY

    pdata = build_physics_data(mesh)
    solver = SolverParams(; dt = 1.0 / 60.0, substeps = 10, damping = 5.0)

    res = let r = Inf
        for _ in 1:300
            r = xpbd_step!(mesh, pdata, solver)
        end
        r
    end

    final_angle = dihedral_angle(
        mesh.positions[v1],
        mesh.positions[v2],
        mesh.positions[opp1],
        mesh.positions[opp2]
    )
    @test final_angle ≈ target_angle atol = 1e-3
    @test res < 1e-5
end

@testitem "Damped paper release avoids springy overshoot" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    spec = paper_spec(:square)
    mesh = create_rect_mesh(spec; nx = 8, ny = 8)
    for i in eachindex(mesh.rest_uv)
        if mesh.rest_uv[i][1] <= 1e-12
            mesh.pinned[i] = true
        end
    end

    pdata = build_physics_data(mesh)
    solver = SolverParams()
    corner_idx = length(mesh.positions)
    target_pos = mesh.positions[corner_idx] + SVector(0.0, 0.0, 0.08)
    grab = GrabState(;
        active = true,
        vertex = corner_idx,
        target = target_pos,
        stiffness = solver.grab_stiffness
    )

    for _ in 1:30
        xpbd_step!(mesh, pdata, solver; grab = grab)
    end
    @test mesh.positions[corner_idx][3] > 0.03

    # Release grab and verify smooth air-damped relaxation without large negative bounce
    released = GrabState(; active = false, stiffness = solver.grab_stiffness)
    corner_z_trace = Float64[]
    speeds = Float64[]
    for _ in 1:45
        xpbd_step!(mesh, pdata, solver; grab = released)
        push!(corner_z_trace, mesh.positions[corner_idx][3])
        max_spd = maximum(sqrt(sum(v .* v)) for v in mesh.velocities)
        push!(speeds, max_spd)
    end

    @test minimum(corner_z_trace) > -0.015
    @test speeds[end] < speeds[1] * 0.2
    @test speeds[end] < 0.05
end

@testitem "180-degree fold branch-cut continuity" tags=[:unit] begin
    using OrigamiSim
    const SVector = OrigamiSim.SVector

    # 1. Verify energy & residual! smoothness across ±π for 1x1 folded hinge
    spec_sq = paper_spec(:square)
    for (kind, target_ang) in ((VALLEY, Float64(pi)), (MOUNTAIN, -Float64(pi)))
        mesh = create_rect_mesh(spec_sq; nx = 1, ny = 1)
        v1, v2, opp1, opp2 = mesh.hinge_edges[1]
        mesh.pinned[v1] = true
        mesh.pinned[v2] = true
        mesh.pinned[opp1] = true
        mesh.crease_kinds[1] = kind
        mesh.rest_angles[1] = target_ang
        pdata = build_physics_data(mesh)
        R = Vector{SVector{3, Float64}}(undef, length(mesh.positions))

        # Test slightly under 180°, exactly 180°, and slightly past 180° (wrapped in atan2)
        for deg in (175.0, 180.0, 185.0)
            p1 = mesh.positions[v1]
            p2 = mesh.positions[v2]
            e_dir = p2 - p1
            e_hat = e_dir / sqrt(sum(e_dir .* e_dir))
            # Rotate opp2 around hinge axis e_hat from flat state
            base = mesh.positions[opp2] - p1
            # Rodrigues formula around -e_hat for valley (+theta)
            ax = kind === VALLEY ? -e_hat : e_hat
            ang = deg * pi / 180.0
            c = cos(ang)
            s = sin(ang)
            k_cross_v = SVector(
                ax[2] * base[3] - ax[3] * base[2],
                ax[3] * base[1] - ax[1] * base[3],
                ax[1] * base[2] - ax[2] * base[1]
            )
            k_dot_v = sum(ax .* base)
            pos = copy(mesh.positions)
            pos[opp2] = p1 + base * c + k_cross_v * s + ax * (k_dot_v * (1.0 - c))

            residual!(R, pos, pdata)
            eps_fd = 1e-7
            for comp in 1:3
                d = SVector(
                    comp == 1 ? eps_fd : 0.0,
                    comp == 2 ? eps_fd : 0.0,
                    comp == 3 ? eps_fd : 0.0
                )
                p_plus = copy(pos)
                p_minus = copy(pos)
                p_plus[opp2] += d
                p_minus[opp2] -= d
                fd = (energy(p_plus, pdata) - energy(p_minus, pdata)) / (2.0 * eps_fd)
                @test R[opp2][comp] ≈ fd atol=1e-6 rtol=1e-5
            end
        end
    end
end

@testitem "XPBD midline fold on a structured A4 sheet" tags=[:unit] begin
    using OrigamiSim

    spec = paper_spec(:a4)
    for kind in (VALLEY, MOUNTAIN), cold_start in (false, true)

        mesh = create_rect_mesh(spec; nx = 12, ny = 16)
        mid = spec.width / 2
        hinges = findall(mesh.hinge_edges) do (i, j, _, _)
            mesh.rest_uv[i][1] == mesh.rest_uv[j][1] && mesh.rest_uv[i][1] ≈ mid
        end
        @test length(hinges) == 16
        mesh.crease_kinds[hinges] .= kind
        # Pin a single triangle to the left of the fold to eliminate rigid-body drift.
        center = OrigamiSim.SVector(spec.width / 4, spec.height / 2)
        pin = argmin(t -> sum(abs2, sum(mesh.rest_uv[i] for i in t) / 3 - center), mesh.triangles)
        mesh.pinned[collect(pin)] .= true
        pdata = build_physics_data(mesh)
        solver = SolverParams()
        target = kind == VALLEY ? Float64(pi) : -Float64(pi)
        ramp = cold_start ? 1 : 40
        for step in 1:ramp
            t = step / ramp
            angle = (t * t * (3 - 2t)) * target
            mesh.rest_angles[hinges] .= angle
            pdata.rest_angles[hinges] .= angle
            xpbd_step!(mesh, pdata, solver)
        end
        for _ in 1:120
            xpbd_step!(mesh, pdata, solver)
        end

        @test all(p -> all(isfinite, p), mesh.positions)
        @test sheet_area(mesh) ≈ spec.width * spec.height rtol = 0.02
        # Compare on the target branch even when atan2 wraps an individual hinge.
        errors = map(hinges) do h
            i, j, k, l = mesh.hinge_edges[h]
            p = mesh.positions
            theta = dihedral_angle(p[i], p[j], p[k], p[l])
            abs(rem2pi(theta - target, RoundNearest))
        end
        @test sum(errors) / length(errors) < 0.24
    end
end

@testitem "Zero residual alone admits overlapping layers" tags=[:unit] begin
    using OrigamiSim

    # An ideal zero-thickness half turn is outside the interactive angle range.
    # Nonadjacent vertices coincide despite an elastic equilibrium. This gives
    # a counterexample against certifying collision safety by residual alone.
    paper = paper_spec(:a4)
    mesh = create_rect_mesh(paper; nx = 4, ny = 2)
    mid = paper.width / 2
    for (e, (i, j, _, _)) in pairs(mesh.hinge_edges)
        if mesh.rest_uv[i][1] == mesh.rest_uv[j][1] == mid
            mesh.crease_kinds[e] = VALLEY
            mesh.rest_angles[e] = pi
        end
    end
    for (i, p) in pairs(mesh.positions)
        if p[1] > mid
            mesh.positions[i] = Base.setindex(p, paper.width - p[1], 1)
        end
    end
    @test mesh.rest_uv[1] != mesh.rest_uv[5]
    @test mesh.positions[1] == mesh.positions[5]
    @test max_residual_norm(mesh.positions, build_physics_data(mesh)) < 1e-9
end
