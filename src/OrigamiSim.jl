"""
    OrigamiSim

Material-space geometry, discrete shells and a replayable A4 folding studio.
"""
module OrigamiSim

using HTTP: HTTP
using JSON: JSON
using LinearAlgebra: Symmetric, cholesky!, ldiv!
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
include("waterbomb.jl")
include("handfold.jl")
include("flex.jl")
include("pattern_mesh.jl")
include("collapse.jl")
include("contact.jl")
include("quasistatic.jl")
include("refine_score.jl")
include("panel_guides.jl")
include("bench_mesh.jl")
include("bench_motion.jl")
include("bench.jl")
include("protocol.jl")
include("gestures.jl")
include("server.jl")
export start_server, serve

@compile_workload begin
    h = History()
    snapshot(h, nothing, false, UInt32(0))
    cmd = parse_command("""{"type":"commit","op":{"op":"crease","a":[0,0.297],"b":[0.21,0.087],"angle":0.8}}""")
    h1, c, preview = transition(h, cmd)
    snapshot(h1, c, preview, UInt32(1))
    snapshot(h1, advance(c, Fold(1.0)), true, UInt32(2))
    pattern=parse_command("""{"type":"commit","op":{"op":"waterbomb","right":0.087,"horizontal":null,"line":"A","angle":0}}""")
    h2, _, _=respond(h, nothing, pattern, UInt32(2))
    respond(h2, nothing, parse_command("""{"type":"collapse","progress":0.5}"""), UInt32(3))
    first=append_op(h, Trace(PointUV(0, 0.297), PointUV(0.210, 0.087)))
    second=append_op(first, Trace(PointUV(0, 0.087), PointUV(0.210, 0.297)))
    snapshot(second, active(second), false, UInt32(4))
    bench=append_op(h, Bench())
    marked=append_op(bench, Score(PointUV(0, 0.14), PointUV(0.21, 0.17), VALLEY))
    anchored=append_op(marked, Anchor(PointUV(0.1, 0.02), true))
    pull=parse_command("""{"type":"pull","at":[0.11,0.23],"delta":[0.0,-0.002,0.004],"finish":true}""")
    moved, _, _=respond(anchored, nothing, pull, UInt32(5))
    respond(
        moved, nothing, parse_command(JSON.json((;
            type = "load", document = document(moved)))), UInt32(6))
    # Warm the topologies and exact request shapes used by pointer events.
    grab = parse_command("""{"type":"bend","at":[0.16,0.23],"delta":[0.01,0.01,0.02],"hold":false}""")
    hold = parse_command("""{"type":"bend","delta":[0.01,0.01,0.03],"hold":true}""")
    relax = parse_command("""{"type":"relax"}""")
    for base in (h, h1, h2)
        _, draft, _ = respond(base, nothing, grab, UInt32(3))
        next, grip, _ = respond(base, draft, hold, UInt32(4))
        loaded = parse_command(JSON.json((; type = "load", document = document(next))))
        respond(base, nothing, loaded, UInt32(5))
        respond(next, grip, relax, UInt32(6))
    end
end

end
