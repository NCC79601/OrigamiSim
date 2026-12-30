# Studio controls

Use the document bar to choose the paper, open or save a sheet and review the edit history.
The highlighted tool acts on the paper. Its options appear at the top of the canvas.
The tool strip moves to the bottom on narrow screens. When space is tight, the selected
face count opens the same list as the full **selected** label.

## Pick a face or a stack

1. Choose **Layer** (`L`) and click a face. The first hit joins the selection.
   **Layer 1 / 4** means the pointer found four layers and the nearest one has focus.
2. Choose **Next** to inspect a deeper layer without losing the first face. Use **Add**
   to include the focused layer. You can also click a different face or click the same
   stack again to reach the next unselected face.
3. Open the selection count to review the faces. Each row gives the coordinates of the
   material pick in millimetres. Click a row to remove that face. **Esc** closes a menu
   first and clears the selection on the next press.
4. Choose **Merge** for two to eight overlapping faces. Include intervening layers.
   A rejected merge leaves the selection available for correction. A successful merge
   binds the faces until you choose **Split**. When several bonds exist, the Split
   menu lists the actual pairs joined by the solver. Hover a pair to locate it.

The focus and the selection serve different tasks. **Pin**, **Pull** and a single
**Press down** act at the focused depth. **Press down** on a multiple selection
acts on the selected faces. **Flatten** acts on the whole sheet. The pinned and
merged indicators remain available after deselection and reopening a file.

## Open a folded corner

Select a face near an accessible folded corner. When **Lift** appears, use it to raise
the corner. A partial lift can be completed with **Lift**. Once the corner is fully
raised, choose **Spread** to open the fold. **Press down** seats the lifted
paper and releases the grip. **Let go** releases it without a press. During this grip
the previous layer controls give way to the actions that operate on the held paper.

## Inspect the sheet

- Click the cube to choose a standard view. Drag the background to orbit, Shift-drag
  to pan, scroll to zoom and press `R` to reset the camera.
- Select **Show mesh** to expose **Refine**. With a layer in focus or several
  faces selected, the command requests a local refinement. Clear the selection first
  to request refinement of the whole sheet. Inspect the resulting triangles and use
  **Undo** to return to the previous state.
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
| History, pins and bonds | Cards and actionable list groups | Inspect or change a particular item |
| Camera | Button toolbar, badges and a preset card | View changes independent of history |
| Feedback | Alert and compact table | Transient status and on-demand diagnostics |

Keep the paper clear. Reuse the document bar and the contextual toolbar before adding
another control surface. Put secondary details in an inspector. Use the shared
[Bootstrap variables](https://getbootstrap.com/docs/5.3/customize/css-variables/)
for spacing, borders, corners, focus rings and colour. Inter is the interface typeface,
with tabular figures for measurements. Blue indicates the active tool or the next
primary action, amber marks pins and teal identifies bonds. Pair colour with a visible
label, an icon or a shape. Give icon-only actions an accessible name. Preserve
keyboard focus, the native disabled state and pressed or expanded semantics.
