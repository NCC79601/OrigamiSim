"""
    dihedral_angle(p1, p2, p_opp1, p_opp2) -> Real

Compute the signed dihedral fold angle in radians in `[-π, π]` across shared edge `(p1, p2)`
between positively oriented triangles `(p1, p2, p_opp1)` and `(p2, p1, p_opp2)`.

Follows the FOLD sign convention: flat is `0`, valley fold (flaps lifted toward `+z`) is
`> 0`, and mountain fold is `< 0`. Returns `0` for degenerate triangles or edges.

Pure and differentiable away from degeneracies and angle cuts. Generic over `SVector{3, T}` (`T <: Real`).
"""
@inline function dihedral_angle(
        p1::SVector{3, T},
        p2::SVector{3, T},
        p_opp1::SVector{3, T},
        p_opp2::SVector{3, T}
) where {T <: Real}
    F = float(T)
    e = p2 - p1
    a1 = p_opp1 - p1
    a2 = p_opp2 - p1
    n1 = _cross3(e, a1)
    n2 = _cross3(a2, e)
    len2_e = _dot3(e, e)
    len2_n1 = _dot3(n1, n1)
    len2_n2 = _dot3(n2, n2)
    tol = F(1e-30)
    if len2_e <= tol || len2_n1 <= tol || len2_n2 <= tol
        return zero(F)
    end
    inv_len_e = inv(sqrt(F(len2_e)))
    e_hat = e * inv_len_e
    sin_part = _dot3(_cross3(n2, n1), e_hat)
    cos_part = _dot3(n1, n2)
    return atan(F(sin_part), F(cos_part))
end

"""
    dihedral_angle_and_grad(p1, p2, p_opp1, p_opp2) -> (theta, g1, g2, g_opp1, g_opp2)

Compute the signed dihedral fold angle `theta` in radians (FOLD convention: valley `> 0`,
mountain `< 0`, flat `0`) together with its exact analytic gradients `(g1, g2, g_opp1,
g_opp2)` in `rad/m` with respect to `(p1, p2, p_opp1, p_opp2)`.

Returns zero angle and zero gradients for degenerate triangles or edges.
Pure and differentiable away from degeneracies and angle cuts. Generic over `SVector{3, T}` (`T <: Real`).
"""
@inline function dihedral_angle_and_grad(
        p1::SVector{3, T},
        p2::SVector{3, T},
        p_opp1::SVector{3, T},
        p_opp2::SVector{3, T}
) where {T <: Real}
    F = float(T)
    z = zero(SVector{3, F})
    e = p2 - p1
    a1 = p_opp1 - p1
    a2 = p_opp2 - p1
    n1 = _cross3(e, a1)
    n2 = _cross3(a2, e)
    len2_e = _dot3(e, e)
    len2_n1 = _dot3(n1, n1)
    len2_n2 = _dot3(n2, n2)
    tol = F(1e-30)
    if len2_e <= tol || len2_n1 <= tol || len2_n2 <= tol
        return (zero(F), z, z, z, z)
    end
    len_e = sqrt(F(len2_e))
    inv_len_e = inv(len_e)
    e_hat = e * inv_len_e
    sin_part = _dot3(_cross3(n2, n1), e_hat)
    cos_part = _dot3(n1, n2)
    theta = atan(F(sin_part), F(cos_part))

    g_opp1 = (len_e / F(len2_n1)) * n1
    g_opp2 = (len_e / F(len2_n2)) * n2
    inv_len2_e = inv(F(len2_e))
    s1 = _dot3(a1, e) * inv_len2_e
    s2 = _dot3(a2, e) * inv_len2_e
    g1 = -(one(F) - s1) * g_opp1 - (one(F) - s2) * g_opp2
    g2 = -s1 * g_opp1 - s2 * g_opp2
    return (theta, g1, g2, g_opp1, g_opp2)
end

# Move the atan2 cut away from the requested near-closed fold. This is locally smooth.
@inline function _angle_diff(theta::F, rest_angle::F)::F where {F <: Real}
    two_pi = F(2.0 * pi)
    half_pi = F(0.5 * pi)
    theta_u = if rest_angle > half_pi && theta < -half_pi
        theta + two_pi
    elseif rest_angle < -half_pi && theta > half_pi
        theta - two_pi
    else
        theta
    end
    return theta_u - rest_angle
end

