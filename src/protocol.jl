const PROTOCOL_VERSION = "1.4.0"
const MAGIC = UInt32(0x314d534f)
const MAX_MESSAGE_BYTES = 2^21

function mesh_bytes(mesh::SheetMesh, id::UInt32)
    buf = IOBuffer()
    for n in (MAGIC, id, length(mesh.positions), length(mesh.triangles))
        write(buf, htol(UInt32(n)))
    end
    for points in (mesh.positions, mesh.rest_uv), p in points, v in p
        write(buf, htol(reinterpret(UInt32, Float32(v))))
    end
    for tri in mesh.triangles, i in tri

        write(buf, htol(UInt32(i-1)))
    end
    return take!(buf)
end

function decode_mesh(bytes::Vector{UInt8})
    length(bytes) >= 16 || throw(ArgumentError("Truncated mesh header"))
    io = IOBuffer(bytes)
    word() = ltoh(read(io, UInt32))
    word() == MAGIC || throw(ArgumentError("Bad mesh magic"))
    id = word()
    v, t = Int(word()), Int(word())
    v >= 3 && t > 0 && length(bytes)==16+20v+12t ||
        throw(ArgumentError("Invalid mesh size"))
    positions = [reinterpret(Float32, word()) for _ in 1:(3v)]
    uvs = [reinterpret(Float32, word()) for _ in 1:(2v)]
    indices = [word() for _ in 1:(3t)]
    all(isfinite, positions) && all(isfinite, uvs) && all(i->i<v, indices) ||
        throw(ArgumentError("Invalid mesh payload"))
    return (; id, positions, uvs, indices)
end

function render_pair(
        h::History, c::Pattern, preview::Bool, id::UInt32, mesh, residual, start)
    solveMs = (time_ns()-start)/1e6
    line = active_crease(c)
    crease = line === nothing ? nothing :
             (; a = Tuple(line.a), b = Tuple(line.b),
        angle = line.angle, side = moving_side(line.a, line.b))
    state = (; type = "state", id, preview, crease, pins = map(Tuple, pinned_points(h)),
        bench = bench_info(c), waterbomb = layout_state(c), bendIssue = bend_issue(c, mesh), residual, solveMs)
    event = preview ? state : merge(state, (; document = document(h)))
    text = JSON.json(event)
    ncodeunits(text) <= 2_000_000 || throw(ArgumentError("Document too large"))
    return text, mesh_bytes(mesh, id)
end

function snapshot(h::History, c::Pattern, preview::Bool, id::UInt32)
    start = time_ns()
    if !preview && held(h)
        draft = replay_bend(c, h.ops[h.cursor]::Bend, pinned_points(h))
        return render_pair(h, c, false, id, draft.state.mesh, draft.residual, start)
    end
    if c isa BenchState
        return render_pair(h, c, preview, id, c.mesh, c.residual, start)
    end
    mesh = flex_sheet(c)
    residual = max_residual_norm(mesh.positions, build_physics_data(mesh, BEND_MATERIAL))
    isfinite(residual) || throw(ArgumentError("Invalid shell residual"))
    return render_pair(h, c, preview, id, mesh, residual, start)
end

function parse_command(raw::AbstractString)
    ncodeunits(raw)<=MAX_MESSAGE_BYTES || throw(ArgumentError("Command exceeds 2 MiB"))
    try
        return JSON.parse(raw; dicttype = Dict{String, Any})
    catch err
        err isa InterruptException && rethrow()
        throw(ArgumentError("Invalid JSON"))
    end
end
