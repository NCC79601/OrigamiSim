# Flexible paper and linked precreases

Run `make setup` once at the repository root, then `make demo` and open
[the local studio](http://127.0.0.1:8765). Draw a single straight crease,
choose **Free fold** for a blank flexible sheet, or open the **Guided demo**.

## Inspect overlapping panels

Drag the background to orbit and scroll to zoom. Each drag increment rotates
around axes in the view plane. The camera can roll and cross a top or bottom
view without a fixed world-up constraint. Press **R** to recover the original
view. Hold Shift and drag or use the right mouse button to pan. The Pan
button also supports primary-button drags. Select a face via the cube for
a known world direction. Parallel and perspective views match scale at the
orbit centre. A camera change leaves the material history untouched.

White and pale blue identify the front and back of the sheet. When the sheet
is nearly closed, both visible regions can show the same face colour.
A depth pass darkens edges of the more distant surface. Mesh lines are drawn
only at the visible triangle depth. Markers are hidden when a nearer layer
covers their centre. These visual cues do not enforce physical self-contact.

## Free folding with self-contact

Use [Free fold](http://127.0.0.1:8765/?free) to start with flat A4. Score
up to six edge-to-edge straight lines, choosing valley or mountain for
each stroke. The drawing tools snap to nearby corners, bisectors, edge
marks, axis alignments and existing intersections. The solver receives
only the final material endpoints and polarity.

For example, draw the two valley diagonals of the upper square, then a
horizontal mountain through their crossing. Clamp the lower panel. Pull
one end of the mountain inward and diagonally down, release it and pull
the other end. Drag the upper edge toward the lower panel. When the layers
are tucked, press them against the table. Try swapping the first two pulls,
or inspect the intermediate shape after one pull. The history contains
the grip samples and clamp locations. There is no progress parameter,
opposite-wing constraint, panel target pose or final triangle snap.

### Continue a folded layer

After making the waterbomb, keep the lower panel clamped. Press **L**
or select **Pick layer**, then click inside one wing. The stack contains
one entry per material panel intersected by this ray, nearest first.
**Next** cycles through this original stack. The solid tint shows the
visible selection and hatching marks its hidden parts. A lock follows the
material when the view changes or the sheet moves. Click × to clear it.
The button beside **Lift while pulling** releases the most recent restraint
even if its marker is underneath another layer.

Hold the bottom edge of the triangular top flap and scroll up slightly.
Release to pause. Select **Mountain** and **Align edges**, then click the
left and right sloping edges. The crease crosses that flap alone. Pull its
left tip toward the right tip. A sharp fold can spring back substantially
after **Relax**. Shared edges transmit force to the neighbouring panels.

The two construction tools work in the flat material coordinates of one
convex region. Use **Through points** to drag or click twice, snapping
nearby corners and edge midpoints. The line extends to the boundary of
that region. **Align edges** bisects the two inward signed distances, so
that reflection about the score maps one supporting line to the other.
Parallel sides give a midline. Reject pairs without positive reflected
overlap. This locates a score for an ideal flat fold. Actual movement is
still determined by grabs, contact and bending. Signs refer to the
original front face, including when the blue back is visible.

The preview follows the current triangle surfaces. The server recomputes
the construction from the selected panel's interior sample and two
material points or edge samples. Edits carry no transient picking order.
A split clears the layer lock. To try a different construction, undo to
the previous shape. A new mark can be made on either child panel.
If a cut would leave a sliver, move the line or snap to a vertex.

### Material and hand model

Whole-sheet chords on unmanipulated paper use a coarse layout of up to
128 triangles with a minimum material altitude of 3 mm. The three standard
scores yield 81 vertices and 128 triangles. Local marks on a held or
deformed surface refine only the crossed triangles and the opposite faces
of split edges. New vertices interpolate positions and velocities on the
old surface. A split hinge passes its sign and rest angle to both children.
New scores soften only along the finite chord. No unloaded solve runs
during insertion. Refinement preserves the current piecewise-linear
shape but can change discrete bending stiffness and contact pair counts.
Each numerical solve still operates on a fixed topology.

The local limit is 180 nodes, 16 total scores and a 1 mm minimum material
triangle altitude. Extremely close cuts can be geometrically valid and
still fail that numerical test. A panel clamp retains the original
region, including boundary nodes and newly interpolated points. A point
pin remains on its original material vertex.

The table solver uses the same constant-strain membrane and dihedral
energy and exact gradient as Bend [Grinspun2003](@cite). For tractability
on a coarse mesh the effective Young's modulus is 2 MPa and the effective
bending thickness is 2 mm. These numerical parameters are independent of
the contact gap. Scored hinges have one tenth of the original bending
stiffness and an initial signed rest bias of 0.32 rad. The work surface
holds the initial scoring diagram flat until manipulation starts. After
each pull increment and each platen increment, update a scored rest angle
only when its measured dihedral has advanced beyond its previous maximum
in the scored direction. This simple rate-independent crease memory is
uncalibrated. Ordinary panel hinges retain elastic bending.

A grip is a 6 N/m spring attached to one node. A green marker shows the
target and the blue marker follows the material. Optional automatic lift
slides the target up its viewing ray, keeping it under the cursor. The
clearance grows with pointer travel up to 40 mm where the ray has enough
vertical component. The wheel adds a depth offset. Only the resulting
3D target displacements enter replay. Motion is subdivided in nominal
8 mm increments, capped at 24 per sample. Each increment has up to six
damped Gauss–Newton iterations. Releasing the grip pauses at the last
iterate. The reported residual is measured without the hand force.

### Collision handling and pressing

The table at zero and the descending upper platen each penalize intrusion
with a unilateral quadratic potential of stiffness 16,000 N/m per vertex.
Press layers starts at the highest point and reaches 3 mm in 24 increments
with up to five iterations per increment. It removes the platen and runs
up to 40 relaxation iterations. Relax alone runs up to 20. With local
marks, both operations allow up to 128 unloaded iterations to accommodate
large rotations. A press updates existing scores only. Pressing before a flap is tucked can flatten
it on the wrong side.

For every vertex and nonincident triangle, and every two edges without a
common endpoint, let d be their closest distance. The potential per pair
is 0.5 k max(0, g − d)² with k = 12,000 N/m and g = 1 mm. Barycentric
weights distribute the normal force. A swept bounding-box test and
conservative advancement along separating planes limit the step before
energy backtracking. Each plane is checked over the whole proposed linear
motion using all endpoint pairs. A separate dihedral check rejects foldovers
at shared edges. The positive semidefinite contact metric uses the current
distance gradient. A damped dense Cholesky solve computes the search direction
on the free coordinates. Contact changes and plastic updates are discrete.

The displayed count measures active primitive pairs. Several pairs can
describe one contact patch. The gap is a soft tolerance, especially near
a common apex. This model omits friction, gravity, a solid thickness
volume and continuous time dynamics. Near-parallel contacts may have
multiple closest points. Short iteration budgets, the damping term and
line search can leave a residual. A low residual alone does not prove
that a fold has the intended layer order. The tests cast rays into each
wing, check the material labels of the four hits and compare mirrored
pulls. Tests also cover contact gradients, swept crossings, fixed anchors,
a different pattern and exact replay of saved browser gestures.

## Pull on the paper with Bend

In **Bend** mode, drag a point on either panel. Press **M** to show
the simulation mesh. The ray hit becomes a material point, and a spring pulls
the nearest vertex towards the requested position. The target moves in the
view plane. Use the wheel during a grip to change depth along the viewing ray.
The green marker is the target and the blue one is the responding vertex.

Use **Pin** to choose up to eight fixed spots. Each constrains the vertex
closest in material coordinates at its unloaded position. Click the marker
or **Unpin all** to remove supports. They persist through release and are
cleared by edits to the folds. With no explicit pins, vertices within 75 mm
of the most distant material corner are temporarily fixed to suppress drift.
The other vertices respond through constant-strain triangles and bending
hinges [Grinspun2003](@cite). The current interactive preset uses a 0.20 mm
mechanical thickness, an 8 N/m grab spring and 10 s⁻¹ damping. These are
provisional settings without a physical paper calibration.

Each grab sample advances XPBD [Macklin2016](@cite) by 1/60 s. Blank A4 and
the example use 24 substeps. The coarse panels are split into 5 to 12
segments per edge, sharing the hinge chain. For smaller triangle counts
the preset spends up to 96 substeps on strain resolution. Meshes with
altitudes under 5 mm are excluded from dynamic interaction. The guard
against severe edge distortion cannot enforce exact inextensibility.

Let go to remove the grip. The studio runs 60 unloaded steps, two per
display update, then restores the known zero-load solution. This temporary
experiment leaves history unchanged. For a replayable grip, select **Hold**
before dragging. The history stores the picked UV and ordered displacement
targets in meters, one per solver frame. Undo or open the saved file to
reconstruct the frozen motion state, including velocities. **Release** adds
a history step after unloading. Holding does not create plastic curvature.

## Guided geometric demo

**Guided demo** starts with blank A4. Join the six marked endpoints in
three pairs. Trace A, B and C in any order and either direction. The server
checks each segment, adds only its edges and stores the two UV positions.
After the last stroke, slide either wing inward, then bring down the upper
edge. The **Press flat** and **Reopen** actions animate a scalar parameter.
Each resulting pose is calculated in Julia. A gesture records one edit on
release. Press Escape to cancel a preview.

### Geometry of the symmetric branch

The following construction applies to the standard concurrent pattern.
Put the origin at the shared material point (105,192) mm and use 105 mm as
the unit of length. The lower panel remains at rest. At a fraction p of the
travel, let θ = 179° p, t = tan(θ / 2). The lower corners of the top square
are R = (±1, −1, 0) and the corresponding top corners move to
T = (±1, cos θ, sin θ). Each wing tip M must satisfy M⋅R = M⋅T = 1 and
M⋅M = 1. Solving for the inward branch gives

```math
M = (\pm 1, -2t^2, 2t)/(1+2t^2).
```

Each of the six sectors is subdivided without stretching. The two diagonals
are valleys with angle 2 atan(√2 t), and both horizontal rays have mountain
angle −θ. These prescribed rest angles can be checked independently against
the signed dihedrals and the elastic residual on the actual shared mesh.

For 0 < θ ≤ 179°, each M is above the fixed lower panel. Its horizontal
coordinate keeps the left and right halves separate. The top plane has normal
(0, −sin θ, cos θ). Both R and M lie on the positive side. Within each half
the plane through the horizontal fold with normal (0, −M_z, M_y) separates
R and T. These tests apply to the full triangular panels by affinity.
With the base nearly closed, vertical rays through the overlapping area
cross the tail, lower wing, upper wing and top panel in order.

The default stop keeps the upper edge about 1.83 mm off the lower panel.
The tips are only about 8 μm apart. This branch treats the sheet as
geometrically thin. It does not resolve thickness, arbitrary multi-crease
motions or contact forces. Reopen the base for free bending or for
editing individual lines.

## Compare linked and fixed precreases

Choose **Waterbomb** and move the square endpoint along the right edge.
The round handle changes the angle of the selected line. Selecting a
different line first unfolds the previous one. The three precreases are
edges in one continuous mesh. Pre-folding changes only the selected rest
angle. To bring all the lines together, return to the standard 87 mm
endpoint with C at 192 mm, unfold the selected line, then choose
**Close waterbomb**.

Heights are measured from the bottom of the sheet. The intersection of A
and B has coordinates (x, 87 + x) in millimetres, where x = 210² / (507 − h)
and h is the height of the right endpoint of A.

| A end (mm) | C setting | C height (mm) | Crossings |
| --- | --- | --- | --- |
| 87 | Linked | 192 | One shared point |
| 108 | Linked | 197.526 | One shared point |
| 108 | Fixed at the original height | 192 | Three distinct points |

Click **Linked** to store the current height of C. Click **Fixed** to
restore the link. Each action has its own history entry. A linked document
stores a null horizontal height and computes the crossing again on replay.
Julia cuts the material polygons in a fixed order, sharing each new vertex
between incident panels. Mesh cuts below 0.1 mm in triangle altitude are
rejected before refinement. A refined altitude below 5 mm prevents dynamic
grabs. Relink C to try Bend on the shared crossing.

## Try a diagonal fold

Measure from the bottom-left corner with the front face toward you.
Start at the top-left corner and end on the right edge 87 mm above the
bottom. This divides the upper 210 mm square along its diagonal.
The smaller panel moves. For two equal panels, the panel on the left
as you follow the line from start to end moves.

| Setting | Result |
| --- | --- |
| +90° | The moving panel rises toward the front face in a valley fold. |
| 0° | The paper unfolds and the crease stays editable. |
| −90° | The panel turns toward the back in a mountain fold. |

The browser shows degrees. Julia and the saved document use radians.
For example, the following document stores the line in meters and a
90° valley fold as two operations.

```json
{
  "version": 1,
  "paper": "a4",
  "ops": [
    {"op": "crease", "a": [0, 0.297], "b": [0.21, 0.087], "angle": 0},
    {"op": "fold", "angle": 1.5707963267948966}
  ],
  "cursor": 2
}
```

Changing the cursor to 1 restores the unfolded crease and leaves the second
operation available for redo. A preview leaves the cursor unchanged. Each
completed angle edit records the final angle, so replay is independent of the
number of pointer events. The mesh sent to the browser is display data.
Keep the operation document to reproduce a fold.

## Unloaded equilibrium

A straight crease splits the sheet into two planar panels. A rigid rotation
around the crease preserves the metric of every triangle and changes
only the dihedral angle along the crease. With no external forces or
contact, rotating by the signed rest angle satisfies both the membrane
and bending terms. The studio evaluates the discrete shell residual in
newtons to check this equilibrium [Grinspun2003](@cite).

The [Julia API](api.md) exposes the energy, residual and XPBD step.
In the separate single-fold tool, the studio uses the direct rotation and
limits a pre-fold to ±175°. This tool omits self-contact.

The following example checks the area of the initial sheet and evaluates
its unloaded elastic energy in joules.

```@example
using OrigamiSim
sheet = create_rect_mesh(paper_spec(:a4); nx = 2, ny = 2)
@assert sheet_area(sheet) ≈ 0.210 * 0.297
energy(sheet.positions, build_physics_data(sheet))
```

## References

```@bibliography
```
