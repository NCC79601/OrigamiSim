import type { Crease, UV } from './protocol';

/** Material dimensions of the A4 sheet in meters. */
export const WIDTH = 0.21;
/** Sheet height in meters, measured from the lower edge. */
export const HEIGHT = 0.297;

/** Drawing aids for the two diagonals of the square at the top of an A4 sheet. */
export const MARKS: UV[] = [
  [0, HEIGHT],
  [WIDTH, HEIGHT],
  [0, 0.087],
  [WIDTH, 0.087],
  [0, 0],
  [WIDTH, 0],
];
const limit = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Project a pointer in material coordinates onto the closest edge or nearby landmark. */
export function snapBoundary([x, y]: UV, radius: number): UV {
  const u = limit(x, 0, WIDTH);
  const v = limit(y, 0, HEIGHT);
  const distances = [u, WIDTH - u, v, HEIGHT - v];
  const edge = distances.indexOf(Math.min(...distances));
  const snap = (value: number, marks: number[]) => {
    const nearest = marks.reduce((a, b) => (Math.abs(value - a) <= Math.abs(value - b) ? a : b));
    return Math.abs(value - nearest) <= Math.max(0.0001, radius) + 1e-12 ? nearest : value;
  };
  if (edge < 2) return [edge === 0 ? 0 : WIDTH, snap(v, [0, 0.087, HEIGHT / 2, 0.192, HEIGHT])];
  return [snap(u, [0, WIDTH / 2, WIDTH]), edge === 2 ? 0 : HEIGHT];
}

function edges([u, v]: UV): number {
  if (!(u >= 0 && u <= WIDTH && v >= 0 && v <= HEIGHT)) return 0;
  return (u === 0 ? 1 : u === WIDTH ? 2 : 0) | (v === 0 ? 4 : v === HEIGHT ? 8 : 0);
}

/** A valid segment has both endpoints on the boundary and crosses the interior. */
export function crossesSheet(a: UV, b: UV): boolean {
  const first = edges(a);
  const last = edges(b);
  return first !== 0 && last !== 0 && (first & last) === 0;
}

/** Signed distance in meters from the directed crease, positive on the movable side. */
export function panelDistance({ a, b, side }: Crease, [u, v]: UV): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return (side * (dx * (v - a[1]) - dy * (u - a[0]))) / Math.hypot(dx, dy);
}

/** Convert upward displacement in CSS pixels to an absolute angle in radians. */
export function dragAngle(start: number, upward: number, height: number): number {
  const max = (175 * Math.PI) / 180;
  return limit(start + (Math.PI * upward) / Math.max(100, height * 0.45), -max, max);
}

/** Convert a drag from its press position (CSS px, upward positive) into a capped
 * world displacement (m). Only the horizontal component follows camera yaw.
 * A short in-plane component keeps lifts visible from a near-overhead camera. */
export function bendDelta(
  right: number,
  upward: number,
  pixelsPerMeter: number,
  yaw: number,
  tilt: number,
): [number, number, number] {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const forward = 0.3 * Math.cos(tilt) * upward;
  const lift = 1.25 * upward;
  const scale = Math.min(
    1 / pixelsPerMeter,
    (0.06 - Number.EPSILON) / Math.hypot(right, forward, lift),
  );
  return [(right * c - forward * s) * scale, (right * s + forward * c) * scale, lift * scale];
}

/** Find the closest simulation vertex for a visual marker without changing the picked UV. */
export function nearestVertex(uvs: Float32Array, at: UV): number {
  let nearest = -1;
  let best = Infinity;
  for (let i = 0; i < uvs.length; i += 2) {
    const d = ((uvs[i] ?? 0) - at[0]) ** 2 + ((uvs[i + 1] ?? 0) - at[1]) ** 2;
    if (d < best) {
      best = d;
      nearest = i / 2;
    }
  }
  return nearest;
}

/** Ordered simulation vertices on the material crease. The tolerance absorbs
 * Float32 quantization of the wire coordinates on a sheet under 0.3 m. */
export function creaseVertices(uvs: Float32Array, crease: Crease): number[] {
  const { a, b } = crease;
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const tolerance = 5e-8;
  const hits: { index: number; distance: number }[] = [];
  for (let i = 0; i < uvs.length; i += 2) {
    const x = (uvs[i] ?? 0) - a[0],
      y = (uvs[i + 1] ?? 0) - a[1];
    if (Math.abs(x * dy - y * dx) > tolerance * length) continue;
    const distance = (x * dx + y * dy) / length;
    if (distance >= -tolerance && distance <= length + tolerance)
      hits.push({ index: i / 2, distance });
  }
  return hits.sort((p, q) => p.distance - q.distance).map((p) => p.index);
}
