# The existing CST and dihedral energies also drive the interactive, damped
# quasi-static solve. J' K J is a descent metric, not the exact tangent.
const BENCH_MATERIAL = MaterialParams(; youngs_modulus = 2.0e6,
    bending_thickness = 0.002, crease_stiffness_scale = 0.10)
const CONTACT_GAP = 0.001
const CONTACT_K = 12000.0
const TABLE_K = 16000.0

struct ShellWork
    p::PhysicsData
    contact::ContactData
    H::Matrix{Float64}
    rhs::Vector{Float64}
    step::Vector{Offset3}
    trial::Vector{Offset3}
    gradient::Vector{Offset3}
end

function ShellWork(m::SheetMesh)
    n=length(m.positions)
    return ShellWork(build_physics_data(m, BENCH_MATERIAL), ContactData(m), zeros(3n, 3n),
        zeros(3n), zeros(Offset3, n), zeros(Offset3, n), zeros(Offset3, n))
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
# depends on height. No panel is identified as a top or bottom layer.
function table!(g, H, x, ceiling)
    E=0.0
    @inbounds for i in eachindex(x)
        z=x[i][3]
        depth=z-clamp(z, 0.0, ceiling isa Real ? ceiling : ceiling[i])
        if !iszero(depth)
            E+=0.5*TABLE_K*depth^2
            g[i]+=Offset3(0, 0, TABLE_K*depth)
            H===nothing || (H[3i, 3i]+=TABLE_K)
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
        g[i]+=s.stiffness*d
        if H!==nothing
            for k in (3i - 2):(3i)
                H[k, k]+=s.stiffness
            end
        end
    end
    return cost
end

function shell_terms!(g, H, x, w, grip, ceiling, springs = ())
    p=w.p
    H===nothing || shell_metric!(H, x, p, grip)
    residual!(g, x, p; grab = grip)
    E=energy(x, p; grab = grip)
    E+=springs!(g, H, x, springs)
    E+=table!(g, H, x, ceiling)
    cost, count, gap=contact!(g, H, x, w.contact, CONTACT_GAP, CONTACT_K)
    @inbounds for i in eachindex(x)
        p.pinned[i] && (g[i]=zero(Offset3))
    end
    return E+cost, count, gap
end

function direction!(w, damping)
    H=w.H
    g=w.gradient
    rhs=w.rhs
    @inbounds for i in eachindex(g), k in 1:3

        row=3i-3+k
        if w.p.pinned[i]
            for j in axes(H, 1)
                H[j, row]=0.0
                H[row, j]=0.0
            end
        end
        H[row, row]+=damping
        rhs[row]=-g[i][k]
    end
    ldiv!(cholesky!(Symmetric(H, :L)), rhs)
    @inbounds for i in eachindex(g)
        w.step[i]=Offset3(rhs[3i - 2], rhs[3i - 1], rhs[3i])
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
        abs(b-a)<0.65 && abs(b)<pi-0.002 || return false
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

function minimize!(
        x, w, grip, n; ceiling = Inf, damping = 0.12, springs = (), motion = nothing)
    for _ in 1:n
        E, _, _=shell_terms!(w.gradient, w.H, x, w, grip, ceiling, springs)
        isfinite(E) ||
            throw(ArgumentError("The sheet became unstable. Try a shorter pull."))
        maximum(_normsq, w.gradient)<1e-14 && break
        direction!(w, damping)
        slope=0.0
        @inbounds for i in eachindex(x)
            slope+=_dot3(w.gradient[i], w.step[i])
        end
        alpha=contact_limit(x, w.step, w.contact, CONTACT_GAP)
        accepted=false
        while alpha>=1e-6
            @inbounds for i in eachindex(x)
                w.trial[i]=x[i]+alpha*w.step[i]
            end
            if hinge_safe(x, w.trial, w.p.hinge_edges)
                trial, _, _=shell_terms!(
                    w.gradient, nothing, w.trial, w, grip, ceiling, springs)
                if trial<=E+1e-4*alpha*slope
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
    return nothing
end
