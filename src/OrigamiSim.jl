"""
    OrigamiSim

Material-space paper geometry, discrete shells and a replayable single-fold studio.
"""
module OrigamiSim

using HTTP: HTTP
using JSON: JSON
using PrecompileTools: @compile_workload
using StaticArrays: SMatrix, SVector

export PaperPreset, SQUARE, A4, CUSTOM
export CreaseKind, FLAT, MOUNTAIN, VALLEY, BOUNDARY
export PaperSpec, SheetMesh, paper_spec, create_rect_mesh, sheet_area
export MaterialParams, SolverParams, GrabState, PhysicsData
export build_physics_data, sync_pins!
export dihedral_angle, dihedral_angle_and_grad
export energy, residual!, max_residual_norm, xpbd_step!

include("types.jl")
include("sheet.jl")
include("physics.jl")
include("xpbd.jl")
include("singlefold.jl")

include("history.jl")
include("protocol.jl")
include("server.jl")
export start_server, serve

@compile_workload begin
    h = History()
    snapshot(h, nothing, false, UInt32(0))
    cmd = parse_command("""{"type":"commit","op":{"op":"crease","a":[0,0.297],"b":[0.21,0.087],"angle":0.8}}""")
    h1, c, preview = transition(h, cmd)
    snapshot(h1, c, preview, UInt32(1))
    snapshot(h1, advance(c, Fold(1.0)), true, UInt32(2))
end

end
