using SparseArrays: SparseMatrixCSC
using LinearAlgebra: cholesky

# The existing CST and dihedral energies also drive the interactive, damped
# quasi-static solve. J' K J is a descent metric, not the exact tangent.
const BENCH_MATERIAL = MaterialParams(; youngs_modulus = 2.0e6,
    bending_thickness = 0.002, crease_stiffness_scale = 0.10)
const CONTACT_GAP = 0.001
const SEATED_GAP=0.00020
const CONTACT_K = 12000.0
# Numerical clearance for a worked stack, independent of the CCD guard.
const COMPACT_GAP=0.00002
const HINGE_LIMIT=pi-0.002
const TABLE_K = 16000.0

# Reuse the CSC storage across load steps. Contact can add or remove
# entries on each step, so the sparsity pattern itself is not cached.
struct SparseStep
    columns::Vector{Int}
    rows::Vector{Int}
    values::Vector{Float64}
end
function SparseStep(n)
    capacity=n>ADAPT_LIMIT ? 3n : 0
    return SparseStep(Vector{Int}(undef, capacity+1), sizehint!(Int[], 32capacity),
        sizehint!(Float64[], 32capacity))
end

struct ShellWork
    p::PhysicsData
    contact::ContactData
    cache::ContactCache
    free::Vector{Int}
    H::Matrix{Float64}
    sparse::SparseStep
    rhs::Vector{Float64}
    step::Vector{Offset3}
    trial::Vector{Offset3}
    gradient::Vector{Offset3}
    bonds::BondWork
    gap::Float64
end

ShellWork(m, b::BenchState; gap = b.gap, bonds = b.bonds) = ShellWork(m, bonds, gap)
function ShellWork(m::SheetMesh, bonds::Vector{FaceBond} = FaceBond[], gap = CONTACT_GAP)
    n=length(m.positions)
    data=ContactData(m)
    return ShellWork(build_physics_data(m, BENCH_MATERIAL), data,
        ContactCache(m.positions, data), zeros(Int, 3n), zeros(3n, 3n), SparseStep(n),
        zeros(3n), zeros(Offset3, n), zeros(Offset3, n), zeros(Offset3, n), bond_work(m, bonds), gap)
end

@inline function add_block!(H, i, j, B)
    @inbounds for b in 1:3, a in 1:3

        H[3i - 3 + a, 3j - 3 + b]+=B[a, b]
    end
end

@inline function strain_jacobian(f, g, u, v)
    return SMatrix{3, 3, Float64, 9}(ntuple(Val(9)) do k
        i=(k+2)÷3
        k%3==1 ? u*f[i] : k%3==2 ? v*g[i] : u*g[i]+v*f[i]
    end)
end

function shell_metric!(H, x, p, grip)
    fill!(H, 0.0)
    @inbounds for (t, tri) in pairs(p.triangles)
        i, j, k=tri
        a=x[j]-x[i]
        b=x[k]-x[i]
        D=p.rest_inv_dm[t]
        f=D[1, 1]*a+D[2, 1]*b
        g=D[1, 2]*a+D[2, 2]*b
        U=strain_jacobian(f, g, D[1, 1], D[1, 2])
        V=strain_jacobian(f, g, D[2, 1], D[2, 2])
        J=(-(U+V), U, V)
        for col in 1:3
            K=p.mem_stiffness[t]*J[col]
            for row in 1:3
                add_block!(H, tri[row], tri[col], transpose(J[row])*K)
            end
        end
    end
    @inbounds for (e, edge) in pairs(p.hinge_edges)
        i, j, k, l=edge
        _, u, v, z, w=dihedral_angle_and_grad(x[i], x[j], x[k], x[l])
        J=(u, v, z, w)
        for col in 1:4, row in 1:4

            add_block!(H, edge[row], edge[col], (p.hinge_stiffness[e]*J[row])*transpose(J[col]))
        end
    end
    if grip.active
        for i in (3grip.vertex - 2):(3grip.vertex)
            H[i, i]+=grip.stiffness
        end
    end
    return nothing
end

# A unilateral table and an optional upper platen. Only the contact set
# depends on height. During brush preload the ceiling can lie below
# the table and both unilateral penalties can be active at the same node.
function table!(g, H, x, ceiling, stiffness = TABLE_K)
    E=0.0
    @inbounds for i in eachindex(x)
        z=x[i][3]
        hi=ceiling isa Real ? ceiling : ceiling[i]
        low=min(0.0, z)
        high=max(z-hi, 0.0)
        if low<0 || high>0
            E+=0.5*stiffness*(low^2+high^2)
            g===nothing || (g[i]+=Offset3(0, 0, stiffness*(low+high)))
            H===nothing || (H[3i, 3i]+=stiffness*((low<0)+(high>0)))
        end
    end
    return E
