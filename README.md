# OrigamiSim

A local paper-folding studio with a Julia mechanics kernel and a Three.js viewport.
Bend a flexible A4 sheet, watch it spring back, or hold a deformation and
replay the material-space inputs from a JSON document.

## Run

Use Julia 1.13, Node.js 26 with npm, Make and a browser with WebGL 2.

```sh
make setup
make demo
```

Open [the studio](http://127.0.0.1:8765). The server binds to loopback.
Stop it with Ctrl+C. For live frontend editing run `make serve` after a build
and run `make dev` in a second terminal.

## Fold a waterbomb by hand

1. Choose **Fold by hand** to start on blank A4. Trace the two diagonals
   and the horizontal through their intersection. Either direction and any
   order work. The dashed line suggests one of the remaining strokes.
2. To try a single line, choose **Pre-fold this line**, pull the flap and
   choose **Draw next crease** to return to the flat material diagram.
3. When all three lines are present, push either side handle inward.
   Bring the top edge down with the upper handle to form the triangle.
   The slider, **Press flat** and **Reopen** give alternative controls.
   Undo, redo and Save work at each stage. **Edit precreases** unfolds
   the base and returns to the line controls.
4. Drag the background to inspect the layers. **Shift** + drag, right-drag
   or choose **Pan** to move the view. Use the cube to align with a world
   axis, toggle **Parallel** / **Perspective** to change lenses, and press
   **R** to reset the view. Camera gestures never change the document.

## Try the first fold

1. **Bend** (B) is active at startup. Drag on the paper, then let go.
   Select **Pin** (P) and click a point to fix it in space. Drag elsewhere
   and scroll while holding to lift the grip toward you or push it away.
   Click a gold marker to remove it. Without pins the far corner stays
   supported automatically. Press **M** to see the triangles.
   Try the same gesture on a blank sheet by selecting **A4 sheet** in History.
2. Turn on **Hold** before dragging to save the deformed state as a single edit.
   Drag the background to orbit freely through either pole, and scroll to
   zoom. The rotation axes follow the screen. Press **R** to reset the
   orientation and zoom without changing history.
   **Release** removes the grip and restores the unloaded shape.
3. Switch to **Fold** (F) and drag the blue handle up or down to change the
   crease rest angle. Press **Esc** while dragging to cancel.
   Click the angle to type a signed value in degrees. **Unfold** keeps the line.
4. Choose **Crease** or press **C**. Drag from the top-left corner to the
   marked point on the right edge 87 mm above the bottom. Drawing a second
   standard waterbomb crease retains the first. Other single lines replace
   the previous pattern. Press **F** to leave drawing mode.
5. Click a history entry to move the cursor. Undo and redo also work with
   Ctrl/Command+Z and Ctrl/Command+Shift+Z. A new edit replaces the redo tail.
6. **Save** downloads a `.origami.json` document with the complete history.
   **Open** validates and replays it. Save before refreshing or closing the
   page. Each tab owns its own session.

The smaller of the two panels moves. For equal areas the panel to the left
of the directed crease moves. A positive angle is a valley fold. The allowed
range is −175° to +175°.

## Try linked A4 precreases

1. Choose **Waterbomb**. Drag the square on the right edge up from 87 to
   108 mm, or type 108 in **A end**. The red horizontal crease C moves from
   192 to 197.526 mm as the blue diagonals cross higher on the page.
2. Undo the move. Click **Linked** to fix C at 192 mm. Move A again and
   compare the three distinct crossings. Click **Fixed** to relink.
3. Choose **A**, **B** or **C** and drag the round handle to pre-fold it.
   Switching lines unfolds the previous one. Unfold before dragging the
   square again. Press M to inspect the shared mesh.

## Model and limits

The studio supports one free straight crease, a linked A4 precrease
pattern and a simultaneous closure of the standard waterbomb geometry.
The closure follows a symmetric zero-thickness folding path with 179°
upper-panel rotation at full travel. Dynamic grabs are available before
closure and after reopening. In the absence of loads
and self-contact, the single-fold equilibrium has a direct solution. Rotating
one panel through its rest angle preserves every triangle's metric and all
other hinge angles. Julia checks the solution with a discrete shell residual.
During a grab, a substepped XPBD integrator updates all free vertices of
the refined mesh, including hinges away from the crease. The default diagonal
has 247 vertices and 432 triangles, the blank sheet has 315 and 560.
Hold freezes an intermediate state under a temporary load. A saved grip
replays its sampled trajectory. The studio limits each grip to 60 mm and 600
solver frames. Very narrow panels still support Fold but can be too thin for
the current dynamic mesh. This can happen when fixing C separates nearby
crossings. Relink C to restore a shared crossing and resume bending.

There is no self-contact, stacked-layer editing, plastic pressing or inverse
design yet. The residual checks elastic balance only. See the
[mechanics notes](docs/src/index.md) and [WebSocket contract](protocol/spec.md).

## Development

| Command | Purpose |
| --- | --- |
| `make fmt` | Apply JuliaFormatter and Biome |
| `make check` | Verify style, strict TypeScript, Julia tests, Aqua, JET and Vitest |
| `make check COVERAGE=true` | Instrument Julia source and produce web LCOV coverage |
| `make docs` | Build the Julia manual and TypeDoc reference |
| `make test-e2e` | Build the client, start a separate Julia server on port 18765 and run Playwright |

For the browser tests install Chromium once with
`cd web && npx playwright install chromium`. On macOS, the tests use the
standard Google Chrome installation when present.

The Julia package lives at the repository root. Its `test/` and `docs/`
environments share the workspace. The browser sources and tests are under
`web/`. Changes to the wire format start in `protocol/spec.md` and travel with
both implementations and their tests.
