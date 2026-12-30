@inline function _solve_spd3(
        A::SMatrix{3, 3, Float64, 9},
        b::SVector{3, Float64}
)::SVector{3, Float64}
    a11 = A[1, 1]
    a21 = A[2, 1]
    a31 = A[3, 1]
    a22 = A[2, 2]
    a32 = A[3, 2]
    a33 = A[3, 3]

    a11 > 0.0 || return SVector{3, Float64}(0.0, 0.0, 0.0)
    l11 = sqrt(a11)
    inv_l11 = inv(l11)
    l21 = a21 * inv_l11
    l31 = a31 * inv_l11

    d22 = a22 - l21 * l21
    d22 > 0.0 || return SVector{3, Float64}(0.0, 0.0, 0.0)
    l22 = sqrt(d22)
    inv_l22 = inv(l22)
    l32 = (a32 - l31 * l21) * inv_l22

    d33 = a33 - l31 * l31 - l32 * l32
    d33 > 0.0 || return SVector{3, Float64}(0.0, 0.0, 0.0)
    l33 = sqrt(d33)
    inv_l33 = inv(l33)

    y1 = b[1] * inv_l11
    y2 = (b[2] - l21 * y1) * inv_l22
    y3 = (b[3] - l31 * y1 - l32 * y2) * inv_l33

    x3 = y3 * inv_l33
    x2 = (y2 - l32 * x3) * inv_l22
    x1 = (y1 - l21 * x2 - l31 * x3) * inv_l11
    return SVector{3, Float64}(x1, x2, x3)
end

@inline function _solve_grab_constraint!(
        positions::Vector{SVector{3, Float64}},
        inv_mass::Vector{Float64},
        pinned::BitVector,
        grab::GrabState,
        lambda_grab::SVector{3, Float64},
        inv_h2::Float64
)::SVector{3, Float64}
    if grab.active && grab.stiffness > 0.0
        v = grab.vertex
        @inbounds if !pinned[v]
            w = inv_mass[v]
            if w > 0.0
                alpha_grab = inv(grab.stiffness) * inv_h2
                c_grab = positions[v] - grab.target
                dlambda = -(c_grab + alpha_grab * lambda_grab) / (w + alpha_grab)
                positions[v] = positions[v] + w * dlambda
                return lambda_grab + dlambda
            end
        end
    end
    return lambda_grab
end

@inline function _solve_membrane_constraint!(
        positions::Vector{SVector{3, Float64}},
        inv_mass::Vector{Float64},
        triangles::Vector{NTuple{3, Int}},
        rest_inv_dm::Vector{SMatrix{2, 2, Float64, 4}},
        mem_compliance::Vector{SMatrix{3, 3, Float64, 9}},
        lambda_mem::Vector{SVector{3, Float64}},
        t::Int,
        inv_h2::Float64
)::Nothing
    @inbounds begin
        i1, i2, i3 = triangles[t]
        w1 = inv_mass[i1]
        w2 = inv_mass[i2]
        w3 = inv_mass[i3]
        if w1 == 0.0 && w2 == 0.0 && w3 == 0.0
            return nothing
        end

        x1 = positions[i1]
        x2 = positions[i2]
        x3 = positions[i3]
        ds1 = x2 - x1
        ds2 = x3 - x1
        B = rest_inv_dm[t]
        b11 = B[1, 1]
        b21 = B[2, 1]
        b12 = B[1, 2]
        b22 = B[2, 2]
        b1_sum = -(b11 + b21)
        b2_sum = -(b12 + b22)

        f1 = b11 * ds1 + b21 * ds2
        f2 = b12 * ds1 + b22 * ds2
        f11 = _dot3(f1, f1)
        f12 = _dot3(f1, f2)
        f22 = _dot3(f2, f2)

        c = SVector{3, Float64}(
            0.5 * (f11 - 1.0),
            0.5 * (f22 - 1.0),
            f12
        )

        # Symmetric J M^{-1} J^T using factored rest-shape weights
        s11 = w1 * b1_sum * b1_sum + w2 * b11 * b11 + w3 * b21 * b21
        s12 = w1 * b1_sum * b2_sum + w2 * b11 * b12 + w3 * b21 * b22
        s22 = w1 * b2_sum * b2_sum + w2 * b12 * b12 + w3 * b22 * b22

        g11 = s11 * f11
        g12 = s12 * f12
        g13 = s11 * f12 + s12 * f11
        g22 = s22 * f22
        g23 = s12 * f22 + s22 * f12
        g33 = s11 * f22 + 2.0 * s12 * f12 + s22 * f11

        alpha_tilde = mem_compliance[t] * inv_h2
        A = SMatrix{3, 3, Float64, 9}(
            g11 + alpha_tilde[1, 1], g12 + alpha_tilde[2, 1], g13 + alpha_tilde[3, 1],
            g12 + alpha_tilde[1, 2], g22 + alpha_tilde[2, 2], g23 + alpha_tilde[3, 2],
            g13 + alpha_tilde[1, 3], g23 + alpha_tilde[2, 3], g33 + alpha_tilde[3, 3]
        )
        lam = lambda_mem[t]
        rhs = -(c + alpha_tilde * lam)
        dlam = _solve_spd3(A, rhs)
        lambda_mem[t] = lam + dlam

        u1 = dlam[1] * f1 + dlam[3] * f2
        u2 = dlam[3] * f1 + dlam[2] * f2
        if w1 > 0.0
            positions[i1] = x1 + w1 * (b1_sum * u1 + b2_sum * u2)
        end
        if w2 > 0.0
            positions[i2] = x2 + w2 * (b11 * u1 + b12 * u2)
        end
        if w3 > 0.0
            positions[i3] = x3 + w3 * (b21 * u1 + b22 * u2)
        end
    end
    return nothing
