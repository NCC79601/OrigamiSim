# OrigamiSim

Fold a blank sheet by matching corners or edges, pressing part of the bend and
letting go. Julia solves for the shape under the hand, table and paper
contact forces. The Three.js viewport shows which parts spring back and
which retain a crease.

## Run

Use Julia 1.13, Node.js 26 with npm, Make and a browser with WebGL 2.

```sh
make setup
make demo
```

Open [the studio](http://127.0.0.1:8765). The server binds to loopback.
Stop it with Ctrl+C. For live frontend editing run `make serve` after a build
and run `make dev` in a second terminal.

## Fold a packet or turn up one flap

Choose **Fold** (`T`) on a new sheet. Click two points for the axis, click
the part to move and choose **Apply**. Use **Match** to bring two points
together. **Flap** follows the connected material up to the axis. **Stack**
folds every layer on that side. **Inside** tucks a doubled rim between its
neighbours. Try a smaller angle to leave a flap standing, then **Sheet** to
turn the model on the table.

This tool constructs a target and relaxes the resulting shell. It checks
each pose. The motion between poses is not simulated. You can continue
with the free tools. To resume guided folds, undo any intervening free edits.
In **Hold**, use Alt (Option) + scroll over a pocket to highlight another
layer, then click or drag to hold it. Use **M** to brush in more detail
without releasing the fingers. Press **M** again to return to **Hold**.

Open **History** and go back a step to **Preview next fold** in a recording.
See [Studio controls](docs/src/studio.md) for layer selection and editing.

## Try a partial fold

Start with the blank 200 × 200 mm square. A4 (210 × 297 mm) is also
available from the paper menu beside the logo. History and diagnostics
open on demand so the sheet can use the full workspace.

1. With **Grab**, drag the middle of the left edge towards the right edge.
   Release the mouse when the edges meet. The hand holds the sheet and
   the tool changes to **Press**.
2. Brush near the dashed line. Lift the mouse halfway through. The hand
   keeps the edges together. Solid green marks show the pressed segments.
3. Start again at either end or in the middle. The hand lets go when the
   last gap closes. Choose **Unfold** to spread the sheet.
4. For one continuous bend, **Press full bend** sweeps its entire length.
   After a partial stroke the same button reads **Finish crease**.
   **Keep holding** retains the grip even after a full pass.

Choose **Let go** at any time to see the unpressed part spring back.
**Continue pressing** restores the last grip and its pressure marks.

## Fold a square into a four-layer triangular base

1. Drag one corner onto the opposite corner. Sweep the long folded
   rim from end to end, release, then choose **Unfold**.
2. Repeat with the other pair of corners. Unfold and **Turn over**.
3. Drag the middle of the top edge down to the bottom edge. Press
   across the new bend, unfold and turn the white face up again.
4. Choose **Pin**, then **Clamp panel** and click inside the bottom triangle.
   With **Pull**, draw the left and right ends of the horizontal
   crease inwards and slightly down, one at a time. Keep the bottom
   triangle still. Draw each side well inside the base. Orbit if the
   lifted triangle appears edge-on.
5. Choose **Press → Flap** and click the upper triangle. Or choose **Layer**,
   select the flap and click **Press down**. Keep the base clamped for
   the next fold. Click **Layer** inside either half of the stack to
   inspect the four layers. Clear the selection with **Esc**. If a corner is still outside, undo the last
   pull and tuck it farther in before flattening.

The same tools work on other layouts. Drag a corner to a blue dot to
snap, or release it over another location on the sheet. **Pull** or
Alt-drag lifts a single point without matching. Scroll during a pull to
change depth. **U** spreads the sheet and **F** turns it over. Release
pins and clamps before using either action.

## Work with overlapping layers

- Choose **Pin** and click anywhere inside a face or on an edge. The
  mesh splits at the pick when safe. A lock near a thin triangle may snap
  to its edge or corner within 1.25 mm. The mesh budget still applies.
  Click a solid or hollow lock in **Grab**, **Pull** or **Pin** to remove it. The pin count opens a list, including hidden pins.
  **Release raised pins** frees supports above 5 mm while keeping the
  ones on the table. **Release all** clears the set in one undoable edit.
- **Pin → Clamp panel** holds a region bounded by scores or continuous
  pressed creases after unfolding. Amber shading shows the held area
  on visible layers. A half stroke alone leaves a single panel.
  Use point pins until a crease divides that panel.
- **Layer** selects the front hit at the clicked spot. **Next** cycles
  through the stack. Click a selected face again to deselect it. Use
  **Next** and **Add** or Shift-click for a hidden layer. **Merge** joins
  two to eight overlapping faces through adjacent surfaces, including
  surfaces in an existing stack. Select a tinted face for **Split face**
  or **Split stack**. Merges survive editing and save/load.
- Press **A** for **Angle**. Click a crease and scroll to turn it.
  Hold **Shift** for finer steps. **Reverse** changes the target sign.
  **Flat** opens the selected crease. The readout shows the measured angle.
  See [Stand and squash a pocket](docs/src/index.md#stand-and-squash-a-pocket)
  to continue folding the triangular base.
- Choose **Press → Point** (`B`) on a raised sheet. Click a high spot or
  brush a short path. You can keep pressing in separate strokes, then
  choose **Flatten** to compress and release the stack. **Relax paper**
  lets the paper spring back. Choose **Flap** to lower a whole face
  with one click or trace a ridge to crease it.
- For an optional straight score, **Guide → Through points** extends a line through two
  points on a material panel. **Align edges** constructs a crease from two
  edges of that panel. Blue denotes a valley and red denotes a mountain,
  relative to the original front face.

Drag the background to orbit. Scroll to zoom. Shift-drag, right-drag or
use **Pan** to move the view. Select a face of the cube for an axis view.
Press **R** to reset the camera. Camera changes leave history untouched.

**Save** downloads a `.origami.json` history. **Open** validates and
replays it, including any operations available for redo. Version 2 also
imports version 1 A4 free-fold histories. A manually adjusted view is saved
alongside the document. Press **R** to reset the view. Save before closing the tab.

## Continue folding the stack

Press **H** for **Hold**. Keep one rim still, pick the other and scroll
while dragging to open the pocket. To plan a move, turn on **Path** with
one finger or **Together** with two to eight fingers. Use **Add step** to
keep intermediate targets. For a curved move, choose **Arc**, drag to an
intermediate position and use the wheel to set depth. Click **Set waypoint**,
drag to the destination and press Enter. Escape discards the draft. After
a single-finger move, you can immediately drag the finger again or press down.

The curves show fingertip targets. Springs and contact determine how far
the paper moves. **Together → Pinch** squeezes pairs of fingers while the
remaining points support the paper. Use **Press** to push down a local patch
while maintaining the other grips. Choose **Press → Squeeze** and trace a
raised bend to pinch it from both sides. To press through several layers,
choose **Press stack**. Check **Keep holding** to keep the fingers in place. **Press down** compresses the whole stack.
To work on the other side, release the pins and choose **Turn over**.

For an assisted motion with **Grab**, drag an exposed folded tip up and inwards. Drag the
raised tip again to open the pocket. Choose **Press down** to set the
new bends or **Let go** to release it without pressing. The same grip
is available through **Layer → Lift → Spread**. See the
[studio controls](docs/src/studio.md) for selection and camera gestures.

## Model and limits

Pressure leaves memory on individual mesh hinges within the brush
footprint. Sweeps follow the local stroke direction at crossings.
The mesh refines at point registration, near a free pull and at sharp
bends during pressing or unfolding. During a press, the mesh prioritizes
edges across the bend and frees redundant new points after unloading.
Use **Show mesh → Refine** to add samples on selected faces or the whole
sheet. Press **M** to brush more detail onto one area. On folded paper
the brush reduces directional variation in a local bending test and adds
physical bending nodes without moving the original surface. The budget is
640 nodes. Most subdivisions need 1 mm of triangle altitude. Fine
elastic samples at folded rims can use down to 0.4 mm. Other parts of the sheet remain mechanically coupled, so their
recovery depends on nearby creases and restraints. The current model
uses soft, frictionless contact and quasi-static motion. It omits gravity,
inertia and material calibration.

The [manual](docs/src/index.md) includes a replayable example, a
comparison with an unpressed sheet and the mechanics behind the tools.
See the [WebSocket contract](protocol/spec.md) for document fields and
operation limits.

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
