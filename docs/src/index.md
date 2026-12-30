# Flexible paper and linked precreases

Run `make setup` once at the repository root, then `make demo` and open
[the local studio](http://127.0.0.1:8765). Draw a single straight crease,
choose **Fold by hand** for blank A4, or start with the **Waterbomb** preset.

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

## Pull on the paper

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

## Fold from a blank sheet

**Fold by hand** starts with blank A4. Join the six marked endpoints in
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
The single-fold calculation above uses the direct rotation. The studio limits an individual pre-fold to ±175° and does not
model self-contact. A small residual cannot certify that layers stay apart.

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