end

@inline function _solve_bending_constraint!(
        positions::Vector{SVector{3, Float64}},
        inv_mass::Vector{Float64},
        hinge_edges::Vector{NTuple{4, Int}},
        hinge_stiffness::Vector{Float64},
        rest_angles::Vector{Float64},
        lambda_bend::Vector{Float64},
        e::Int,
        inv_h2::Float64
)::Nothing
    @inbounds begin
        kb = hinge_stiffness[e]
        if kb <= 0.0
            return nothing
        end
        v1, v2, opp1, opp2 = hinge_edges[e]
        w1 = inv_mass[v1]
        w2 = inv_mass[v2]
        w_opp1 = inv_mass[opp1]
        w_opp2 = inv_mass[opp2]
        if w1 == 0.0 && w2 == 0.0 && w_opp1 == 0.0 && w_opp2 == 0.0
            return nothing
        end

        p1 = positions[v1]
        p2 = positions[v2]
        po1 = positions[opp1]
        po2 = positions[opp2]
        theta, g1, g2, go1, go2 = dihedral_angle_and_grad(p1, p2, po1, po2)
        c_bend = _angle_diff(theta, rest_angles[e])
        alpha_b = inv(kb) * inv_h2
        denom = w1 * _dot3(g1, g1) + w2 * _dot3(g2, g2) +
                w_opp1 * _dot3(go1, go1) + w_opp2 * _dot3(go2, go2) + alpha_b
        if denom <= 0.0
            return nothing
        end

        lam = lambda_bend[e]
        dlam = -(c_bend + alpha_b * lam) / denom
        lambda_bend[e] = lam + dlam

        if w1 > 0.0
            positions[v1] = p1 + (w1 * dlam) * g1
        end
        if w2 > 0.0
            positions[v2] = p2 + (w2 * dlam) * g2
        end
        if w_opp1 > 0.0
            positions[opp1] = po1 + (w_opp1 * dlam) * go1
        end
        if w_opp2 > 0.0
            positions[opp2] = po2 + (w_opp2 * dlam) * go2
        end
    end
    return nothing
end

