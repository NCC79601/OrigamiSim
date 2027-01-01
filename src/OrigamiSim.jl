"""
    OrigamiSim

Material-space geometry, discrete shells and a replayable folding studio.
"""
module OrigamiSim

using HTTP: HTTP
using JSON: JSON
using LinearAlgebra: Symmetric, cholesky!, ldiv!, norm
using PrecompileTools: @compile_workload
using StaticArrays: SMatrix, SVector

export PaperPreset, SQUARE, A4, CUSTOM
export CreaseKind, FLAT, MOUNTAIN, VALLEY, BOUNDARY, PRESSED
export PaperSpec, SheetMesh, paper_spec, create_rect_mesh, sheet_area
export MaterialParams, SolverParams, GrabState, PhysicsData
export build_physics_data, sync_pins!
export dihedral_angle, dihedral_angle_and_grad
export energy, residual!, max_residual_norm, xpbd_step!

include("types.jl")
include("sheet.jl")
include("physics.jl")
include("xpbd.jl")
include("chords.jl")

include("history.jl")
include("flex.jl")
include("pattern_mesh.jl")
include("contact.jl")
include("layer_bonds.jl")
include("quasistatic.jl")
include("refine_score.jl")
include("panel_guides.jl")
include("imprint_panels.jl")
include("bench_mesh.jl")
include("bench_motion.jl")
include("layer_pressure.jl")
include("crease_angle.jl")
include("edge_grip.jl")
include("adaptive.jl")
include("material_pin.jl")
include("pressure_mesh.jl")
include("mesh_quality.jl")
include("point_grip.jl")
include("spread.jl")
include("pressure.jl")
include("lip_sites.jl")
include("sampling.jl")
include("lip_grip.jl")
include("lip_pressure.jl")
include("hands.jl")
include("platen.jl")
include("reach_sampling.jl")
include("align_reach.jl")
include("stack_grip.jl")
include("fingers.jl")
include("iron.jl")
include("squeeze.jl")
include("manipulation.jl")
include("seated_load.jl")
include("stack_sampling.jl")
include("stack_fan.jl")
include("stack_support.jl")
include("reopen.jl")
include("pinch.jl")
include("turn_layout.jl")
include("turn_layers.jl")
include("turn_clearance.jl")
include("turn_shell.jl")
include("bench.jl")
include("protocol.jl")
include("gestures.jl")
include("server.jl")
export start_server, serve

@compile_workload begin
    h = History()
    snapshot(h, active(h), false, UInt32(0))
    bench=append_op(h, Bench())
    marked=append_op(bench, Score(PointUV(0, 0.14), PointUV(0.21, 0.17), VALLEY))
    anchored=append_op(marked, Anchor(PointUV(0.1, 0.02), true))
    pull=parse_command("""{"type":"pull","at":[0.11,0.23],"delta":[0.0,-0.002,0.004],"finish":true}""")
    moved, _, _=respond(anchored, nothing, pull, UInt32(5))
    respond(
        moved, nothing, parse_command(JSON.json((;
            type = "load", document = document(moved)))), UInt32(6))
    edge=parse_command("""{"type":"preview","op":{"op":"edge","at":[0,0.1],"target":[0.2,0.1],"progress":0.15}}""")
    respond(h, nothing, edge, UInt32(7))
end

end