end

# Disjoint-feature contact does not constrain the angle between incident
# faces. Repel a closing hinge just before its hard line-search limit,
# leaving room for neighbouring folds to continue sliding.
function _hinge_barrier!(g, H, x, p)
    E=0.0
    width=0.02
    scale=1e-6
    for edge in p.hinge_edges
        i, j, k, l=edge
        theta=dihedral_angle(x[i], x[j], x[k], x[l])
        d=HINGE_LIMIT-abs(theta)
        d>=width && continue
        d>0 || return Inf
        t=d/width
        E+=scale*(t-1-log(t))
        g===nothing && H===nothing && continue
        _, a, b, c, f=dihedral_angle_and_grad(x[i], x[j], x[k], x[l])
        J=(a, b, c, f)
        torque=sign(theta)*scale*(1/d-1/width)
        stiffness=min(scale/d^2, 1e6)
        for row in 1:4
            g===nothing || (g[edge[row]]+=J[row]*torque)
            if H!==nothing
                for col in 1:4
                    add_block!(H, edge[row], edge[col], (stiffness*J[row])*transpose(J[col]))
                end
            end
        end
    end
    return E
end

# Superpose hand contacts in the same energy, gradient and search metric.
function springs!(g, H, x, springs)
    cost=0.0
    @inbounds for s in springs
        s.active || continue
        i=s.vertex
        d=x[i]-s.target
        cost+=0.5*s.stiffness*_dot3(d, d)
        g===nothing || (g[i]+=s.stiffness*d)
        if H!==nothing
            for k in (3i - 2):(3i)
                H[k, k]+=s.stiffness
            end
        end
    end
    return cost
end

function shell_terms!(g, H, x, w, grip, ceiling, springs = (), cache = nothing)
    p=w.p
    H===nothing || shell_metric!(H, x, p, grip)
    g===nothing || residual!(g, x, p; grab = grip)
    E=energy(x, p; grab = grip)
    compact=w.gap<=COMPACT_GAP
    compact && (E+=_hinge_barrier!(g, H, x, p))
    E+=springs!(g, H, x, springs)
    isempty(w.bonds.samples) || (E+=bond_terms!(g, H, x, w.bonds))
    E+=table!(g, H, x, ceiling)
    cost, count, gap=contact!(g, H, x, w.contact, w.gap, CONTACT_K, cache,
        isempty(w.bonds.samples) ? nothing : w.bonds, compact)
    if g!==nothing
        @inbounds for i in eachindex(x)
            p.pinned[i] && (g[i]=zero(Offset3))
        end
    end
    return E+cost, count, gap
end

# The free-free block of a sheet is sparse. Its contact graph changes
# during a drag, so rebuild the lower triangle in sorted index order.
# Reserve space for the shell neighbours and grow on demand for contacts.
function _sparse_step!(w, n, damping)
    H, free, rhs=w.H, w.free, w.rhs
    cols = resize!(w.sparse.columns, n+1)
    rows = empty!(w.sparse.rows)
    values = empty!(w.sparse.values)
    @inbounds for col in 1:n
        cols[col]=length(rows)+1
        j = free[col]
        push!(rows, col)
        push!(values, H[j, j]+damping)
        for row in (col + 1):n
            a=H[free[row], j]
            iszero(a) && continue
            push!(rows, row)
            push!(values, a)
        end
    end
    cols[end] = length(rows)+1
    A = SparseMatrixCSC(n, n, cols, rows, values)
    b = view(rhs, 1:n)
    copyto!(b, cholesky(Symmetric(A, :L)) \ b)
    return nothing
end

function direction!(w, damping)
    H=w.H
    g=w.gradient
    rhs=w.rhs
    free=w.free
    n=0
    @inbounds for i in eachindex(g)
        w.p.pinned[i] && continue
        for k in 1:3
            n+=1
            free[n]=3i-3+k
            rhs[n]=-g[i][k]
        end
    end
    fill!(w.step, zero(Offset3))
    iszero(n) && return nothing
    # Keep the dense solve for the original mesh budget and for large
    # clamped regions with few free variables. Switch on size, never on
    # measured wall time or the local BLAS thread count.
    if n>3ADAPT_LIMIT
        _sparse_step!(w, n, damping)
    else
        # The fixed increments are zero. Pack the free principal submatrix
        # into the lower triangle in place. Monotone indices ensure every
        # write precedes its source in both row and column.
        if n<length(rhs)
            @inbounds for col in 1:n
                j=free[col]
                for row in col:n
                    H[row, col]=H[free[row], j]
                end
            end
        end
        @inbounds for i in 1:n
            H[i, i]+=damping
        end
        A=view(H, 1:n, 1:n)
        ldiv!(cholesky!(Symmetric(A, :L)), view(rhs, 1:n))
    end
    @inbounds for col in 3:3:n
        w.step[free[col] ÷ 3]=Offset3(rhs[col - 2], rhs[col - 1], rhs[col])
    end

    # Limit linearization error before asking CCD about the swept surface.
    distance=maximum(sqrt∘_normsq, w.step)
    scale=min(1.0, 0.015/max(distance, 1e-15))
    @inbounds for i in eachindex(g)
        w.step[i]*=scale
    end
    return nothing
