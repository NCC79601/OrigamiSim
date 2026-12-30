import { type Camera, Vector2, Vector3 } from 'three';
import { panelDistance } from './geometry';
import type { Crease, Layout, UV } from './protocol';

/** Standard precreases in A4 material coordinates, in A, B, C order. */
export const STROKES: readonly [UV, UV][] = [
  [
    [0, 0.297],
    [0.21, 0.087],
  ],
  [
    [0.21, 0.297],
    [0, 0.087],
  ],
  [
    [0, 0.192],
    [0.21, 0.192],
  ],
];
const near = (a: UV, b: UV) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-12;
/** Both stroke directions select the same material segment. */
export function strokeIndex(a: UV, b: UV) {
  return STROKES.findIndex(([u, v]) => (near(a, u) && near(b, v)) || (near(a, v) && near(b, u)));
}

/** Upright A4 waterbomb with the shared crossing, independent of linkage. */
export function standard(p: Layout | null | undefined): p is Layout {
  return !!p && (p.mask ?? 7) === 7 && p.right === 0.087 && Math.abs(p.height - 0.192) < 1e-12;
}

/** Map a normalised inward movement to the angle of the upper panel.
 * Use the inverse of the hinge kinematics so the wing tracks the user's hand. */
export function tuckProgress(start: number, inward: number, wing: boolean) {
  const extent = (179 * Math.PI) / 180;
  const alpha = start * extent;
  const d = wing ? 1 - 1 / (1 + 2 * Math.tan(alpha / 2) ** 2) : (1 - Math.cos(alpha)) / 2;
  if (Math.abs(inward) < 1e-9) return start;
  // The last few microns of the wing path occupy much less than a pixel.
  if (d + inward >= 0.992) return 1;
  const f = Math.min(1, Math.max(0, d + inward));
  const angle = wing ? 2 * Math.atan2(Math.sqrt(f), Math.sqrt(2 * (1 - f))) : Math.acos(1 - 2 * f);
  return Math.min(1, angle / extent);
}

/** A signed drag scale on the image plane. A short projection has no useful direction. */
export function screenAxis(a: Vector3, b: Vector3, camera: Camera, width: number, height: number) {
  const delta = b.clone().project(camera).sub(a.clone().project(camera));
  const axis = new Vector2(0.5 * width * delta.x, -0.5 * height * delta.y);
  return axis.length() < 14 ? null : axis;
}

/** Drag a flap along the projected circular path of the actual picked material point.
 * Resolve two possible roots by staying on the current side of a turning point. */
export function flapTrack(c: Crease, at: UV, camera: Camera, width: number, height: number) {
  const radius = panelDistance(c, at);
  const dx = c.b[0] - c.a[0],
    dy = c.b[1] - c.a[1];
  const scale = c.side / Math.hypot(dx, dy);
  const point = new Vector3();
  const limit = (175 * Math.PI) / 180;
  const project = (angle: number) => {
    const d = radius * (1 - Math.cos(angle));
    point
      .set(at[0] + dy * scale * d, at[1] - dx * scale * d, radius * Math.sin(angle))
      .project(camera);
    return new Vector2((point.x * width) / 2, (-point.y * height) / 2);
  };
  const start = project(c.angle);
  let previous = c.angle;
  return (x: number, y: number) => {
    if (Math.hypot(x, y) < 1) {
      previous = c.angle;
      return previous;
    }
    const target = new Vector2(start.x + x, start.y + y);
    let best = previous,
      cost = Infinity;
    const consider = (angle: number) => {
      const error = project(angle).distanceToSquared(target) + 4 * (angle - previous) ** 2;
      if (error < cost) {
        cost = error;
        best = angle;
      }
    };
    // Avoid jumping to the other side of the same projected arc.
    const lo = Math.max(-limit, previous - 0.9),
      hi = Math.min(limit, previous + 0.9);
    for (let i = 0; i <= 60; i++) consider(lo + ((hi - lo) * i) / 60);
    const coarse = best;
    for (let i = -15; i <= 15; i++) consider(Math.max(-limit, Math.min(limit, coarse + 0.001 * i)));
    previous = best;
    return best;
  };
}
