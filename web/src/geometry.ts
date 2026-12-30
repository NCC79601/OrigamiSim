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
