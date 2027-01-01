# Studio controls

Use the document bar to choose the paper, open or save a sheet and review the edit history.
The highlighted tool acts on the paper. Its options appear at the top of the canvas.
The tool strip moves to the bottom on narrow screens. When space is tight, the selected
face count opens the same list as the full **selected** label.

## Guide a fold through a stack

Use **Fold** (`T`) on blank paper or after another guided turn.

1. With **Axis**, click two points on the sheet. At a corner, the blue
   dots offer angle bisectors. With **Match**, click a source and a
   destination instead. The axis bisects the segment between those points
   at right angles. Both constructions use the current tabletop projection.
2. Choose **Flap**, then click inside the piece to turn. Connected material
   beyond the fold line moves with it. Click additional pieces on the same
   side to include them. Click a selected face again to remove it. **Next**
   cycles through hidden layers. **Only** keeps the focused face.
   **Stack** takes all the layers on the chosen side.
3. Use a positive travel to lift the selected side or a negative one to
   take it underneath. The sign here describes motion relative to the table.
   A crease's mountain or valley sign depends on the paper's material front.
   To put a doubled edge inside a packet, use a full turn with **Inside**.
   **Apply** records the edit. If the solver cannot separate the layers,
   try a different axis. **Esc** discards the pending edit.
4. Finish the flat folds before raising individual flaps. A remaining flat
   flap can still turn independently. **Sheet** rotates the model as a unit
   about the directed line. **Grab** hides crease ink on the standing model.
   Show the mesh or use **Angle** to see it again. Reset the view with **R**.

For histories over 30 steps, drag the slider in **History** to a step number.
Release it to go there in a single jump. The remaining steps are available
until you edit the paper.

To review a saved sequence, open **History**, move back and choose
**Preview next fold**. The studio shows the material picks and the line.
**Next step** reuses the saved result. **Apply edit** replaces that step
and the remaining recording. Save a copy before branching. A free edit,
such as pinning or pulling, takes the sheet out of guided construction.
Use Undo to return to the last guided state.

## Pick a face or a stack

1. Choose **Layer** (`L`) and click a face. The first hit joins the selection.
   **Layer 1 / 4** means the pointer found four layers and the nearest one has focus.
2. Choose **Next** to inspect a deeper layer without losing the first face. Use **Add**
   to include the focused layer. Click a face again to deselect it. **Shift-click** to add
   the next unselected face under the pointer.
3. Open the selection count to review the faces. Each row gives the coordinates of the
   material pick in millimetres. Click a row to remove that face. **Esc** closes a menu
   first and clears the selection on the next press.
4. Choose **Merge faces** for two to eight overlapping faces. An existing stack can join a
   neighbour through any of its members. Include any loose layers in between.
   A rejected merge keeps your selection available for correction.
5. Each merged stack has its own tint. Select one of its faces with **Layer**.
   **Split face** removes every connection to that face. **Split stack** separates
   the entire group and appears for stacks of three or more. If you used **Next**
   to find a hidden face, choose **Add** to select it before splitting.

Use **Merge here** to hold just one location while the rest of the layers can
bend apart. Click inside a stack in **Layer**. The count shows how many adjacent
layers are already touching at the pointer (less than 1 mm apart). To restrict
the join, use **Next** and **Add** to select consecutive layers at the same pick.
A local join does not pull a distant layer into place. Press the layers together
first if there is a gap.

Click the teal marker in **Layer** and choose **Split here** to release that
connected section. For three or more layers, choose a gap in the original
pick order to open just that interface. The two sides stay joined separately
where they still have links. Click again to cycle overlapping markers.
Other locations on the same faces stay joined. You can do this while
holding the paper with your fingers. The links follow the material through
refinement. A later crease divides the face, and only the child containing the
point inherits that link. **Split face** and **Split stack** also remove local
links in their respective selections.

The focus and the selection serve different tasks. **Pin**, **Pull** and a single
**Press down** act at the focused depth. **Press down** on a multiple selection
acts on the selected faces. **Flatten** acts on the whole sheet. The pinned and
merged indicators remain available after deselection and reopening a file.

## Press a raised spot

On a raised sheet with no active grip or layer lock, press `B` and choose
**Point**. Set the brush radius and click near the high part of a bend.
A drag presses a short path on the same layer. Leaving that face ends the
stroke. Lift the mouse and continue elsewhere. Each pass can be undone.

Point pressure leaves the paper at the last position it reached, just like
a pull. The tool adds no pins. Choose **Relax paper** to see the elastic
response or **Flatten** to press and release the stack. A small amount of
springback is normal. If the tip springs up, work back toward the root of
the raised area before pressing the whole sheet. Choose **Flap** to lower
a whole panel in one click or trace a bend.

