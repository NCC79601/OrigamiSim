import type { Mesh, Op, UV } from './protocol';

/** Material dimensions of the A4 sheet in meters. */
export const WIDTH = 0.21;
/** Sheet height in meters, measured from the lower edge. */
export const HEIGHT = 0.297;

/** An undirected edge identifier scoped to one mesh snapshot. */
export function edgeKey(u: number, v: number, vertices: number) {
  return Math.min(u, v) * vertices + Math.max(u, v);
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

/** A tall pickup that barely descended may need a deeper tuck before another press. */
export function stillRaised(before: Mesh, after: Mesh, picks: UV[]) {
  return picks.some((at) => {
    const z = 3 * nearestVertex(before.uvs, at) + 2;
    // Local pressure keeps the same mesh and node order throughout.
    const start = before.positions[z] ?? 0;
    return start > 0.03 && (after.positions[z] ?? 0) > 0.8 * start;
  });
}

/** Ordered simulation vertices on the material crease. The tolerance absorbs
 * Float32 quantization of the wire coordinates on a sheet under 0.3 m. */
export function creaseVertices(uvs: Float32Array, crease: { a: UV; b: UV }): number[] {
  const { a, b } = crease;
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const tolerance = 5e-8;
  if (!(length > tolerance)) return [];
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

/** Resolve an intentional line drag on the sheet. Keep the two material
 * points unchanged, even across a bend. This is a sampling request only. */
export function meshLine(
  a: UV,
  b: UV | null,
  travel: number,
  start?: UV,
): Extract<Op, { op: 'subdivide' }> | null {
  if (start) a = start;
  if (!b || (!start && travel < 3) || Math.hypot(b[0] - a[0], b[1] - a[1]) <= 5e-8) return null;
  return { op: 'subdivide', a, b, sites: true };
}
