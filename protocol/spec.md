# OrigamiSim protocol 1.4.0

A localhost WebSocket at `/ws` carries UTF-8 JSON and little-endian binary mesh snapshots. Each connection owns a separate history. Reconnect by loading the last acknowledged document. A flat A4 sheet occupies [0, 0.210] × [0, 0.297] m with its origin at lower left, front normal +Z. Geometry uses SI units. A positive angle in radians is a valley, a negative angle a mountain. Self-contact is active on the free folding bench. The single-crease range is ±175 degrees.

## Document and commands

A document is `{"version":1,"paper":"a4","ops":[],"cursor":0}`. The cursor counts applied operations. The remaining suffix supports redo. Persistent operations refer only to material coordinates. Each state-changing gesture produces one operation. An unchanged commit leaves the cursor and redo suffix intact. The limit is 10,000 operations including the redo suffix. The client accepts input files up to 2,000,000 bytes. Commands may contain up to 2 MiB of UTF-8 JSON. Larger WebSocket frames can cause a transport disconnect before JSON handling.

- `{"op":"crease","a":[0,0.297],"b":[0.210,0.087],"angle":0}` replaces the active line by a boundary-to-boundary segment. Both endpoints must lie exactly on the boundary, on no common edge. Snap points within 0.1 mm of a corner to that corner. The smaller panel moves. In a tie the left side of the directed line moves.
- `{"op":"fold","angle":1.2}` changes the absolute rest angle of the existing crease. Zero unfolds without erasing. Both operations require an explicit finite angle.
- `{"op":"clear"}` returns to an uncreased sheet.

- `{"op":"bend","at":[0.16,0.23],"path":[[0,0,0.04]]}` holds a transient grab at its last simulated frame. `at` is on the A4 sheet. Each world-space displacement triple (m) has length at most 0.060 m and advances the solver by one fixed frame from the preceding state. Paths contain 1 to 600 samples. A held state freezes the trajectory for inspection. It is not a new plastic rest shape. Release before starting another bend.
- `{"op":"release"}` ends a held bend and returns to the unloaded state. A crease, fold or clear also removes the hold. Release requires a preceding hold. Saved documents must fit the 2 MB file limit including their redo suffix.

- `{"op":"waterbomb","right":0.087,"horizontal":null,"line":"A","angle":0}` sets an A4 waterbomb precrease layout in metres. A runs from (0, 0.297) to (0.210, right), B from (0.210, 0.297) to (0, 0.087) and C from (0, height) to (0.210, height). The right endpoint can move between 0.045 and 0.145. A null horizontal coordinate links C to the intersection of A and B. A number in [0.150, 0.230] holds C at that material height, even if it coincides with the intersection. Unlink by recording the current height. Relink by recording null. The selected line is A, B or C. Only that line has the specified rest angle. Others remain unfolded. A fold retains the layout. A single crease or clear replaces the layout. Degenerate cuts reject the command without changing history.

- `{"op":"trace","a":[0,0.297],"b":[0.210,0.087]}` adds one standard A4 precrease to a blank sheet, a matching single crease or a partially traced sheet. Either direction and any order are valid. Snap to the exact A, B or C endpoints of the default pattern in the client. Repeat traces and nonstandard segments are rejected. The recorded pair determines the line. Drawing another line unfolds the preceding pre-fold.
- `{"op":"select","line":"B"}` selects an existing precrease for single-line folding. Switching lines unfolds the previous one. A partial layout cannot be detached or moved.
- `{"op":"collapse","progress":0.65}` sets the absolute symmetric closure fraction in [0,1] of the standard three-line pattern (right = 0.087 and C through the intersection). Unfold any single pre-fold before closing. At zero the pattern is flat. At one the upper panel has turned 179° to leave a small visible layer gap. A and B form valleys and C forms a mountain. This constrained branch keeps the lower panel stationary. Single folds, changes of layout and dynamic grabs require reopening first.
- `{"op":"pins","points":[[0.02,0.10]]}` replaces the fixed material points for Bend (0 to 8 distinct positions on the sheet). An empty list restores automatic support. At grab time each point constrains the closest vertex in the material mesh at its unloaded position. The grabbed vertex must be free. Pins survive Hold and Release and clear on edits to the underlying pattern or fold. Release any held grab before editing pins.

The `waterbomb` field of the state contains the operation fields plus the resolved `height` of C and the UV `intersection` of A and B. The usual `crease` describes the selected line. Other patterns have `waterbomb` set to null. Its derived `mask` marks the present precreases (A=1, B=2, C=4), and `closure` gives the simultaneous closure fraction. During closure the single-line angle is zero. State field `pins` contains the current list of material coordinates.

For the precrease layout, the crossing is at (x, 0.087 + x) with x = 0.210² / (0.507 − right). Insert cuts in descending order of the first endpoint's height, breaking ties by increasing horizontal coordinate. Vertices within 10⁻¹² m of a cut belong to it. A coarse triangle altitude below 0.1 mm rejects the edit, including during validation of the redo suffix. A rejected draft may be skipped as the pointer crosses this range. A rejected commit restores the previous state.