## Hold and press a pocket

Choose **Hold** (`H`). Click a point to keep it still or drag it to a new
position. Before pressing the mouse button, hold Alt (Option on Mac) and scroll
to highlight the next layer under the pointer, even beneath an existing finger.
Click or drag there. Move away to cancel. A layer chosen with **Layer** and
**Next** takes priority. Hold up to eight
points. Dragging one leaves the others fixed. Scroll while dragging for depth.
Hold Shift for fine steps. Disable **Lift** to avoid adding height to a new drag.

For a quick point-to-point lift, place a **Pin**, then use **Hold** to
pick up one point. Click the visible pin in the viewer to aim just above
it. The green arc is a draft of the fingertip path. Drag the waypoint or
scroll while dragging to change the lift. Press Enter to move or Escape
to cancel. The paper bends under the hand. No crease is added by aiming.
Use **Press down** to work the seated bends or **Squeeze** to press only a
short stretch. Keep the pin until the crease has taken shape.

To plan a move with one finger, enable **Path**. For two or more points,
use **Together**. Drag the numbered markers to set their targets. Click a
marker to clear its target. Choose **Steps** (one finger) or **Targets**
(several fingers) and use **Add step** between drags for up to 24 steps.
With one grip and a pin down, all strengths steady the sheet during a path.
On a longer path the solver can add mesh samples where the moving fingertip
starts to pull on stationary material. These samples carry no crease memory
of their own. In **Arc**, nearby pins can help space the samples by material
distance when both ends of the motion agree. This keeps a shallow curl
from shifting the samples on a later pickup. A pressure stroke can then
set the resulting bend.
The support fades where the paper needs to move to reach your target. It ends
when the drag finishes. Remove the pin to let the whole sheet move.

When several layers are already touching, select **Grip stack** in
**Together** before moving. A soft grip around each finger and pin
helps carry the nearby layers as the paper turns. The grip extends
up to 20 mm from each contact and weakens near its edge. It lets
layers slip under load and releases after the stroke. Leave it off
to separate a pocket. Use **Merge faces** to keep layers together across moves.

For an **Arc**, drag to one intermediate point, choose **Set waypoint**
and drag the green target to its destination. To aim several fingers at
pins, drag each numbered finger onto a pin in **Together → Arc**. Hold
Shift on release to approach from below or Alt to keep a free target.
Each finger has its own editable waypoint. You can also Shift-click a pin
with one grip. For travel underneath, lift the free sheet with **Height**
before pinning so the path clears the table.

For a staggered grip, use **Alt + scroll** over a numbered finger after
setting an arc in **Together**. Scroll up to reach its waypoint earlier,
down to reach it later. Only that finger changes timing. Return to 50%
to meet the others halfway. All fingers still start and finish together.

The sheet stays still until you choose **Move** or press Enter. Drag a
small green waypoint to adjust the path. If a move fails, the draft stays
editable so you can shorten the reach of one finger and try again. Escape
discards the draft. With one finger, success or cancellation returns you to direct
dragging with the grip still in place. You can then use **Press down**.
Each finger acts like a spring, so the paper can stop short of its target.
A crease can turn through flat without changing its stored angle.

To refine a move or pinch, undo it and open **History**. Choose **Adjust
next move** to edit the final targets or **Adjust next pinch** to restore
the pairs and gap. A saved arc reopens as ten recorded steps (twelve for staggered timing), including
its editable endpoint. Previewing the path leaves redo intact. Applying
an edit replaces later steps. When the latest step in an opened file is
a single-finger move, **Hold** restores the grip and its strength.
**Save** includes committed steps only.

For a small pocket, place one finger on each rim and a third on the tip.
Separate the rims, add a step, then push the tip through the opening and
bring the rims back together. Rotate the view to check the depth before
committing. For extra clearance, use **Hold → Height** before placing
pins or fingers. This translates the free sheet vertically. **Set on table**
brings the lowest point back to the table.

**Firm** is the default for coordinated moves. Choose **Soft** or **Light**
to allow more slip, **Fine** for a gentle pull or **Feather** for the lightest
grip. These choices set the fingertip spring strength. New moves share the
same elastic response, contact clearance policy and step length. Replaying
an older document preserves the settings recorded by that version.

Keep low pins in place when pressing. For a stack, contact between layers
can transfer pressure to an inner bend. A bend must close under load
before it can acquire a new imprint from this contact. **Press down** checks that the platen
has seated on the paper and that the paper settles after release. A raised
pin or a blocked stack can prevent the press. The fingers stay in place
so you can move the obstructing layer and retry. A seated bend may spring
back after the pressure is removed.

### Divide the distance between pins

