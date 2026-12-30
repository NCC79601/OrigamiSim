# OrigamiSim

A local paper-folding studio with a Julia mechanics kernel and a Three.js viewport.
Try a straight fold across an A4 sheet, adjust it directly in 3D and replay the
material-space edits from a JSON document.

## Run

Use Julia 1.13, Node.js 26 with npm, Make and a browser with WebGL 2.

```sh
make setup
make demo
```

Open [the studio](http://127.0.0.1:8765). The server binds to loopback.
Stop it with Ctrl+C. For live frontend editing run `make serve` after a build
and run `make dev` in a second terminal.

## Try the first fold

1. Drag the blue handle up and down. Drag the background to orbit and scroll
   to zoom. Press **R** to restore the camera.
2. Press **Esc** while dragging to cancel. Release to record one edit.
   Click the angle to type a signed value in degrees. **Unfold** keeps the line.
3. Choose **Crease** or press **C**. Drag from the top-left corner to the
   marked point on the right edge 87 mm above the bottom. The new crease
   replaces the previous one. Press **F** to leave drawing mode.
4. Click a history entry to move the cursor. Undo and redo also work with
   Ctrl/Command+Z and Ctrl/Command+Shift+Z. A new edit replaces the redo tail.
5. **Save** downloads a `.origami.json` document with the complete history.
   **Open** validates and replays it. Save before refreshing or closing the
   page. Each tab owns its own session.

The smaller of the two panels moves. For equal areas the panel to the left
of the directed crease moves. A positive angle is a valley fold. The allowed
range is −175° to +175°.

## Model and limits

The studio supports **one active straight crease**. In the absence of loads
and self-contact, the single-fold equilibrium has a direct solution. Rotating
one panel through its rest angle preserves every triangle's metric and all
other hinge angles. Julia checks the solution with a discrete shell residual.
The package also includes a substepped XPBD integrator for dynamic experiments.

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