The server sends `{"type":"hello","version":"1.4.0"}` and an initial snapshot with request id 0. Every client command has a positive integer `id` in the uint32 range, increasing within a connection, and a `type`. Commands are applied in order.

| type | additional fields | result |
| --- | --- | --- |
| commit | op, one complete operation object | Apply to the committed state and truncate redo on a change |
| preview | angle, in radians | Evaluate a temporary fold without touching history |
| bend | delta, optional at, optional hold | Start a grab when at is present, otherwise continue it. A true hold commits the sampled path in one step. |
| relax | none | Remove the grab and advance two unloaded frames. After 30 requests restore the unloaded solution, committing release only for a held bend. |
| layout | op, a waterbomb operation | Preview the new layout without changing the cursor or redo suffix |
| collapse | progress | Preview the symmetric collapse without committing or truncating redo |
| cancel | none | Restore the committed state |
| undo, redo | none | Move one operation if available |
| load | document | Validate all operations and replay to the cursor atomically |

A successful command produces one JSON `state` followed by one binary mesh. State has `id`, `preview` (boolean), `crease` (null or {a,b,angle,side} with side 1 for left or -1 for right), `residual` (N), `solveMs`, `bendIssue` (null for a mesh that permits bending, otherwise a short explanation to show before a drag), and on non-preview frames `document`. A rejected command yields only `{"type":"error","id":1,"message":"..."}` (0 if the id cannot be read). It never changes committed state. Clients must pair a frame with its state and discard outdated previews. Disconnecting drops temporary state.

## Flexible preview

Each connection owns one temporary grab. Each accepted bend sample advances the same refined discrete shell (explicit pins or a default support near the farthest corner, soft grab at the closest material vertex). No time values or mesh indices enter the document. Supplying a new starting point replaces any uncommitted gesture. Once relaxation starts the grab cannot resume. Other commands discard temporary motion. An ordinary drag followed by relaxation leaves history and redo intact. Cancelling restores the committed state, including a previous hold. Failed requests discard transient state. Loading or stepping back to a held bend replays the recorded displacements on the same unloaded material pattern. The final unloaded solution uses the exact single-fold geometry. Residuals on free vertices include the grab spring while active. Reactions at pinned nodes are excluded. Intermediate values do not imply convergence. A refined triangle altitude below 5 mm precludes bending. Unstable steps with nonfinite values or edge length ratios outside [0.5, 1.5] are rejected.

## Free folding on a table

The following operations use a separate general shell state. The old template commands remain available for replay. A bench never calls the template or a prescribed folding trajectory.

- `{"op":"bench"}` starts a new flat A4 workspace with a table at z = 0. A new bench resets its scores, restraints and deformation. A clear exits to the ordinary blank sheet.
- `{"op":"score","a":[0,0.25],"b":[0.21,0.04],"kind":"valley"}` adds a boundary-to-boundary chord. Kind is valley or mountain. Up to six distinct scores are allowed before manipulation. Reject cuts that leave sliver elements. Scores split triangles, soften hinges and give a signed initial rest bias. They do not prescribe the motion.
- `{"op":"anchor","at":[0.1,0.04],"panel":true}` toggles a clamp at a material point. A panel clamp fixes all mesh nodes of the cell bounded by scores around that point. A point pin fixes just the closest node. Restraints fix the current 3D position and remain in subsequent solves.
- `{"op":"pull","at":[0.001,0.19],"path":[[0.04,0,0.025]]}` applies a spring at the nearest material node selected by the hit. Reject the pull if that node is fixed. Each world displacement in metres is relative to its initial position, at most 0.4 m. Up to 600 samples. Ending a pull pauses the current shape and allows another grab. Plastic rest angles on scores derive from the measured dihedrals.
- `{"op":"press"}` lowers a horizontal platen onto the current shape. `{"op":"settle"}` removes hand and platen forces and performs a fixed number of relaxation iterations. These operations have no pattern parameters.
- The streaming command `{"type":"pull","id":5,"at":[0.07,0.1],"delta":[0.001,0,0.01],"finish":false}` starts on at, then continues without at. Finish commits all samples as one operation. Other commands discard the draft. Preview and replay use the same solver.
- State field `bench` is null outside this workspace. Otherwise it reports scores, anchors, whether the mesh has moved, and the active self-contact count. Every binary snapshot uses the usual mesh format. See the manual for the contact tolerance, discretization and quantitative limits.

## Mesh snapshot

A 16-byte header of four UInt32 values contains magic 0x314d534f, request id, vertex count V and triangle count T. Then come 3V Float32 positions, 2V Float32 material UVs and 3T zero-based UInt32 indices, CCW in UV. Exact length is 16 + 20V + 12T bytes. Every snapshot is self-contained. Reject truncated, oversized, nonfinite or out-of-range data. Normals are computed on the client with a sharp discontinuity at the crease. Wire geometry is display-only. Replay uses the Float64 document parameters.
