# Single folds

Run `make setup` once at the repository root, then `make demo` and open
[the local studio](http://127.0.0.1:8765). The studio supports a single
straight crease on an A4 sheet. Adding a new line replaces the active crease.
Undo restores the previous one.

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
completed edit records the final angle, so replay is independent of the
number of pointer events. The mesh sent to the browser is display data.
Keep the operation document to reproduce a fold.

## Why one rotation suffices

A straight crease splits the sheet into two planar panels. A rigid rotation
around the crease preserves the metric of every triangle and changes
only the dihedral angle along the crease. With no external forces or
contact, rotating by the signed rest angle satisfies both the membrane
and bending terms. The studio evaluates the discrete shell residual in
newtons to check this equilibrium [Grinspun2003](@cite).

The [Julia API](api.md) also provides an XPBD time step for compliant
constraints [Macklin2016](@cite). The single-fold calculation above uses
the direct rotation. The studio limits the angle to ±175° and does not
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
