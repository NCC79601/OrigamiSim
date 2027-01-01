# Free folding

Run `make setup` once at the repository root, then `make demo` and open
[the local studio](http://127.0.0.1:8765). The blank sheet starts with its
white front face up. You can use a 200 × 200 mm square or 210 × 297 mm A4.

## Make and release a bend

1. Select **Grab** and drag the middle of the left edge towards the
   right edge. The hand lifts the entire edge. As it approaches the
   opposite edge, the hand also pushes the stack towards the table.
2. Release the mouse. The edge stays in place and **Press** becomes
   active. The bend is on the other side of the stack from the held
   edges. Orbit slightly if it is hard to see.
3. Brush near the dashed line. The brush follows the visible bend.
   Lift the pointer halfway up and inspect the solid green segments.
   The hand still holds the paper. Start another stroke from either end.
   Leaving the bend and returning farther along leaves a gap between
   brush footprints. You can save and reopen the sheet between passes.
4. When the last gap closes the hand withdraws. Enable **Keep holding**
   to retain it after a full press, or use **Let go** at any time to
   inspect elastic rebound. The viewport shows sampled solver iterates.
   Their display speed has no physical time scale.

When the edges or points meet and there is a single open chain of sharp
hinges, **Press full bend** runs the same brush along it. After a short
pass the button reads **Finish crease**. Branches and multiple ridges
require local strokes. An interrupted drag retains valid samples when
the window loses focus. Escape discards the current drag.

**Continue pressing** restores the last grip just before the elastic
release and keeps its pressure marks. A later deformation ends this
option. If an older file opens fully clamped, choose **Release all**
first. This removes all restraints as one reversible step.

A stroke must compress material that bends enough to retain memory.
If the stroke misses, move closer to the curved rim and try again.
The studio keeps the previous committed shape when it rejects a stroke.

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
snap, or release it over another location on the sheet. On a spread
sheet, green dots show where that corner can meet an existing crease
while keeping its distance to another corner. Only the marked part
counts. When there are many possibilities the dots appear on snap.
The two large green dots identify the landing and the reference corner.
Drag past them to disengage. This sets the fingertip target only.
Press the bend to leave a crease. **Pull** or
Alt-drag lifts a single point without matching. Scroll during a pull to
change depth. **U** spreads the sheet and **F** turns it over. Release
pins and clamps before using either action.

If a firm held press stalls or rebounds with the supports near the table,
the studio retries from the original positions. It keeps the fingers in
place through a second compression and measures reaction from the table
as well as the upper platen. If the unloaded stack stays too high,
the failed edit keeps the original holds and pins.

## Move fingers through a waypoint

In **Hold**, pick one point and turn on **Path**. For two to eight points,
turn on **Together**. Choose **Arc** and drag a numbered finger to an
intermediate position. Scroll during the drag to adjust depth. Click
**Set waypoint**, drag to the destination, inspect the curve and press
Enter. Any untouched finger stays at its starting point.

For multiple waypoints, choose **Steps** with one finger or **Targets**
with several. Use **Add step** between drags. Escape drops the draft
while keeping the grips on the sheet.

Each arc passes through the contact, waypoint and destination in space.
Collinear points, stops and turns over half a circle on either leg use
straight segments. The ten displayed intervals put the waypoint halfway
through the move. Saving records the targets as ordinary move frames.
The paper can fall short of them under tension or contact.

## Stand and squash a pocket

Start with the four-layer base above, apex away from you. Keep the bottom
triangle clamped. Select a tinted face and choose **Split face** if
the pocket is merged shut.

### Using two hands

1. Choose **Hold** or press **H**. Grab partway along the free rim of the
   upper flap. Drag towards the centre and scroll up during the drag to
   raise the material. Release the mouse. The numbered hand remains.
2. Move the exposed second rim away from the first hand. If it is hidden,
   hold Alt (Option on Mac) and scroll over the stack until the intended
   layer lights up. Click or drag there. An explicit **Layer** choice takes priority.
   Drag either number to change the opening. Click one to release it.
3. Use **Press** to push a small area while keeping the grips. Press **M**
   to paint a finer mesh there, then **M** again to resume holding.
4. Use **Press down** to seat the whole stack and release the grips. The platen
   pushes towards the table while springs resist sideways slip at the
   two achieved positions. If the paper stays upright, the hands and
   previous memory survive. Spread the grips farther and try again.

The solver records each drag as a sequence of world displacements at
a UV location. At pickup it can sample a tightly folded rim with neutral
elastic hinges. These samples can be as fine as 0.4 mm in altitude.
The other hand stays fixed at its achieved position. Two passes lower
the platen to 1.5 mm. Sharp bends near a loaded point can yield. An
older pressed fold across the grip span can relax as it opens. A
successful press releases both grips and allows springback.

### Assisted pinch

1. Choose **Grab**. Drag a free end of the long rim up towards the
   middle. The grip follows the two overlapping raw edges. Release
   the mouse to pause at any height. Continue the motion or click
   **Lift** to finish raising it.
2. Drag the raised tip again to separate the two edges. Orbit to see
   the opening. You can also select the flap near its tip with **Layer**
   and choose **Lift**, then **Spread**.
3. Click **Press down**. The press moves towards the table even in a side
   view. Under load, sharp bends acquire a rest angle. You can inspect
   the new creases by undoing and redoing this step. Choose **Let go**
   before pressing to release the paper without writing new creases.

This is an assisted pinch. Travel controls how far the grip moves.
The solver finds a pair of overlapping free edges beside a strongly
folded run, supports the paper outside that region and distributes
springs along the rim. As the fingers separate, temporary torque
relaxes the existing hinge. Angular subdivision at the junction adds
elastic hinges. It can influence where a bend localizes. No operation
sets a target outline. The grip checks the space above each leaf. A
layer hidden under another fold has to be uncovered before it can
rise. A grip can fail if the rim is pinned, the edges
are offset, a bond crosses the opening or the paper buckles under load.
Use **Pull** for a freely directed single-point drag.

**Angle** acts on one straight run up to a corner or junction. The number
field sets the target. The text beside it shows the measured angle.
Hold **Shift** while scrolling for finer changes. **Reverse** switches
the target sign. A burst of scrolling creates one history entry.
**Next** cycles nearby creases. A layer selection restricts the choices.
Clear the crease selection to zoom again. If the flap stops early, check
whether another layer, a clamp or the table blocks its path.

### Point grips and supports

Choose **Pull** or hold Alt while grabbing to lift a single node. Scroll during a point pull to change depth along the viewing ray.
Letting go pauses the shape at the last iteration so you can move your
hand elsewhere. On an unsupported sheet a point pull can move the entire
sheet. Use **Pin** to fix the picked material location. A point inside a face
or along an edge inserts a vertex there. If the ordinary cut would create a sliver, the
solver first tries a local cut with a 0.4 mm minimum altitude. It can
also snap to a safe point on the same triangle within 1.25 mm on the
flat sheet and 1.5 mm in space. The lock shows the actual pin site.
If no such site exists, choose a nearby vertex.

Stay in **Pin** and click several times to hold up to 32 points or panels.
Click a lock to remove it. Alt-click (Option-click on Mac) places a
point near an existing marker without clicking the lock. Use Alt and
the wheel in **Pin** to inspect a hidden layer, then click to pin it.
Repeat on that layer to remove its pin. Escape cancels the pick.
An explicit **Layer** selection takes priority. **Clamp panel** becomes available when a
continuous crease divides the sheet. The amber footprint survives a later
split and covers any new nodes inside it. A point pin stays on its original
node. An edit that would fix every node is rejected. Hollow markers
identify hidden restraints. Click a solid or hollow lock to release it.
When two overlap, the exposed lock takes priority. Supports more than 5 mm above the table have a height marker. A
clamp uses the highest node in its original footprint. **Release raised
pins** removes those supports in one reversible edit, keeping lower
anchors and the current shape. **Show mesh** reveals all constrained nodes, including temporary hand
supports. Releasing the hand preserves explicit restraints. Release any
restraint on an edge before trying to lift that edge.

### Inspect the stack

Drag the background to orbit and scroll to zoom. The camera rotates
about axes in the view plane and can cross either pole. Shift-drag,
right-drag or use **Pan** to move the view. Select a face of the cube to
align with a world axis. Parallel and perspective views match scale at
the orbit centre. Press **R** to reset the view. Camera gestures do not
change the material history.

White and pale blue distinguish the front and back. A depth pass darkens
the more distant surface near overlaps. Mesh lines and pressure marks
follow the visible triangle surfaces through deformation. The contact
count measures active geometric feature pairs. Several pairs can describe
the same contact patch.

Use **Layer** to click a stack. The first hit is closest to the viewer.
**Next** cycles through the hits sampled at that spot. Even a single
unscored sheet can intersect the picking ray more than once. A tint
identifies exposed material and hatching shows hidden parts. The lock
uses material coordinates so you can orbit before pulling. If the sheet
moves substantially, clear the selection and pick again.

Click another face to add it or click a selected one to deselect it.
For a hidden neighbour, use **Next** and **Add** or Shift-click.
Choose **Merge** to close two to eight overlapping faces. The selected
faces can connect through any member of their existing groups. Include
any intervening loose layers. Each stack has a tint. Pick a tinted
face and use **Split face** to detach it, or **Split stack** to remove
the connections of a larger group. Pull one flap after splitting to
open the gap. Release all groups before unfolding.

The solver looks for unobstructed overlap in a common projection and
joins adjacent pairs in order of estimated travel. When a curved edge
alone appears to obstruct a join, the studio tests the local normals
of the selected faces. Each alternative must retain at least 98% of
the projected area and pass the complete obstruction test. Temporary springs
bring the faces together under contact. A second registration on the
seated overlap tightens permanent springs to 500 N/m. The entire
operation rolls back if the selected faces cannot connect or a sampled
gap reaches 1 mm after tightening. The old two-point command retains its
35° and 35 mm checks for replay. Up to 16 pairs can coexist across
pulls, pressure, tool changes and save/load. Springs allow small
deflections during later motion.

To push a single area down, choose **Press → Point** and click or brush it.
To lower a whole flap, choose **Press → Flap** and click. Drag in **Flap**
mode to trace a ridge. For a hidden flap, select it first and
choose **Press down**. A descending platen loads that panel. Contact and
any active bonds transmit forces to other layers. On stock without a complete dividing crease,
the footprint is the picked face plus nodes within 35 mm in material
space. A raised flap gets temporary distributed support that carries it
towards nearby table-level pins. The platen retries blocked steps with
less travel and higher membrane stiffness. The grip and platen unload
after pressing, so some springback is normal. An ordinary press deepens
existing folds. To create new creases, trace a bend or press a pocket
while holding it open.
**Flatten** presses the entire stack.

Use **Hold** to lift a flap and **Press → Squeeze** to pinch a bend
between the fingers, even above the table. Tap a raised bend or follow
it with the brush. This can set a crease where the two sides close.
The grips remain attached. Use **Point** for local downward pressure.

With one or more fingers in **Hold**, choose **Press → Press stack**
to follow a narrower path through overlapping layers. The brush tracks
the visible sheet. It stops at the first gap in the projected triangles.
History stores up to 600 material samples. Replay maps those samples
to the table plane at the start of the pass, so crossing onto another
layer does not draw a line across the unfolded sheet. A successful pass
can leave a crease where a bend took pressure. It releases the fingers
and preserves pins.

## Add a straight score

For a deliberate crease, open **Guide**, select a valley or mountain and choose a guide.
The sign refers to the original front face even when viewing the blue
back. Valleys are positive and blue. Mountains are negative and red.

- **Through** takes two clicks or a drag. Nearby corners and edge
  midpoints snap to exact material positions. The line extends to the
  boundary of the selected convex panel.
- **Align** takes two different sides of that panel. Equal inward signed
  distances give the internal angle bisector, or the midline for parallel
  sides. Reflection across the line must produce a positive length of
  overlap between the two finite edges.

Both tools locate a score. Grips, contact and bending determine how far
the panel moves. The preview follows the current triangles. Julia
reconstructs the guide from a point inside the panel and two material
samples. A new score clears ambiguous material selections. If a line would produce a very
narrow triangle, try a different location or snap to a corner.

A pressure imprint changes individual hinge rest angles. After
**Unfold**, a continuous straight run that reaches both sides of a cell
divides that cell for clamping and construction. A gap leaves the two
sides connected. The brush can add more memory on later passes.

## Guided turns

A guided turn records material picks and angular travel. The working
layout contains convex material cells, their current isometric maps and
a proposed layer order. It is derived from the operation prefix. The
displayed mesh includes thickness offsets and elastic deformation, so a
pick is evaluated in the material chart before locating the next axis.
Connected components grow through common vertices off the axis. A cut
interpolates each shared edge once. A normal flat turn reverses the
moving packet. An inside turn reverses the two subpackets separately
and inserts them between stationary neighbours at the hinge.

A full geometric turn would place faces exactly on top of each other.
To initialize a separated shell, nested rims move apart in the working
plane. The mesh shares corner and midpoint samples across the seam.
Projected vertex–face and edge–edge constraints lift the layers in
order. A bounded position projection tests triangle normals and edge
cross products as candidate separating axes, limits strain and opens
hinges away from the angle branch cut. Four initial spacings are tried
at most. The layout is limited to 128 cells, 640 vertices and 24,000
nearby triangle pairs per projection. These are interactive resource
limits. A failure leaves the preceding state intact.

The relaxed mesh uses the ordinary elastic, contact and table terms.
Up to three batches of three damped iterations are accepted if energy
falls after clearance correction, no vertex moves more than 2 mm from
the guided pose and the resulting shell passes the geometry checks.
These include the 5% edge strain bound, hinge clearance, disjoint
feature distance and edge penetration through triangle interiors.

This is an endpoint construction. It does not establish a collision-free
trajectory through a closed pocket or prove that every intermediate
state can be reached by hand. A legal fold may be rejected if the
proposed layer order or the local separation solver fails. The working
layout ends at a free edit. Subsequent tools receive the connected
shell, its crease memory and its material coordinates.

## Replay the experiment

**Save** stores a JSON operation history. **Open** validates the operations,
including the redo suffix, before replacing the current state. Version 2
can read version 1 A4 free-fold histories. An unsupported operation rejects
the document. The cursor counts applied operations. Committing after an
undo replaces the redo suffix. The limits are 10,000 operations and
2,000,000 bytes per file.

The lower left corner of the initial sheet is the material origin.
Coordinates use metres. This document grips a square and presses half
the bend. Save the block as `partial.origami.json` and open it in the studio.

```json
{
  "version": 2,
  "paper": "square",
  "ops": [
    {"op": "edge", "at": [0, 0.1], "target": [0.2, 0.1], "progress": 1, "alternating": true},
    {"op": "sweep", "path": [[0.1, 0], [0.1, 0.1]], "release": true, "directional": true}
  ],
  "cursor": 2
}
```

The browser normally sends `autoRelease: true` on a held stroke. A closed
grip stays in place until all turns past 90° have matching signed rest
angles of at least 86°. An optional `breaks` array records the zero-based
start of each disconnected trail after the first. For example, `[2]`
splits four samples into two independent pairs.

In the example above the second operation combines the stroke and release into one undoable
edit. A client that sends `release: false` can follow with more strokes
and a separate `settle`. Changing the cursor to 1 restores the held sheet.

For a comparison, keep the first operation fixed. Replace the second
operation with `{"op":"settle"}` for an unpressed sheet, or extend the
stroke to `[0.1, 0.2]` for a full pass. The table gives a sample replay
on the initial 6 × 6 square grid. Angles are measured after unloading at
the first and last hinges along the bend, rounded to the nearest degree.

| Pressure | Hinges with memory | Lower end | Upper end |
| --- | ---: | ---: | ---: |
| None | 0 | 0° | 0° |
| Lower half | 4 | 154° | 58° |
| Full length | 6 | 171° | 171° |

The half stroke reaches one hinge midpoint beyond its endpoint because
the brush has a finite radius. Elastic coupling keeps the unpressed end
partly bent even though it acquired no new rest angle. Results depend on
discretization, grip position and existing constraints.

## Mechanics

### Elastic sheet

The workbench uses constant-strain triangles with a St. Venant–Kirchhoff
membrane energy and discrete shell bending [Grinspun2003](@cite). At a
fixed topology the elastic energy is

```math
E_{\rm elastic} =
  \tfrac12 \sum_T c_T^{\mathsf{T}} K_T c_T
  + \tfrac12 \sum_e k_e (\theta_e-\theta_e^0)^2 .
```

Here the strain vector contains two normal Green strains and the engineering
shear strain. The integrated stiffness matrix includes the rest area.
Each interior edge contributes a signed dihedral deviation from its rest
angle, evaluated on the local angular branch. With bending thickness
``h_b``, Young's modulus ``Y``, Poisson ratio ``\nu``, edge length ``\ell_e``
and incident rest areas ``A_1,A_2``, the bending stiffness is

```math
k_e = s_e \frac{Y h_b^3}{12(1-\nu^2)}
             \frac{3\ell_e^2}{A_1+A_2}.
```

The workbench uses an effective modulus of 2 MPa and bending thickness
of 2 mm. A deliberate score uses a stiffness multiplier of 0.1 and an
initial signed bias of 0.32 rad. Ordinary hinges use a multiplier of 1,
including fresh pressure imprints until the sheet is spread. Opening
softens an imprint to 0.1 and limits its signed rest bias to 0.32 rad. These settings are
numerical approximations independent of the contact gap.

### Gripping and pressure

A corner grip follows a spring-driven fingertip patch around the
pickup point. Material coordinates supply the destination and the hand
rolls while lifting. A temporary support holds the far side and can
retreat if the membrane distorts during the approach. Near closure
a 1.6 mm platen holds the stack for the brush. A grip leaves the
material rest angles unchanged.

A free pull attaches a 6 N/m spring to a material node. With local
refinement enabled, the hit remains on its chosen material triangle.
A nearby pinned vertex cannot attract a pick from a free face. A hit
on a clamp, a point pin or a fully constrained triangle is rejected.
The recorded path contains absolute target displacements from the initial
grab position, each at most 400 mm. Each change is divided into nominal
8 mm increments, capped at 24. Each increment allows up to six damped
Gauss–Newton iterations. On meshes above 180 vertices, interactive
pulls and holds use one iteration per intermediate increment and
the regular budget for the last target. A hold also uses the full budget
for its first moving increment to seat the grip. When a step would stretch or
compress an edge by more than 5%, the solver retries it with a stiffer
membrane, as it does under pressure. Fewer intermediate iterations can
change the trajectory. The recorded schedule and displacement samples
are replayed in order. Older paths retain their full budgets.
During pulls an existing score or opened imprint remembers
a stronger bend in its original direction.

An edge grip uses springs at the entire moving boundary and temporary
supports in a strip along the opposite boundary. Each spring aims for the
current opposing edge at the corresponding material coordinate, with
clearance for contact. The first part of the gesture lifts and carries
the hand targets. The last part lowers a platen. Progress describes this
hand motion. The solver computes the interior deformation and the edge
grip alone leaves rest angles unchanged. If an edge changes length by
more than 5%, the solver restores the previous pose and retries that step
with four times the membrane stiffness. The extra resistance lasts through
the remaining grip steps and is capped at 64 times the initial value.
Failure at that limit rejects the gesture. The held sheet returns to its
original material parameters. On release, the moving edge
relaxes first, then the temporary supporting strip is removed.

A pressure stroke sweeps a 21 mm radius in the original material chart.
A local platen loads nodes inside that footprint. On a point grip or
a closed edge grip with directional pressure, the brush preloads the table and platen penalty springs
by 0.4 N per free node at full compression. Their combined target travel
past first contact is 0.05 mm. A hinge can retain
memory only when its midpoint lies in the footprint, at least one free
node of its incident triangles (or within 21 mm of a preloaded midpoint)
experienced compression and its measured
bend reaches 18° in magnitude. For a qualifying signed dihedral ``\theta``, the update is

```math
\theta^0 \leftarrow \theta-\operatorname{sign}(\theta)\,4^\circ .
```

This leaves an elastic component. An unscored hinge can reverse under a
later stroke. A deliberate score accepts pressure updates only in its
chosen direction. A pull or stroke can contain up to 600 samples. Pressure
marks are finite mesh edges. Their locations and directions depend on
the available hinges.

The studio estimates the local stroke direction over a brush radius
on either side of a nearby sample. A hinge more than 22.5° from this
axis cannot acquire memory from that pass, even when it shares a loaded
node with the intended ridge. A dab shorter than 6 mm has no preferred
direction. Old files without the directional flag retain the original
isotropic brush.

### Contact and relaxation

The table at zero and the upper platen each penalize intrusion with a
unilateral quadratic potential of stiffness 16,000 N/m per vertex.
Candidate self-contact pairs are a vertex and a nonincident triangle,
or two edges without a common endpoint. For closest distance ``d``,
initial gap ``g=1\,\mathrm{mm}`` and stiffness ``k=12{,}000\,\mathrm{N/m}``, each
pair contributes

```math
E_{\rm pair} = \tfrac12 k\max(0,g-d)^2 .
```

Adaptive pressing changes the contact range to 0.20 mm for the stack
until it is unfolded. Bonded overlaps use 0.18 mm. The swept collision
check remains active at both ranges.

Barycentric weights distribute the normal force. A swept bounding-box
test and conservative advancement along separating planes limit the step
before energy backtracking. A dihedral check guards against foldovers
at shared edges. The contact contribution to the positive semidefinite
search metric uses the current distance gradient. A damped dense
Cholesky solve computes a direction on the free coordinates. The solver
packs only the free rows and columns and evaluates energy alone during
backtracking. A cached set of candidate pairs remains valid while each
vertex and trial endpoint stay inside its buffered box. Rebuilding the
set includes the full swept segment. This retains the step limits and
the order of the contact forces. Each bond indexes its material overlap
triangles in 8 mm cells padded by the contact clearance. This limits
the search for a contact witness without changing the final point
and edge distance tests.

**Flatten** applies the whole-sheet `press` operation. It lowers the platen towards 3 mm in 24 increments and updates
existing scores and opened imprints. A local `sweep` can create memory on previously unscored
hinges. For a sheet without a held edge, the unloaded iteration budget
is 20 for `settle` and 128 after adaptive pressure, with another 20 if
the mesh changes upon release. A load that causes excessive strain retries
with a shorter descent before updating memory. Older `press` operations
retain their original budgets.

The gap is a soft tolerance. The model omits friction, gravity, solid
thickness and continuous-time dynamics. Near-parallel contacts can have
multiple closest points. A finite iteration budget can leave a residual.
A small residual alone cannot establish the intended order of the layers.

### Mesh and replay

A blank square starts with 6 × 6 cells and A4 with 6 × 8. When lifting an
edge of unmarked, spread stock, the studio alternates the diagonal of
neighbouring cells. This keeps the discrete bending response symmetric
under a centred load. It preserves node locations and pins. Existing
scores, pressure memory and refined meshes retain their connectivity.
The `alternating` flag on the edge operation records the choice. Older
operations that omit it retain the original triangulation.

When **Unfold** registers the sheet on the table, the studio requests
`quality` to improve narrow triangles. An interior edge can flip when
the smallest angle of the pair increases and its minimum altitude is
preserved or improved. Each pass visits hinges in deterministic order and
uses a face at most once. Up to eight passes preserve UV samples,
boundaries, scored and imprinted edges, fixed nodes and the spokes of
crease junctions. This leaves the regular starting lattice and some
constrained fans in place. Earlier files without the flag retain their
original connectivity.

The viewer stops averaging normals across bends greater than 90° so
the two sides of a tight fold can be lit independently. Opening the
bend restores smooth shading. Only an actual score or pressure imprint
adds a coloured line.

The protocol
accepts up to six whole-sheet scores before manipulation on an unrestrained
sheet. These cuts require a minimum material triangle altitude of 3 mm.
A local score refines the crossed triangles and neighbours sharing a
split edge. It preserves old node positions, interpolates new positions
and velocities and passes existing hinge memory to the child edges.
The piecewise-linear surface is preserved on insertion. Discrete bending
stiffness and contact counts can change. Local refinement permits up to
16 total scores, 640 nodes and a minimum triangle altitude of 1 mm.

A point registration can split triangles along the material equidistance
line of the two points. These neutral edges start with no added bend
bias. When the exact cut would create a sliver, the topology pass tries
reusing nodes within 2 mm and then 3 mm of the line. A failed cut or
excessive strain rejects the action and preserves the previous state.
On opening, hinges longer than 15 mm with a measured bend above 25°
are candidates for subdivision. Each pass splits up to 16, ranked by
length times absolute angle, subject to element quality and the node
budget.

A free pull adds up to eight points at pickup. Away from creases,
staggered splits of edges above 20 mm reduce directional bias. Near a
crease, registered midpoints on edges over 30 mm preserve the bend.
Transitions out of a fixed region use a 15 mm cutoff for the picked
triangle. A held grip retains its topology until release.

**Flatten** and **Press down** estimate curvature from the dihedral
divided by the transverse span between adjacent face centroids. They rank
edges by curvature weighted by the squared projection of the edge
direction across the bend. Before loading and again halfway down, each
whole-sheet pass can split up to 18 eligible edges longer than 10 mm.
A pressure sample can be removed when it relaxes within 0.04 mm of its
linear position and the region is clear of contact, restraints, bonds
and crease memory. Local pressure on a partitioned sheet keeps registered
midpoints during loading and can add 32 samples after seating. A new guide
or rim grip can replace that last unused automatic level before cutting a panel.

**Refine** chooses up to 96 samples from a deterministic low-discrepancy
sequence, favouring clearance and well-shaped children. On registered
flat stock, unconstrained interior edges can flip to improve the angles.
The studio can also redistribute new interior samples before loading
that sheet. Existing vertices stay in place. A redistributed flat mesh
becomes the new basis for subsequent grips.
Press **M** to paint a smaller area. The brush uses distances along
the material chart of the starting panel. Manual samples persist.
Use **Line** to add samples along a straight material segment without
setting any crease. The sampler first tries to add both endpoints, even
when both are inside one triangle. It keeps existing grips and pins.
If a stroke grazes a vertex, the sampler can skip
nearby cuts and retry the remaining edges, retaining the same minimum
altitude. A stroke along an existing mesh edge may have no cuts to add.
On a folded or finger-held sheet, the brush subdivides within each
original triangle. A new sample on an old edge can slide along it.
An interior sample can move in two directions. The algorithm checks
the child angles, altitude and edge strain at each candidate.

To measure directionality, impose a small cylindrical bend along a
unit vector in the material chart. The jump of the two face slopes
is quadratic in the vector components. Squaring the jump gives
the mean and the second and fourth angular harmonics of the bending
energy. The sampler reduces the relative variation of this energy
and penalizes concentrations of edge directions. It accepts a pass
only if the relative variation decreases and the average energy stays
within 10% of the initial subdivision. A second check rejects an increased
peak-to-minimum ratio over 90 sampled directions. Registered flat stock
gets the same check after retessellation and is projected back to the
exact paper coordinates. These tests concern a small-curvature
probe of an uncreased patch. Sharp creases, boundary triangles and
contacts can still make the actual response highly directional.

A grip acts directly on these new nodes. If the subdivided mesh blocks
a full press, the solver can retry on the unchanged parent surface,
repeat the recorded sampling passes and unload the fine mesh. Earlier
subdivision modes can still use a parent solve during pickup followed
by interpolation of each accepted motion frame. Above 180 free vertices the solver factors the free block with
sparse Cholesky. Mesh quality or the 640-node limit can stop refinement
early. Smoothing uses corner-angle weighted normals within each crease
sector and preserves geometric depth.

**Unfold** releases the bending moments and increases the tension
towards the flat material coordinates. If contacts prevent registration
to within 1 mm, separate the caught layers before trying again. A
successful opening leaves the sheet held spread on the table. Turning
over lifts and rotates that sheet rigidly. Both operations keep the UV
identities and the signs of existing pressure imprints.

Julia stores material samples and replays the operation sequence.
Float32 display meshes and transient layer indices are derived data.
The [Julia API](api.md) exposes the elastic energy, its analytical gradient
and a separate XPBD time step [Macklin2016](@cite). The workbench uses
the quasi-static solver described above.

The following example checks the initial area and evaluates the elastic
energy of an unloaded square in joules.

```@example
using OrigamiSim
sheet = create_rect_mesh(paper_spec(:square); nx = 6, ny = 6)
@assert sheet_area(sheet) ≈ 0.200 * 0.200
energy(sheet.positions, build_physics_data(sheet))
```

## References

```@bibliography
```
