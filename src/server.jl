const WEB_ROOT = joinpath(@__DIR__, "..", "web", "dist")
const WS = HTTP.WebSockets

function send_pair(ws, event, frame)
    WS.send(ws, event)
    WS.send(ws, frame)
    return nothing
end

function connection(ws)
    history = History()
    draft = nothing
    last_id = UInt32(0)
    WS.send(ws, JSON.json((; type = "hello", version = PROTOCOL_VERSION)))
    send_pair(ws, snapshot(history, active(history), false, last_id)...)
    for raw in ws
        id = UInt32(0)
        try
            raw isa AbstractString || throw(ArgumentError("Expected a text command"))
            cmd = parse_command(raw)
            id = UInt32(integer(field(cmd, "id"), 1, typemax(UInt32)))
            id > last_id || throw(ArgumentError("Stale id"))
            last_id = id
            next, temporary, pair = respond(history, draft, cmd, id)
            send_pair(ws, pair...)
            history, draft = next, temporary
        catch err
            err isa ArgumentError || rethrow()
            draft = nothing
            WS.send(ws, JSON.json((; type = "error", id, message = err.msg)))
        end
    end
    return nothing
end

function reply(stream, code, body, mime = "text/plain")
    HTTP.setstatus(stream, code)
    HTTP.setheader(stream, "Content-Type"=>mime)
    HTTP.setheader(stream, "Content-Length"=>string(sizeof(body)))
    HTTP.setheader(stream, "Cache-Control"=>"no-cache")
    HTTP.startwrite(stream)
    stream.message.method == "HEAD" || write(stream, body)
    return nothing
end

function handle_request(stream::HTTP.Stream, root::String)
    request = stream.message
    path = first(split(request.target, '?'; limit = 2))
    if path=="/ws"
        WS.isupgrade(request) || return reply(stream, 426, "Expected a WebSocket")
        WS.upgrade(connection, stream; maxframesize = MAX_MESSAGE_BYTES)
        return nothing
    end
    request.method in ("GET", "HEAD") || return reply(stream, 405, "Method not allowed")
    if path=="/"
        file = joinpath(root, "index.html")
        mime = "text/html; charset=utf-8"
    elseif occursin(r"^/assets/[A-Za-z0-9_-]+\.(js|css|svg|woff2)$", path)
        file = joinpath(root, path[2:end])
        mime = endswith(path, ".js") ? "text/javascript" :
               endswith(path, ".css") ? "text/css" :
               endswith(path, ".svg") ? "image/svg+xml" : "font/woff2"
    else
        return reply(stream, 404, "Not found")
    end
    if !isfile(file) ||
       !startswith(realpath(file), realpath(root)*Base.Filesystem.path_separator)
        return reply(stream, 404, "Not found")
    end
    return reply(stream, 200, read(file), mime)
end

"""
    start_server(; port = 8765, static_dir = WEB_ROOT) -> HTTP.Server

Start a loopback-only studio serving the Vite build from `static_dir` and one
independent history per WebSocket. Use port zero for an OS-selected port.
Returns a running server with a `bound_port` field. Call `close(server)` to stop it.
Throws `ArgumentError` for out-of-range ports or an IO error if binding fails.
"""
function start_server(; port::Int = 8765, static_dir::AbstractString = WEB_ROOT)
    0<=port<=65535 || throw(ArgumentError("Invalid port"))
    root = abspath(static_dir)
    return HTTP.listen!("127.0.0.1", port; verbose = false) do stream::HTTP.Stream
        handle_request(stream, root)
    end
end

"""
    serve(; port = 8765, static_dir = WEB_ROOT) -> Nothing

Serve the studio on loopback until interrupted. Pass the directory containing
the built web assets and the desired TCP port. Propagates startup errors from
[`start_server`](@ref) and throws `ArgumentError` if the build is missing.
"""
function serve(; port::Int = 8765, static_dir::AbstractString = WEB_ROOT)
    isfile(joinpath(static_dir, "index.html")) ||
        throw(ArgumentError("Run make build-web first"))
    server = start_server(; port, static_dir)
    println("OrigamiSim listening at http://127.0.0.1:$(server.bound_port)")
    try
        wait(server)
    catch err
        err isa InterruptException || rethrow()
    finally
        close(server)
    end
    return nothing
end