"""
    xpbd_step!(
        mesh::SheetMesh,
        pdata::PhysicsData,
        solver::SolverParams;
        grab::GrabState = GrabState()
    ) -> Float64

Advance `mesh.positions` and `mesh.velocities` by one frame (`solver.dt` seconds) using
`solver.substeps` deterministic substepped XPBD iterations, and return the resulting
[`max_residual_norm`](@ref) in newtons.

Each substep executes a Symmetric Gauss–Seidel sweep (`grab -> membrane -> bending ->
bending(rev) -> membrane(rev) -> grab`) with accumulated XPBD Lagrange multipliers. Measure the
residual separately since a finite sweep need not reach static equilibrium.
This time integrator mutates the state and scratch buffers. Differentiate the
equilibrium residual on free coordinates for static shape sensitivities.

Throws a `DimensionMismatch` if `mesh` and `pdata` vertex counts differ, or a `BoundsError`
if `grab.active` and `grab.vertex` is out of bounds. Allocation-free after warm-up.
"""
function xpbd_step!(
        mesh::SheetMesh,
        pdata::PhysicsData,
        solver::SolverParams;
        grab::GrabState = GrabState()
)::Float64
    positions = mesh.positions
    velocities = mesh.velocities
    n_verts = length(positions)
    (n_verts == length(pdata.inv_mass) && length(velocities) == n_verts) ||
        throw(DimensionMismatch("mesh vertex count does not match PhysicsData"))

    if grab.active
        (1 <= grab.vertex <= n_verts) || throw(BoundsError(positions, grab.vertex))
    end

    h = solver.dt / Float64(solver.substeps)
    inv_h = inv(h)
    inv_h2 = inv_h * inv_h
    damp_factor = exp(-solver.damping * h)
    zero3 = SVector{3, Float64}(0.0, 0.0, 0.0)

    prev_positions = pdata.prev_positions
    inv_mass = pdata.inv_mass
    pinned = pdata.pinned
    pin_targets = pdata.pin_targets
    triangles = pdata.triangles
    rest_inv_dm = pdata.rest_inv_dm
    mem_compliance = pdata.mem_compliance
    lambda_mem = pdata.lambda_mem
    hinge_edges = pdata.hinge_edges
    hinge_stiffness = pdata.hinge_stiffness
    rest_angles = pdata.rest_angles
    lambda_bend = pdata.lambda_bend

    n_tris = length(triangles)
    n_hinges = length(hinge_edges)

    for _ in 1:(solver.substeps)
        # 1. Save previous positions and predict free vertices
        @inbounds for i in 1:n_verts
            if pinned[i]
                pt = pin_targets[i]
                positions[i] = pt
                prev_positions[i] = pt
            else
                x = positions[i]
                prev_positions[i] = x
                positions[i] = x + h * velocities[i]
            end
        end

        # 2. Zero Lagrange multipliers for this substep
        lambda_grab = zero3
        @inbounds for t in 1:n_tris
            lambda_mem[t] = zero3
        end
        @inbounds for e in 1:n_hinges
            lambda_bend[e] = 0.0
        end

        # 3. Forward pass: grab -> membrane -> bending
        lambda_grab = _solve_grab_constraint!(
            positions, inv_mass, pinned, grab, lambda_grab, inv_h2
        )
        for t in 1:n_tris
            _solve_membrane_constraint!(
                positions, inv_mass, triangles, rest_inv_dm,
                mem_compliance, lambda_mem, t, inv_h2
            )
        end
        for e in 1:n_hinges
            _solve_bending_constraint!(
                positions, inv_mass, hinge_edges, hinge_stiffness,
                rest_angles, lambda_bend, e, inv_h2
            )
        end

        # 4. Backward pass (Symmetric Gauss-Seidel): bending -> membrane -> grab
        for e in n_hinges:-1:1
            _solve_bending_constraint!(
                positions, inv_mass, hinge_edges, hinge_stiffness,
                rest_angles, lambda_bend, e, inv_h2
            )
        end
        for t in n_tris:-1:1
            _solve_membrane_constraint!(
                positions, inv_mass, triangles, rest_inv_dm,
                mem_compliance, lambda_mem, t, inv_h2
            )
        end
        lambda_grab = _solve_grab_constraint!(
            positions, inv_mass, pinned, grab, lambda_grab, inv_h2
        )

        # 5. Update velocities with exponential damping and clamp pinned vertices
        @inbounds for i in 1:n_verts
            if pinned[i]
                positions[i] = pin_targets[i]
                velocities[i] = zero3
            else
                velocities[i] = ((positions[i] - prev_positions[i]) * inv_h) * damp_factor
            end
        end
    end

    return max_residual_norm(positions, pdata; grab = grab)
end
