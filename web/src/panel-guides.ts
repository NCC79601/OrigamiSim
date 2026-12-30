import type { UV } from './protocol';

/** A complete crease across one convex material cell, in metres. */
export type Chord = { a: UV; b: UV };

type Edge = Chord & { unit: UV; length: number };
const eps = 1e-12;
const sub = (a: UV, b: UV): UV => [a[0] - b[0], a[1] - b[1]];
const dot = (a: UV, b: UV) => a[0] * b[0] + a[1] * b[1];
const cross = (a: UV, b: UV) => a[0] * b[1] - a[1] * b[0];
const distance = (a: UV, b: UV) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const finite = (p: UV) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
const signed = (e: Edge, p: UV) => cross(e.unit, sub(p, e.a));

// Accept either winding. Each boundary line must strictly support the other
// corners, so a malformed selection cannot yield a chord across multiple cells.
function edges(panel: readonly UV[]): Edge[] {
  if (panel.length < 3 || !panel.every(finite)) return [];
  const result: Edge[] = [];
  let winding = 0;
  for (const [i, a] of panel.entries()) {
    const b = panel[(i + 1) % panel.length] ?? a;
    const length = distance(a, b);
    if (length <= eps) return [];
    const unit: UV = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const edge = { a, b, length, unit };
    for (const p of panel) {
      if (p === a || p === b) continue;
      const d = signed(edge, p);
      winding ||= Math.sign(d);
      if (d * winding <= eps) return [];
    }
    result.push(edge);
  }
  return result;
}

/** Index of the closest finite side, starting at panel[i]. Ties keep the
 * first edge. Returns -1 for invalid points or nonconvex cells. */
export function nearestEdge(panel: readonly UV[], at: UV): number {
  if (!finite(at)) return -1;
  let best = Infinity,
    index = -1;
  for (const [i, e] of edges(panel).entries()) {
    const t = dot(sub(at, e.a), e.unit);
    const d =
      t <= 0 ? distance(at, e.a) : t >= e.length ? distance(at, e.b) : Math.abs(signed(e, at));
    if (d < best - eps) {
      best = d;
      index = i;
    }
  }
  return index;
}

function snap(sides: Edge[], at: UV, tolerance: number): UV {
  let hit = at,
    best = Infinity;
  for (const { a, b } of sides) {
    const midpoint: UV = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const p of [a, midpoint]) {
      const d = distance(p, at);
      if (d <= tolerance && d < best) {
        best = d;
        hit = p;
      }
    }
  }
  return [...hit];
}

/** Snap to the closest corner or edge midpoint within a Euclidean tolerance
 * in metres. An unsnapped material point is retained exactly. */
export function snapPoint(panel: readonly UV[], at: UV, tolerance: number): UV {
  return snap(edges(panel), at, tolerance);
}

// The two open half-planes must both contain paper. Count a vertex hit
// once, independently of which adjacent side would own the intersection.
function clip(sides: Edge[], level: (p: UV) => number): Chord | null {
  const values = sides.map(({ a }) => {
    const d = level(a);
    return Math.abs(d) <= eps ? 0 : d;
  });
  if (!values.some((d) => d < 0) || !values.some((d) => d > 0)) return null;
  const hits: UV[] = [];
  for (const [i, { a, b }] of sides.entries()) {
    const da = values[i] ?? 0,
      db = values[(i + 1) % sides.length] ?? 0;
    if (da === 0) hits.unshift([...a]);
    else if (da * db < 0) {
      const t = da / (da - db);
      hits.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  const [a, b] = hits;
  return hits.length === 2 && a && b && distance(a, b) > eps ? { a, b } : null;
}

/** Extend a line through two snapped positions to the cell boundary in
 * drag order. A tap, tangent or existing boundary yields no crease. */
export function through(panel: readonly UV[], from: UV, to: UV, tolerance: number): Chord | null {
  if (!finite(from) || !finite(to) || !Number.isFinite(tolerance) || tolerance < 0) return null;
  const sides = edges(panel);
  const start = snap(sides, from, tolerance),
    end = snap(sides, to, tolerance);
  const delta = sub(end, start),
    length = Math.hypot(...delta);
  if (length <= eps) return null;
  const line = clip(sides, (p) => cross(delta, sub(p, start)) / length);
  if (!line) return null;
  const { a, b } = line;
  return dot(delta, sub(b, a)) > 0 ? line : { a: b, b: a };
}

/** Fold edge i onto edge j. The internal bisector (midline for parallel
 * edges) is valid only if the reflected segments overlap by positive length. */
export function alignEdges(panel: readonly UV[], i: number, j: number): Chord | null {
  const sides = edges(panel);
  const first = sides[i],
    second = sides[j];
  if (!first || !second || i === j) return null;

  // Equal signed distances select the internal bisector without constructing
  // a distant intersection of the supporting lines of nearly parallel edges.
  const axis = sub(first.unit, second.unit);
  const length = Math.hypot(...axis);
  if (length <= eps) return null;
  // Reflection preserves position along this axis. The two edges traverse
  // it in opposite directions since dot(u, u-v) = 1 - dot(u, v).
  const lo = Math.max(dot(first.a, axis), dot(second.b, axis));
  const hi = Math.min(dot(first.b, axis), dot(second.a, axis));
  if (hi - lo <= eps * length) return null;
  return clip(sides, (p) => (signed(first, p) - signed(second, p)) / length);
}