end
_normsq(x) = _dot3(x, x)

# Incident facets share a hinge, so unsigned distances between disjoint
# primitives alone cannot prevent them from turning through each other.
function hinge_safe(x, y, edges)
    @inbounds for (i, j, k, l) in edges
        a=dihedral_angle(x[i], x[j], x[k], x[l])
        b=dihedral_angle(y[i], y[j], y[k], y[l])
        abs(b-a)<0.65 && abs(b)<HINGE_LIMIT || return false
    end
    return true
end

# Optional view samples of accepted iterates. Allocate the fixed buffers only
# at the transport boundary. Sampling never changes the line search.
mutable struct Motion
    frames::Vector{Vector{Offset3}}
    used::Int
end
Motion(x) = Motion([similar(x) for _ in 1:24], 0)
function sample_motion!(motion::Motion, x)
    motion.used==length(motion.frames) && return
    if motion.used>0
        prev=motion.frames[motion.used]
        maximum(i->_normsq(x[i]-prev[i]), eachindex(x))<0.009^2 && return
    end
    motion.used+=1
    copyto!(motion.frames[motion.used], x)
    return
end

# Along a linear step, the maximum squared length occurs at an endpoint.
# Minimize the convex quadratic on the closed interval for compression.
function _swept_strain_ok(x, y, uv, edges)
    for (i, j) in edges
        a=x[i]-x[j]
        b=y[i]-y[j]
        r2=sum(abs2, uv[i]-uv[j])
        max(sum(abs2, a), sum(abs2, b))<=1.05^2*r2 || return false
        d=b-a
        s=_normsq(d)
        t=s>0 ? clamp(-_dot3(a, d)/s, 0.0, 1.0) : 0.0
        sum(abs2, a+t*d)>=0.95^2*r2 || return false
    end
    return true
end

# For pad pressure, strain_uv shortens an unsafe line search step. For
# staged motion, retry_uv asks the caller to repeat the entire load step
# with a stiffer membrane. Only a retry request returns false.
function minimize!(
        x, w, grip, n; ceiling = Inf, damping = 0.12,
        springs = (), motion = nothing, min_gap = 0.0, strain_uv = nothing,
        retry_uv = nothing, glide = false)
    for _ in 1:n
        E, _, _=shell_terms!(w.gradient, w.H, x, w, grip, ceiling, springs, w.cache)
        isfinite(E) ||
            throw(ArgumentError("The sheet became unstable. Try a shorter pull."))
        maximum(_normsq, w.gradient)<1e-14 && break
        direction!(w, damping)
        slope=0.0
        @inbounds for i in eachindex(x)
            slope+=_dot3(w.gradient[i], w.step[i])
        end
        alpha=contact_limit(x, w.step, w.contact, CONTACT_GAP, w.cache; glide)
        accepted=false
        while alpha>=1e-6
            @inbounds for i in eachindex(x)
                w.trial[i]=x[i]+alpha*w.step[i]
            end
            if (isnothing(strain_uv) ||
                _swept_strain_ok(x, w.trial, strain_uv, w.contact.edges)) &&
               hinge_safe(x, w.trial, w.p.hinge_edges)
                # Armijo backtracking needs only the scalar energy.
                trial, _, distance=shell_terms!(
                    nothing, nothing, w.trial, w, grip, ceiling, springs, w.cache)
                if trial<=E+1e-4*alpha*slope
                    # Stop this loading interval before near-coincident layers
                    # stall the following solve. Never publish a rejected pose.
                    distance<min_gap && break
                    # A hand can stretch a short edge and relax it again inside
                    # one load step. Reject the step before exposing this pose.
                    if !isnothing(retry_uv) &&
                       !_swept_strain_ok(x, w.trial, retry_uv, w.contact.edges)
                        return false
                    end
                    copyto!(x, w.trial)
                    isnothing(motion) || sample_motion!(motion, x)
                    accepted=true
                    break
                end
            end
            alpha*=0.5
        end
        accepted || break
    end
    return true
end
