@testitem "Large free systems and the legacy dense solve give the same physical step" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    m=create_rect_mesh(paper_spec(:square); nx = 14, ny = 14)
    x=m.positions
    for (i, (u, v)) in pairs(m.rest_uv)
        x[i]=X(u, v, 0.002sin(8u)*cos(9v))
    end
    w=O.ShellWork(m)
    grip=GrabState(true, 19, x[19]+X(0, 0, 0.04), 10.0)
    damping=0.12
    for countfree in (O.ADAPT_LIMIT, O.ADAPT_LIMIT+1, length(x))
        fill!(w.p.pinned, false)
        # Include interior pinned rows as well as fixed endpoints.
        w.p.pinned[1:3:(3 * (length(x) - countfree))].=true
        O.shell_terms!(w.gradient, w.H, x, w, grip, 0.0005)
        ids=findall(repeat(.!w.p.pinned; inner = 3))
        free=w.H[ids, ids]
        for k in axes(free, 1)
            free[k, k]+=damping
        end
        rhs=-collect(Iterators.flatten(w.gradient))[ids]
        O.ldiv!(O.cholesky!(O.Symmetric(free, :L)), rhs)
        @test (@inferred O.direction!(w, damping))===nothing
        @test isapprox(w.rhs[eachindex(rhs)], rhs; atol = 1e-12, rtol = 1e-9)
        @test all(iszero, w.step[w.p.pinned])
        @test maximum(p->sum(abs2, p), w.step)<=0.015^2+1e-14
        first=copy(w.step)
        O.shell_terms!(w.gradient, w.H, x, w, grip, 0.0005)
        O.direction!(w, damping)
        @test w.step==first
    end
end
