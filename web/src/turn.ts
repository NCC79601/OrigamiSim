import { type Ray, Vector3 } from 'three';
import type { LayerHit, LayerPick } from './layer-pick';
import type { Turn, UV } from './protocol';

/** A point picked on the current snapshot, before any guided motion. */
export type FoldPoint = Pick<LayerHit, 'at' | 'point'> & { bisector?: boolean };

/** Angle-bisector theorem on the fan of triangles at a material corner.
 * Each far edge subtends a separate angle, including corners of split panels. */
export function bisectFan(poly: readonly UV[], corner: number): UV[] {
  const origin = poly[corner];
  if (!origin) return [];
  const result: UV[] = [];
  const length = (at: UV) => Math.hypot(at[0] - origin[0], at[1] - origin[1]);
  for (let j = 1; j < poly.length - 1; j++) {
    const a = poly[(corner + j) % poly.length],
      b = poly[(corner + j + 1) % poly.length];
    if (!a || !b) continue;
    const x = length(a),
      y = length(b);
    if (!x || !y) continue;
    result.push([(y * a[0] + x * b[0]) / (x + y), (y * a[1] + x * b[1]) / (x + y)]);
  }
  return result;
}

/** Material corners, edge midpoints and a centre, evaluated on the actual panel. */
export function foldAnchors(pick: LayerPick, panels: UV[][], pivot?: Vector3): FoldPoint[] {
  const result: FoldPoint[] = [];
  for (const [i, poly] of panels.entries()) {
    const add = (at: UV, bisector = false) => {
      const point = pick.path(i, at, at)[0];
      if (point) result.push(bisector ? { at, point, bisector: true } : { at, point });
      return point;
    };
    const center: UV = [0, 0];
    for (const [j, p] of poly.entries()) {
      const q = poly[(j + 1) % poly.length];
      const corner = add(p);
      // The shell relaxes stacked corners by fractions of a millimetre.
      // Offer their construction points without changing any material pick.
      if (pivot && corner && Math.hypot(corner.x - pivot.x, corner.y - pivot.y) < 0.00035)
        for (const at of bisectFan(poly, j)) add(at, true);
      if (q) add([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
      center[0] += p[0] / poly.length;
      center[1] += p[1] / poly.length;
    }
    if (poly.length) add(center);
  }
  return result;
}

/** Prefer a visible construction point in a small CSS-pixel halo. The ray
 * itself may miss the sheet at the silhouette. Resolve ties towards the eye. */
export function snapFold(
  ray: Ray,
  targets: readonly FoldPoint[],
  scale: (point: Vector3) => number,
  visible: (point: Vector3) => boolean,
) {
  let best: FoldPoint | undefined;
  let distance = 12,
    depth = Infinity;
  for (const target of targets) {
    const p = target.point;
    const d = ray.distanceToPoint(p) * scale(p);
    const z = ray.origin.distanceToSquared(p);
    // Ray.distanceToPoint can differ by a few ulps at coincident centres.
    if (
      d > 12 ||
      d > distance + 1e-6 ||
      (Math.abs(d - distance) <= 1e-6 && z >= depth) ||
      !visible(p)
    )
      continue;
    best = target;
    depth = z;
    distance = d;
  }
  return best;
}

/** Resolve the working line in the current world XY projection, including
 * for an alignment between points on two different material faces. */
export function foldAxis(a: Vector3, b: Vector3, match: boolean) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0.0001) return null;
  const center = a.clone().lerp(b, 0.5);
  const direction = match ? new Vector3(-dy, dx, 0) : new Vector3(dx, dy, 0);
  direction.divideScalar(length);
  const normal = new Vector3(-direction.y, direction.x, 0);
  const side = (p: Vector3) => (p.x - center.x) * normal.x + (p.y - center.y) * normal.y;
  return { center, direction, normal, side };
}

/** Describe one guided edit. Seed points are explicit material hits, never
 * the layer currently being inspected with Next. */
export function makeTurn(
  line: readonly FoldPoint[],
  seeds: readonly FoldPoint[],
  degrees: number,
  scope: Turn['scope'],
  match: boolean,
  inside: boolean,
): Turn | null {
  const [a, b] = line;
  if (
    !a ||
    !b ||
    !Number.isFinite(degrees) ||
    Math.abs(degrees) * (Math.PI / 180) <= 1e-6 ||
    Math.abs(degrees) > 180
  )
    return null;
  const axis = foldAxis(a.point, b.point, match);
  if (!axis) return null;
  const sheet = scope === 'sheet';
  if (!sheet) {
    const seed = seeds[0];
    if (!seed || seeds.length > 8) return null;
    const side = Math.sign(axis.side(seed.point));
    if (!seeds.every((s) => side * axis.side(s.point) > 2e-7)) return null;
  }
  return {
    op: 'turn',
    a: [...a.at],
    b: [...b.at],
    points: sheet ? [] : seeds.map((s) => [...s.at]),
    scope,
    angle: degrees * (Math.PI / 180),
    ...(match ? { match: true } : {}),
    ...(!sheet && inside && Math.abs(degrees) === 180 ? { inside: true } : {}),
  };
}
