@testitem "Aqua.jl QA" tags=[:qa] begin
    using Aqua
    using OrigamiSim

    Aqua.test_all(OrigamiSim)
end

@testitem "JET.jl static check" tags=[:qa] begin
    using JET
    using OrigamiSim

    JET.test_package(OrigamiSim; target_modules = (OrigamiSim,))
end