Choose **Pin** and place two point pins in order. Use **Divide** to set
a fraction of the way from the first pin to the second. The dot previews
the hit on the visible layer. Choose **Pin here** to add a third pin.
The ruler measures the straight line between the two pins in space and
projects the mark onto the paper from the current camera. Use a parallel
top view for a flat stack. The saved action is an ordinary material pin.

### Precrease a stack and open the last fold

1. Choose **Grab** and **Hold flat** on an unpinned stack. A temporary
   palm steadies the layers for pickup without changing their crease memory.
   Choose **Relax paper** to remove support without folding.
2. **Pin** the destination, then use **Hold** to pick up the tip. Click
   the pin to aim and press Enter to move. You can adjust the arc first.
   When a long move crosses several nearly flat layers, the simulator can
   sample the bend on those layers while preserving the existing ridges.
3. Release the pins and choose **Press down**. The palm gives way to the
   fingers during the move. The press finishes by releasing the paper.
4. To keep a precrease, choose **Open fold** immediately after the press.
   The same finger pulls back towards its pickup point and presses the
   ridge open. Earlier folds can flex while the new ridge opens. If the
   return is blocked, the document stays at the pressed state. **Unfold**
   spreads the entire sheet.

The return is available after a supported single-finger move that left
a new strong crease. It requires the original point supports, an unpinned
stack and no merges or intervening edits. On thick stacks, the pressure
pads can back off when a stronger squeeze would jam the paper. Only the
measured change under the accepted load sets a crease.

When folding across a narrow panel, the supported hand can sample a
finer strip at the bend. Release any elevated pins and choose **Press down**.
If the stack stalls, the tool retries once by squeezing new bends already
past 90° before lowering the platen. To work only a short section, use
**Squeeze** while holding the pocket open. A previously pressed crease
that opens flat between opposing local loads retains a shallow signed bias.
A reaction elsewhere on the sheet cannot soften the crease.

To squeeze a fold in the air, choose **Together → Pinch**. Select numbered
contacts in pairs by clicking them or pressing 1 through 8. Click either
partner again to remove a pair. Choose a vertical gap smaller than the
current height difference. Keep partners within 40 mm horizontally.
**Pinch** closes up to four pairs along the table normal. Unpaired fingers
provide support. Only bends near opposed reactions can take an imprint.
The action releases all fingers and keeps pins. A shallow bend may spring
open on release.

Use the mesh tool (`M`) and **Line** to sample across a narrow bend without
scoring it. Drag a line or click each end separately. You can switch to
**Layer** and return to **Line** between clicks. Escape cancels the first
point. The solver samples each endpoint before splitting crossed edges
where triangle quality allows. Start a second line at the new vertex
to add another bending direction at the same material point.
With the mesh visible, **Pin**, **Hold** and **Line** snap to nearby vertices
on the picked sheet. Hold Alt for a free material point.

While holding a flap, press **P** to add a pin or click a lock on the
sheet to remove that support. You can also release one pin from the
pins menu. A pin or clamp cannot fix a point under a finger. Press
**H** to continue moving the held flap.

Press **M** with fingers down and choose **Brush** or **Line**. The paper
stays in place, including the parts held by your other fingers. Press
**M** again to return to **Hold**. **Press** can also add local samples when a
small brush falls between vertices. Stop a stroke at the edge of a panel
and begin another on the next layer.

**Press** with active fingers applies a brush to the selected layer. A stroke
can lower a finger within its footprint. Remote fingers stay fixed. Without
fingers, check **Local** to use the same brush. Adjust **Radius** and make
several passes if needed. **Press down** compresses the stack and lets go of
the fingers. **Flatten** can retry a seat that springs open under old crease
memory. A press can relax an old bend in the compressed region.

For new moves made with **Path** or **Together**, each edge stays within
5% of its original length throughout every solver step. If a short edge
would exceed the limit, the studio retries that step with a stiffer sheet.
When tightly pressed layers turn together, the solver can follow their
rotation while checking clearance throughout the move.
Older saved moves replay with their original checks.

To sharpen a bend in midair, hold the paper with **Hold**. Choose
**Press → Squeeze**. Tap the bend or drag along it on the visible layer.
A tap stops where three or more bends meet. Nearby segments need their
midpoints inside the brush. Drag across the junction to continue along a
bend. A stroke follows connected bends turning in the same direction. A fold
that closes past 90° can keep a crease. Your fingers stay attached.
To reach a hidden bend, hold Alt (Option on Mac) and scroll
to highlight its layer. Release the key, then tap or drag from that spot. If the
first press stalls, the studio retries once with wider support at the held
points. If the bend still resists pressure, move a nearby grip or release a pin.

