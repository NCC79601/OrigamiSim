import { crossesSheet, HEIGHT, WIDTH } from './geometry';
import type { UV } from './protocol';

/** A directed material segment in metres. Its polarity is independent of drag direction. */
export type Score = { a: UV; b: UV; kind: 'mountain' | 'valley' };

type Stroke = [UV, UV];
const eps = 1e-12;
const cornerTolerance = 0.0001;
const corners: UV[] = [
  [0, 0],
  [WIDTH, 0],
  [0, HEIGHT],
  [WIDTH, HEIGHT],
];
const span = Math.min(WIDTH, HEIGHT);
const bisectors: UV[] = corners.map(([x, y]) => [x ? x - span : span, y ? y - span : span]);
const midpoints: UV[] = corners.map(([x, y]) => [
  x ? x - span / 2 : span / 2,
  y ? y - span / 2 : span / 2,
]);
const near = (a: UV, b: UV, tol: number) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= tol + eps;

function crossings(lines: readonly Score[]): UV[] {
  const points: UV[] = [];
  for (const [i, { a, b }] of lines.entries()) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    for (const { a: c, b: d } of lines.slice(0, i)) {
      const ux = d[0] - c[0],
        uy = d[1] - c[1];
      const det = dx * uy - dy * ux;
      if (Math.abs(det) < eps) continue;
      const t = ((c[0] - a[0]) * uy - (c[1] - a[1]) * ux) / det;
      const x = a[0] + t * dx,
        y = a[1] + t * dy;
      // Each score spans the entire sheet, so an interior intersection lies on both segments.
      if (x > eps && x < WIDTH - eps && y > eps && y < HEIGHT - eps) points.push([x, y]);
    }
  }
  return points;
}

/** Boundary guides for corner bisectors, their midpoints and the latest crossing.
 * All crossings remain available for snapping even when hidden to limit clutter. */
export function scoreAnchors(lines: readonly Score[]): UV[] {
  const points: UV[] = [];
  function add(p: UV) {
    if (!points.some((q) => near(p, q, cornerTolerance))) points.push(p);
  }
  for (const [x, y] of [...corners, ...bisectors]) add([x, y]);
  for (const [, y] of midpoints) {
    add([0, y]);
    add([WIDTH, y]);
  }
  const p = crossings(lines).at(-1);
  if (p) {
    add([0, p[1]]);
    add([WIDTH, p[1]]);
    add([p[0], 0]);
    add([p[0], HEIGHT]);
  }
  return points;
}

function boundary(p: UV, tol: number): UV | null {
  const corner = corners.find((c) => near(c, p, Math.max(tol, cornerTolerance)));
  if (corner) return [...corner];
  const [x, y] = p;
  const u = x < WIDTH / 2 ? 0 : WIDTH;
  const v = y < HEIGHT / 2 ? 0 : HEIGHT;
  if (Math.abs(x - u) < Math.abs(y - v))
    return Math.abs(x - u) <= tol + eps && y > 0 && y < HEIGHT ? [u, y] : null;
  return Math.abs(y - v) <= tol + eps && x > 0 && x < WIDTH ? [x, v] : null;
}

function onAxis(p: UV, axis: 0 | 1, value: number): UV {
  return axis === 0 ? [value, p[1]] : [p[0], value];
}

function parallel(a: UV, b: UV, lines: readonly Score[], tol: number, axis: 0 | 1): Stroke {
  // Both ends must reach the same guide. Prefer a real crossing over construction marks.
  const mean = (a[axis] + b[axis]) / 2;
  const closest = (values: number[]) =>
    values
      .filter((v) => Math.max(Math.abs(v - a[axis]), Math.abs(v - b[axis])) <= tol + eps)
      .sort((x, y) => Math.abs(x - mean) - Math.abs(y - mean))[0];
  const value =
    closest(crossings(lines).map((p) => p[axis])) ??
    closest([
      ...midpoints.map((p) => p[axis]),
      (axis ? HEIGHT : WIDTH) / 2,
      ...lines.map((l) => (l.a[axis] + l.b[axis]) / 2),
    ]) ??
    closest([...bisectors.map((p) => p[axis]), ...lines.flatMap((l) => [l.a[axis], l.b[axis]])]) ??
    mean;
  return [onAxis(a, axis, value), onAxis(b, axis, value)];
}

function align(a: UV, b: UV, lines: readonly Score[], tol: number): Stroke {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const atCorner = (p: UV) => corners.some((c) => near(p, c, eps));
  if (!atCorner(a) && !atCorner(b)) {
    if (Math.abs(dx) === WIDTH && Math.abs(dy) <= 2 * tol + eps)
      return parallel(a, b, lines, tol, 1);
    if (Math.abs(dy) === HEIGHT && Math.abs(dx) <= 2 * tol + eps)
      return parallel(a, b, lines, tol, 0);
  }
  // A 45-degree line has constant y - slope*x. Split the correction equally unless
  // one endpoint is a corner, in which case only the other endpoint can move.
  const slope = Math.sign(dx * dy);
  const ca = a[1] - slope * a[0],
    cb = b[1] - slope * b[0];
  const c = atCorner(a) ? ca : atCorner(b) ? cb : (ca + cb) / 2;
  if (Math.max(Math.abs(c - ca), Math.abs(c - cb)) <= tol + eps) {
    const move = (p: UV): UV =>
      atCorner(p)
        ? p
        : p[0] === 0 || p[0] === WIDTH
          ? [p[0], c + slope * p[0]]
          : [(p[1] - c) * slope, p[1]];
    const u = move(a),
      v = move(b);
    if (crossesSheet(u, v)) return [u, v];
  }

  const guides: UV[] = [
    ...scoreAnchors(lines),
    [0, HEIGHT / 2],
    [WIDTH, HEIGHT / 2],
    [WIDTH / 2, 0],
    [WIDTH / 2, HEIGHT],
    ...lines.flatMap((l) => [l.a, l.b]),
  ];
  const snap = (p: UV): UV => {
    const distance = (q: UV) => Math.hypot(q[0] - p[0], q[1] - p[1]);
    const hit = guides.filter((q) => near(q, p, tol)).sort((u, v) => distance(u) - distance(v))[0];
    return hit ? [...hit] : p;
  };
  return [snap(a), snap(b)];
}

/** Snap both raw pointers to sheet edges, then align their chord. The tolerance
 * is per material coordinate in metres. Invalid and repeated strokes return null.
 * The result preserves drag direction and never edits existing scores. */
export function snappedStroke(a: UV, b: UV, lines: readonly Score[], tol: number): [UV, UV] | null {
  if (tol < 0 || ![tol, ...a, ...b].every(Number.isFinite)) return null;
  // Reject a retrace before its own new intersections can attract either end
  // to a different guide and create a sliver beside the original crease.
  const radius = Math.max(tol, cornerTolerance);
  const same = (x: UV, y: UV) => near(x, a, radius) && near(y, b, radius);
  if (lines.some((l) => same(l.a, l.b) || same(l.b, l.a))) return null;
  const p = boundary(a, tol),
    q = boundary(b, tol);
  if (!p || !q || !crossesSheet(p, q)) return null;
  const [u, v] = align(p, q, lines, tol);
  return crossesSheet(u, v) ? [u, v] : null;
}
