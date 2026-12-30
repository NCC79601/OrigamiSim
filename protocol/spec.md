# OrigamiSim protocol 1.0.0

A localhost WebSocket at `/ws` carries UTF-8 JSON and little-endian binary mesh snapshots. Each connection owns a separate history. Reconnect by loading the last acknowledged document. A flat A4 sheet occupies [0, 0.210] × [0, 0.297] m with its origin at lower left, front normal +Z. Geometry uses SI units. A positive angle in radians is a valley, a negative angle a mountain. No self-contact in v1. The interactive range is ±175 degrees.

## Document and commands

A document is `{"version":1,"paper":"a4","ops":[],"cursor":0}`. The cursor counts applied operations. The remaining suffix supports redo. Persistent operations refer only to material coordinates. Each state-changing gesture produces one operation. An unchanged commit leaves the cursor and redo suffix intact. The limit is 10,000 operations including the redo suffix. The client accepts input files up to 2,000,000 bytes. Commands may contain up to 2 MiB of UTF-8 JSON. Larger WebSocket frames can cause a transport disconnect before JSON handling.

- `{"op":"crease","a":[0,0.297],"b":[0.210,0.087],"angle":0}` replaces the active line by a boundary-to-boundary segment. Both endpoints must lie exactly on the boundary, on no common edge. Snap points within 0.1 mm of a corner to that corner. The smaller panel moves. In a tie the left side of the directed line moves.
- `{"op":"fold","angle":1.2}` changes the absolute rest angle of the existing crease. Zero unfolds without erasing. Both operations require an explicit finite angle.
- `{"op":"clear"}` returns to an uncreased sheet.

The server sends `{"type":"hello","version":"1.0.0"}` and an initial snapshot with request id 0. Every client command has a positive integer `id` in the uint32 range, increasing within a connection, and a `type`. Commands are applied in order.

| type | additional fields | result |
| --- | --- | --- |
| commit | op, one complete operation object | Apply to the committed state and truncate redo on a change |
| preview | angle, in radians | Evaluate a temporary fold without touching history |
| cancel | none | Restore the committed state |
| undo, redo | none | Move one operation if available |
| load | document | Validate all operations and replay to the cursor atomically |

A successful command produces one JSON `state` followed by one binary mesh. State has `id`, `preview` (boolean), `crease` (null or {a,b,angle,side} with side 1 for left or -1 for right), `residual` (N), `solveMs`, and on non-preview frames `document`. A rejected command yields only `{"type":"error","id":1,"message":"..."}` (0 if the id cannot be read). It never changes committed state. Clients must pair a frame with its state and discard outdated previews. Disconnecting drops temporary state.

## Mesh snapshot

A 16-byte header of four UInt32 values contains magic 0x314d534f, request id, vertex count V and triangle count T. Then come 3V Float32 positions, 2V Float32 material UVs and 3T zero-based UInt32 indices, CCW in UV. Exact length is 16 + 20V + 12T bytes. Every snapshot is self-contained. Reject truncated, oversized, nonfinite or out-of-range data. Normals are computed on the client with a sharp discontinuity at the crease. Wire geometry is display-only. Replay uses the Float64 document parameters.
