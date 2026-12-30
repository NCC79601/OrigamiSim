import { type Ray, Raycaster, Vector2, Vector3 } from 'three';
import type { PaperCamera } from './camera';
import { edgeKey } from './geometry';
import { LayerPick } from './layer-pick';
import type { EdgeGrip, Mesh, UV } from './protocol';

type Segment = { a: number; b: number; normal: Vector3; angle: number | null };
const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
/** Recover the exterior and measured bends from this mesh only. */
export class Rim {
  /** Folds whose incident normals face opposite hemispheres. */
  readonly sharpEdges: number[] = [];
  private surface?: LayerPick;
  private segments: Segment[] = [];
  private vertices: Vector3[] = [];
  /** Build a small display-only edge index for a single snapshot. */
  constructor(
    private mesh: Mesh,
    private size: UV,
  ) {
    const { positions, indices } = mesh;
    for (let i = 0; i < positions.length; i += 3)
      this.vertices.push(new Vector3().fromArray(positions, i));
    const map = new Map<number, Segment>();
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] ?? 0,
        b = indices[i + 1] ?? 0,
        c = indices[i + 2] ?? 0;
      const x = this.vertices[a],
        y = this.vertices[b],
        z = this.vertices[c];
      if (!x || !y || !z) continue;
      const normal = y.clone().sub(x).cross(z.clone().sub(x)).normalize();
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        const key = edgeKey(u, v, this.vertices.length),
          old = map.get(key);
        if (old) {
          old.angle = old.normal.angleTo(normal);
          if (old.angle > Math.PI / 2) this.sharpEdges.push(key);
        } else map.set(key, { a: u, b: v, normal, angle: null });
      }
    }
    this.segments = [...map.values()].filter((s) => s.angle === null || s.angle >= Math.PI / 10);
  }
  private uv(index: number): UV {
    const { uvs } = this.mesh;
    return [clamp(uvs[2 * index] ?? 0, this.size[0]), clamp(uvs[2 * index + 1] ?? 0, this.size[1])];
  }
  /** Resolve both occlusion and the fallback surface hit against the same
   * frozen snapshot as the bend. Pressure previews can move both layers. */
  brush(ray: Ray, camera: PaperCamera, near?: UV) {
    const [w, h] = this.size;
    this.surface ??= new LayerPick(this.mesh, [
      [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ],
    ]);
    const surface = this.surface;
    const caster = new Raycaster();
    const visible = (p: Vector3) => {
      const ndc = p.clone().project(camera.active);
      if (Math.abs(ndc.z) > 1) return false;
      caster.setFromCamera(new Vector2(ndc.x, ndc.y), camera.active);
      const first = surface.hits(caster.ray)[0];
      const eye = caster.ray.origin;
      return !first || first.point.distanceTo(eye) >= p.distanceTo(eye) - 0.00005;
    };
    return (
      this.hit(ray, 17 / camera.pixelsPerMeter, true, visible, near) ??
      surface.hits(ray)[0]?.at ??
      null
    );
  }
  /** Locate a boundary or an actual bend, including a small screen-space miss. */
  hit(ray: Ray, tol: number, bend: boolean, visible: (p: Vector3) => boolean, near?: UV) {
    let best = Infinity,
      hit: UV | null = null;
    const p = new Vector3();
    for (const { a, b, angle } of this.segments) {
      if ((angle !== null) !== bend) continue;
      const x = this.vertices[a],
        y = this.vertices[b];
      if (!x || !y) continue;
      const distance = ray.distanceSqToSegment(x, y, undefined, p);
      if (distance > tol * tol || !visible(p)) continue;
      const u = this.uv(a),
        v = this.uv(b),
        t = clamp(x.distanceTo(p) / Math.max(1e-9, x.distanceTo(y)), 1);
      const at: UV = [u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1])];
      const score =
        distance + (near ? 0.01 * ((at[0] - near[0]) ** 2 + (at[1] - near[1]) ** 2) : 0);
      if (score < best) {
        best = score;
        hit = at;
      }
    }
    return hit;
  }
}
/** Choose the opposite boundary from the hit. Corners stay free for point lifting. */
export function grip(at: UV | null, size: UV): EdgeGrip | null {
  if (!at) return null;
  for (const axis of [0, 1] as const) {
    const along = axis === 1 ? 0 : 1;
    const start = at[axis] < size[axis] / 2 ? 0 : size[axis];
    if (Math.abs(at[axis] - start) > 1e-6 || Math.min(at[along], size[along] - at[along]) < 0.012)
      continue;
    const origin: UV = [...at],
      target: UV = [...at];
    origin[axis] = start;
    target[axis] = size[axis] - start;
    return { op: 'edge', at: origin, target, progress: 0, alternating: true };
  }
  return null;
}
/** Endpoints of a rectangular side containing a material sample. */
export function side(at: UV, size: UV): [UV, UV] {
  return at[0] === 0 || at[0] === size[0]
    ? [
        [at[0], 0],
        [at[0], size[1]],
      ]
    : [
        [0, at[1]],
        [size[0], at[1]],
      ];
}
/** Invert the hand's smooth approach so the projection follows either drag direction. */
export function reach(dx: number, dy: number, axis: UV) {
  const length = Math.hypot(...axis);
  if (length < 8) return 0;
  const t = clamp((dx * axis[0] + dy * axis[1]) / (length * length), 1);
  if (t >= 1 - Math.min(0.09, 18 / length)) return 1;
  return (0.8 * Math.acos(1 - 2 * t)) / Math.PI;
}

/** The connected material stroke under a brush. Missed rays, or abrupt
 * jumps to a different layer, stop the stroke until the tip returns. */
export class BrushPath {
  /** Connected samples in metres, ready for a sweep operation. */
  readonly path: UV[];
  private interrupted = false;

  /** Begin at an actual paper hit. */
  constructor(at: UV) {
    this.path = [at];
  }

  /** Add a material hit, given screen travel in metres from the last
   * accepted sample. Returns false for gaps, duplicates and overflow. */
  add(at: UV | null, travel: number) {
    const prev = this.path.at(-1);
    if (!prev || this.path.length >= 600) return false;
    if (!at) {
      this.interrupted = true;
      return false;
    }
    const distance = Math.hypot(at[0] - prev[0], at[1] - prev[1]);
    if (distance > (this.interrupted ? 0.005 : Math.max(0.012, 2 * travel))) {
      this.interrupted = true;
      return false;
    }
    this.interrupted = false;
    if (distance <= 0.001) return false;
    this.path.push(at);
    return true;
  }
}
