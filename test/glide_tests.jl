@testitem "A moving separating plane certifies closely rolling facets" tags=[:unit] begin
    const O=OrigamiSim
    const X=O.Offset3
    gap=O.CONTACT_GAP
    ids=(1, 2, 3, 4)
    for kind in (Val(:vf), Val(:ee))
        vertex=kind isa Val{:vf}
        x=vertex ? [X(0, 0, 1e-8), X(-0.01, -0.01, 0), X(0.01, -0.01, 0), X(0, 0.01, 0)] :
          [X(0, -0.01, 1e-8), X(0, 0.01, 1e-8), X(-0.01, 0, 0), X(0.01, 0, 0)]
        dx=[X(0, 0, p[1]*0.5) for p in x]
        data=vertex ? O.ContactData([(2, 3, 4)], NTuple{2, Int}[]) :
             O.ContactData(NTuple{3, Int}[], [(1, 2), (3, 4)])
        slow=O.contact_limit(x, dx, data, gap)
        fast=O.contact_limit(x, dx, data, gap; glide = true)
        @test 0<slow<1e-3
        @test 10slow<fast<=1
        cache=O.ContactCache(x, data)
        @test O.contact_limit(x, dx, data, gap, cache; glide = true)==fast
        # The two surfaces are apart at both endpoints but cross twice.
        # Their signed vertical gap is 0.1 - 0.5t + 0.5t^2 in mm.
        for i in 1:(vertex ? 1 : 2)
            x[i]=X(0, x[i][2], 0.0001)
            dx[i]=X(-0.001, 0, -0.0005)
        end
        old=O.contact_limit(x, dx, data, gap)
        bound=O.contact_limit(x, dx, data, gap; glide = true)
        @test 0<old<=bound<(1-sqrt(0.2))/2
        @test O._glide_limit(kind, x, dx, ids, 1.0, gap, old)<(1-sqrt(0.2))/2
        @test O.contact_limit(x, dx, data, gap, cache; glide = true)==bound
        @test O._glide_limit(kind, x, dx, ids, old, gap, old)==old
        @test O._glide_limit(kind, x, dx, ids, 1.0, gap, 0.0)>=0
    end
end