"""
    energy(positions, pdata::PhysicsData; grab::GrabState = GrabState()) -> Real

Evaluate the total smooth elastic potential energy `E(x; p)` in joules:
CST St. Venant–Kirchhoff membrane energy + Discrete Shells dihedral bending energy +
optional soft grab spring energy (when `grab.active && !pdata.pinned[grab.vertex]`).

Throws a `DimensionMismatch` if `length(positions) != length(pdata.pinned)`, or a
`BoundsError` if `grab.active` and `grab.vertex` is out of bounds.

Differentiable on a fixed smooth branch, generic over `AbstractVector{SVector{3, T}}` (`T <: Real`),
allocation-free.
"""
function energy(
        positions::AbstractVector{SVector{3, T}},
        pdata::PhysicsData;
        grab::GrabState = GrabState()
) where {T <: Real}
    F = float(T)
    n_verts = length(pdata.pinned)
    length(positions) == n_verts ||
        throw(DimensionMismatch("positions length does not match PhysicsData"))

    e_mem = zero(F)
    triangles = pdata.triangles
    rest_inv_dm = pdata.rest_inv_dm
    mem_stiffness = pdata.mem_stiffness
    half = F(0.5)

    @inbounds for t in eachindex(triangles)
        i1, i2, i3 = triangles[t]
        x1 = positions[i1]
        x2 = positions[i2]
        x3 = positions[i3]
        ds1 = x2 - x1
        ds2 = x3 - x1
        B = rest_inv_dm[t]
        f1 = B[1, 1] * ds1 + B[2, 1] * ds2
        f2 = B[1, 2] * ds1 + B[2, 2] * ds2
        c = SVector{3, F}(
            half * (_dot3(f1, f1) - one(F)),
            half * (_dot3(f2, f2) - one(F)),
            _dot3(f1, f2)
        )
        s = mem_stiffness[t] * c
        e_mem += half * _dot3(c, s)
    end

    e_bend = zero(F)
    hinge_edges = pdata.hinge_edges
    hinge_stiffness = pdata.hinge_stiffness
    rest_angles = pdata.rest_angles

    @inbounds for e in eachindex(hinge_edges)
        v1, v2, opp1, opp2 = hinge_edges[e]
        theta = dihedral_angle(positions[v1], positions[v2], positions[opp1], positions[opp2])
        dtheta = _angle_diff(theta, F(rest_angles[e]))
        e_bend += half * hinge_stiffness[e] * dtheta * dtheta
    end

    e_grab = zero(F)
    if grab.active
        v = grab.vertex
        (1 <= v <= n_verts) || throw(BoundsError(positions, v))
        @inbounds if !pdata.pinned[v]
            diff = positions[v] - grab.target
            e_grab = half * grab.stiffness * _dot3(diff, diff)
        end
    end

    return e_mem + e_bend + e_grab
end

"""
    residual!(R, positions, pdata::PhysicsData; grab::GrabState = GrabState()) -> R

Compute the exact analytic energy gradient `R = ∇_x E(x; p)` in newtons into `R`, zeroing
all pinned degrees of freedom (`pdata.pinned[i] == true`).

Throws a `DimensionMismatch` if `R` or `positions` lengths do not match `pdata`, or a
`BoundsError` if `grab.active` and `grab.vertex` is out of bounds.

Differentiable on a fixed smooth branch. Pure in-place kernel (mutates only `R`), type-stable, allocation-free after warm-up.
"""
function residual!(
        R::AbstractVector{SVector{3, T}},
        positions::AbstractVector{SVector{3, T}},
        pdata::PhysicsData;
        grab::GrabState = GrabState()
) where {T <: Real}
    n_verts = length(pdata.pinned)
    (length(R) == n_verts && length(positions) == n_verts) ||
        throw(DimensionMismatch("R and positions lengths must match PhysicsData"))

    z = zero(SVector{3, T})
    @inbounds for i in 1:n_verts
        R[i] = z
    end

    triangles = pdata.triangles
    rest_inv_dm = pdata.rest_inv_dm
    mem_stiffness = pdata.mem_stiffness
    half = T(0.5)

    @inbounds for t in eachindex(triangles)
        i1, i2, i3 = triangles[t]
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
        f1 = b11 * ds1 + b21 * ds2
        f2 = b12 * ds1 + b22 * ds2
        c = SVector{3, T}(
            half * (_dot3(f1, f1) - one(T)),
            half * (_dot3(f2, f2) - one(T)),
            _dot3(f1, f2)
        )
        s = mem_stiffness[t] * c
        pf1 = s[1] * f1 + s[3] * f2
        pf2 = s[3] * f1 + s[2] * f2
        g2 = b11 * pf1 + b12 * pf2
        g3 = b21 * pf1 + b22 * pf2
        g1 = -(g2 + g3)
        R[i1] += g1
        R[i2] += g2
        R[i3] += g3
    end

    hinge_edges = pdata.hinge_edges
    hinge_stiffness = pdata.hinge_stiffness
    rest_angles = pdata.rest_angles

    @inbounds for e in eachindex(hinge_edges)
        v1, v2, opp1, opp2 = hinge_edges[e]
        theta, g1, g2, g_opp1, g_opp2 = dihedral_angle_and_grad(
            positions[v1], positions[v2], positions[opp1], positions[opp2]
        )
        tau = hinge_stiffness[e] * _angle_diff(theta, T(rest_angles[e]))
        R[v1] += tau * g1
        R[v2] += tau * g2
        R[opp1] += tau * g_opp1
        R[opp2] += tau * g_opp2
    end

    if grab.active
        v = grab.vertex
        (1 <= v <= n_verts) || throw(BoundsError(positions, v))
        @inbounds if !pdata.pinned[v]
            R[v] += grab.stiffness * (positions[v] - grab.target)
        end
    end

    pinned = pdata.pinned
    @inbounds for i in 1:n_verts
        if pinned[i]
            R[i] = z
        end
    end

    return R
end

"""
    max_residual_norm(positions, pdata::PhysicsData; grab::GrabState = GrabState()) -> Float64

Evaluate [`residual!`](@ref) into `pdata.residual_buf` and return its `ℓ∞` norm in newtons
with zero allocations.
"""
function max_residual_norm(
        positions::AbstractVector{SVector{3, Float64}},
        pdata::PhysicsData;
        grab::GrabState = GrabState()
)::Float64
    R = pdata.residual_buf
    residual!(R, positions, pdata; grab = grab)
    max_val = 0.0
    @inbounds for i in eachindex(R)
        r = R[i]
        m = max(abs(r[1]), max(abs(r[2]), abs(r[3])))
        max_val = max(max_val, m)
    end
    return max_val
end