To press through overlapping layers, hold a point with **Hold** and
choose **Press → Press stack**. This clears the layer selection.
Choose a **Radius** from 4 to 80 mm. Tap or drag on the visible paper.
The stroke can cross from one face to another and stops at the first
gap. Release the mouse to apply it. Escape or an interrupted drag
discards the pass. With **Keep holding** checked, the pad lowers the stack
as far as the paper allows and leaves the fingers in place. Only bends
pressed close to the table can take a crease. Change the stroke or adjust
a finger in **Hold** before the next pass. Uncheck **Keep holding** for
a finishing press that releases the fingers and keeps the pins.
Undo restores the previous grips and shape.

To push one spot down, select **Point**. To release a point yourself,
click its numbered marker in **Hold**, or use **Let go** to release all.
If a compressed stack resists release, the solver retries with smaller
increments. The paper can spring back or remain under stress after release.
You can pick it up again without losing the pressed bends.
Release pins separately. Once free of pins, grips and merges, **Turn over**
makes the bottom of a folded stack accessible, preserving its shape.

Use **Pin** (`P`) for a fixed point that survives a press. Near a narrow triangle,
the lock can shift up to 1.25 mm on the material to keep the mesh usable.
In Grab, Pull or Pin, click
the centre of a solid or hollow lock to release it. An exposed lock takes
priority when two overlap. Clear any face selection to reach all locks.
With two point pins on one face, **Refine span** adds neutral material samples
between the last two pins and toward the paper corners on that face. Use it
when a coarse triangle resists bending between your supports.

For sampling across folded layers, use **Hold flat** before placing any
pins. Pin the common point first, then pin the two ends. Hover over
**Through layers** to check the dashed path. It follows both segments
as seen from directly above. Click to refine the mesh. The three pins
stay put and the new edges carry no new fold memory. If the layers
cannot be sampled safely, the operation leaves the sheet unchanged.

## Open a folded corner

Select a face near an accessible folded corner. When **Lift** appears, use it to raise
the corner. A partial lift can be completed with **Lift**. Once the corner is fully
raised, choose **Spread** to open the fold. **Press down** seats the lifted
paper and releases the grip. **Let go** releases it without a press. During this grip
the previous layer controls give way to the actions that operate on the held paper.

## Inspect the sheet

- Click the cube to choose a standard view. Drag the background to orbit, Shift-drag
  to pan, scroll to zoom and press `R` to reset the camera.
- Select **Show mesh** to expose **Refine** and the mesh brush. With a layer in focus or several
  faces selected, the command requests a local refinement. Clear the selection first
  to request refinement of the whole sheet. For a smaller area, choose the brush (`M`),
  adjust **Radius** (8–65 mm) and paint on the sheet. Press `M` again to finish. Use **Undo** to revert a stroke.
  On a folded sheet, each split adds physical degrees of freedom, keeps the
  two sides of an edge connected and preserves crease memory. The sampler
  favours missing edge directions while checking the shapes of both children.
  Narrow corners and protected folds still constrain the available directions.
  If an immediately preceding refinement stalls **Flatten**, the solver can
  retry on the same surface before subdivision. It then reapplies the brush
  requests and releases the pressure on the fine mesh. Node counts may change.
- **Diagnostics** reports mesh size, contact count, solver time and input-to-draw
  latency. The last value measures renderer submission. The display can present the
  frame later.

## Interface conventions

The studio uses [Bootstrap 5.3](https://getbootstrap.com/docs/5.3/components/buttons/)
with a single local theme. Use the library's existing controls for new actions.
The simulation owns the active tool and document state. Applying Bootstrap styles
to native controls keeps the same elements available to keyboard, pointer and touch.

| Location | Bootstrap component | Purpose |
| --- | --- | --- |
| Document bar | Navbar, button toolbar and button groups | Persistent document commands |
| Tool strip | Nav pills | One active paper tool |
| Tool options | Button toolbar, form checks and input groups | Commands for the current focus or grip |
| History, pins and selection | Cards and actionable list groups | Inspect or change a particular item |
| Camera | Button toolbar, badges and a preset card | View changes independent of history |
| Feedback | Alert and compact table | Transient status and on-demand diagnostics |

Keep the paper clear. Reuse the document bar and the contextual toolbar before adding
another control surface. Put secondary details in an inspector. Use the shared
[Bootstrap variables](https://getbootstrap.com/docs/5.3/customize/css-variables/)
for spacing, borders, corners, focus rings and colour. Inter is the interface typeface,
with tabular figures for measurements. Blue indicates the active tool or the next
primary action, amber marks pins and muted tints distinguish merged stacks. Pair colour with a visible
label, an icon or a shape. Give icon-only actions an accessible name. Preserve
keyboard focus, the native disabled state and pressed or expanded semantics.
