import { type Ray, Raycaster, Vector2, Vector3 } from 'three';
import type { PaperCamera } from './camera';
import { edgeKey } from './geometry';
import { LayerPick } from './layer-pick';
import type { EdgeGrip, Mesh, Sweep, UV } from './protocol';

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
  /** A shortcut may trace only one unambiguous chain of measured hinges.
   * A junction, a loop or several disconnected ridges require a local pick. */
  fullBend(): UV[] | null {
    const links = new Map<number, number[]>();
    for (const { a, b, angle } of this.segments) {
      if (angle === null || angle <= Math.PI / 2) continue;
      for (const [i, j] of [
        [a, b],
        [b, a],
      ] as const) {
        const adjacent = links.get(i) ?? [];
        if (adjacent.length >= 2) return null;
        adjacent.push(j);
        links.set(i, adjacent);
      }
    }
    const ends = [...links.keys()].filter((i) => links.get(i)?.length === 1);
    if (ends.length !== 2) return null;
    const path: UV[] = [];
    let here = ends[0],
      previous: number | undefined;
    while (here !== undefined) {
      path.push(this.uv(here));
      const next: number | undefined = links.get(here)?.find((i) => i !== previous);
      previous = here;
      here = next;
    }
    return path.length === links.size ? path : null;
  }

  /** Resolve both occlusion and the fallback surface hit against the same
   * frozen snapshot as the bend. Pressure previews can move both layers. */
  private surfacePick(camera: PaperCamera) {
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
    return { surface, visible };
  }
  /** A held sheet stays under the hand. Capture its actual sharp fold
   * across the brush radius, with extra room once a pass has started. */
  snap(ray: Ray, camera: PaperCamera, near?: UV) {
    const { visible } = this.surfacePick(camera);
    const pixels = Math.min(64, Math.max(26, 0.021 * camera.pixelsPerMeter));
    return this.closest(
      ray,
      (pixels * (near ? 1.35 : 1)) / camera.pixelsPerMeter,
      true,
      visible,
      near,
      true,
    );
  }
  /** Follow the visible paper when the user is sculpting without a grip. */
  brush(ray: Ray, camera: PaperCamera, near?: UV) {
    const { surface, visible } = this.surfacePick(camera);
    return (
      this.hit(ray, 17 / camera.pixelsPerMeter, true, visible, near) ??
      surface.hits(ray)[0]?.at ??
      null
    );
  }
  /** Locate a boundary or an actual bend, including a small screen-space miss. */
  hit(ray: Ray, tol: number, bend: boolean, visible: (p: Vector3) => boolean, near?: UV) {
    return this.closest(ray, tol, bend, visible, near, false)?.at ?? null;
  }
  private closest(
    ray: Ray,
    tol: number,
    bend: boolean,
    visible: (p: Vector3) => boolean,
    near: UV | undefined,
    sharp: boolean,
  ) {
    let best = Infinity,
      hit: { at: UV; point: Vector3 } | null = null;
    const p = new Vector3();
    for (const { a, b, angle } of this.segments) {
      if ((angle !== null) !== bend || (sharp && (angle ?? 0) <= Math.PI / 2)) continue;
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
        hit = { at, point: p.clone() };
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

/** Material samples under a brush. A held stroke can re-enter the fold
 * farther along without creating pressure across the intervening gap. */
export class BrushPath {
  /** Samples in metres, ready for a sweep operation. */
  readonly path: UV[];
  /** Starts of disconnected runs on a held bend. */
  readonly breaks: number[] = [];
  private interrupted = false;

  /** A gesture may enter the bend after the pointer goes down. */
  constructor(
    at: UV | null,
    readonly held = false,
  ) {
    this.path = at ? [at] : [];
  }

  /** Add a material hit given screen travel in metres since the last sample. */
  add(at: UV | null, travel: number) {
    if (this.path.length >= 600) return false;
    if (!at) {
      this.interrupted = true;
      return false;
    }
    const prev = this.path.at(-1);
    if (prev) {
      const distance = Math.hypot(at[0] - prev[0], at[1] - prev[1]);
      if (distance > (this.interrupted ? 0.005 : Math.max(0.012, 2 * travel))) {
        if (!this.held) {
          this.interrupted = true;
          return false;
        }
        this.breaks.push(this.path.length);
      }
      if (distance <= 0.001) {
        this.interrupted = false;
        return false;
      }
    }
    this.interrupted = false;
    this.path.push(at);
    return true;
  }

  /** A preview never drops the grip. Julia checks measured coverage at release. */
  sweep(release: boolean): Sweep {
    return {
      op: 'sweep',
      path: [...this.path],
      directional: true,
      refine: true,
      ...(this.breaks.length ? { breaks: [...this.breaks] } : {}),
      ...(this.held && release ? { autoRelease: true } : { release }),
    };
  }
}
