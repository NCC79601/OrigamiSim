import { type Quaternion, Vector2, Vector3 } from 'three';

/** Project one metre along the paper's right edge onto the CSS pixel plane.
 * Suppress editing when the edge is too foreshortened to drag reliably. */
export function projectedEdge(orientation: Quaternion, pixelsPerMeter: number): Vector2 | null {
  const axis = new Vector3(0, 1, 0).applyQuaternion(orientation.clone().invert());
  if (Math.hypot(axis.x, axis.y) < 0.12) return null;
  return new Vector2(axis.x, -axis.y).multiplyScalar(pixelsPerMeter);
}

/** Convert an absolute pointer offset in CSS pixels to the right endpoint height
 * in metres. Ignore motion across the edge and preserve the original grab offset. */
export function endpointHeight(start: number, axis: Vector2, dx: number, dy: number): number {
  const length = axis.length();
  if (!length) return start;
  const pixels = (axis.x * dx + axis.y * dy) / length;
  if (Math.abs(pixels) < 1) return start;
  const height = start + pixels / length;
  const radius = Math.min(0.002, 4 / length);
  for (const mark of [0.087, 0.108]) {
    if (Math.abs(height - mark) <= radius) return mark;
  }
  return Math.min(0.145, Math.max(0.045, height));
}

/** Place the fold handle away from the shared centre of the three precreases.
 * Interpolate along a real 3D segment so that the handle stays on the sheet. */
export function placeGrip(path: readonly Vector3[], pattern: boolean, target: Vector3): void {
  const index = (path.length - 1) * (pattern ? 0.28 : 0.5);
  const lo = Math.floor(index);
  const a = path[lo],
    b = path[Math.ceil(index)];
  if (a && b) target.lerpVectors(a, b, index - lo);
}
