import { type Ray, type Scene, Sprite, Vector3 } from 'three';
import type { PaperCamera } from './camera';
import { markerMaterial } from './paper';
import type { PointGrip, UV } from './protocol';

// Measure on the image plane at p's camera depth. In perspective the shortest
// distance to the ray would make off-centre snap zones progressively larger.
function pixels(p: Vector3, ray: Ray, camera: PaperCamera) {
  const normal = camera.active.getWorldDirection(new Vector3());
  const t = p.clone().sub(ray.origin).dot(normal) / ray.direction.dot(normal);
  return t < 0 ? Infinity : ray.at(t, new Vector3()).distanceTo(p) * camera.scaleAt(p);
}

// The hand travels above the table before the last part of the gesture
// lowers the platen. These parameters describe the pointer cue only.
const travel = 0.8;
const lift = 0.475;
const gap = (a: UV, b: UV) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Screen-space pickup and registration on a spread sheet. Keep the same
 * instance throughout a drag, even as previews replace the deformed mesh. */
export class TableTargets {
  private readonly corners: UV[];
  /** Exact material landmarks, independent of any simulation subdivision. */
  readonly points: UV[];

  /** Dimensions in metres and which side of the sheet faces upwards. */
  constructor(
    private readonly size: UV,
    private readonly back: boolean,
  ) {
    const [w, h] = size;
    this.corners = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
    this.points = [...this.corners, [w / 2, 0], [w / 2, h], [0, h / 2], [w, h / 2]];
  }

  /** Place a material registration on the table, including after a flip. */
  world([u, v]: UV) {
    return new Vector3(this.back ? this.size[0] - u : u, v, 0);
  }

  /** Grasp an unrestrained corner within a small CSS-pixel radius. */
  corner(ray: Ray, camera: PaperCamera, fixed: readonly UV[]) {
    if (Math.abs(ray.direction.z) < 0.08) return null;
    let best = 18,
      hit: UV | null = null;
    for (const at of this.corners) {
      const d = pixels(this.world(at), ray, camera);
      if (d < best && !fixed.some((pin) => gap(pin, at) < 5e-8)) {
        best = d;
        hit = at;
      }
    }
    return hit;
  }

  /** Approximate the fingertip while a solver preview is in flight.
   * The other end of the visible spring follows the actual mesh corner. */
  fingertip({ at, target, progress }: PointGrip) {
    const t = Math.PI * Math.min(1, progress / travel);
    const p = this.world(at).lerp(this.world(target), (1 - Math.cos(t)) / 2);
    p.z = lift * gap(at, target) * Math.sin(t);
    return p;
  }

  private material(ray: Ray, height: number): UV {
    const p = ray.at((height - ray.origin.z) / ray.direction.z, new Vector3());
    return [this.back ? this.size[0] - p.x : p.x, p.y];
  }

  /** Choose a new provisional hand target on each move. A small hysteresis
   * band keeps a registered point steady without locking the drag axis. */
  move(
    at: UV,
    ray: Ray,
    camera: PaperCamera,
    previous: UV | null,
    final: boolean,
  ): PointGrip | null {
    if (Math.abs(ray.direction.z) < 0.08) return null;
    const [x, y] = this.material(ray, 0);
    const landing: UV = [
      Math.min(this.size[0], Math.max(0, x)),
      Math.min(this.size[1], Math.max(0, y)),
    ];
    const distance = gap(at, landing);
    if (distance < (final ? 0.04 : 0.008) || pixels(this.world(at), ray, camera) < 4) return null;

    let snap: UV | null = null,
      best = 19;
    for (const p of this.points) {
      if (gap(at, p) < 1e-8) continue;
      const d = pixels(this.world(p), ray, camera);
      if (previous && gap(p, previous) < 1e-8 && d < 27) {
        snap = p;
        break;
      }
      if (d < best) {
        snap = p;
        best = d;
      }
    }
    if (snap || final) return { op: 'point', at, target: snap ?? landing, progress: 1 };

    // Invert the hand's lift arc only. For in-plane travel d and trial
    // span L, z² = 0.95² d(L-d). Intersect the viewing ray at z, lowering
    // the hand near the boundary to keep the trial target on the paper.
    let low = 0,
      high = Math.min(0.033, 0.65 * distance);
    let trial: PointGrip = { op: 'point', at, target: landing, progress: travel };
    for (let i = 0; i < 9; i++) {
      const h = i === 0 ? high : (low + high) / 2;
      const q = this.material(ray, h);
      const d = gap(at, q);
      const ratio = 1 + (h / (2 * lift * Math.max(1e-9, d))) ** 2;
      const target: UV = [at[0] + (q[0] - at[0]) * ratio, at[1] + (q[1] - at[1]) * ratio];
      if (d > 1e-6 && target.every((v, axis) => v >= 0 && v <= (this.size[axis] ?? 0))) {
        trial = {
          op: 'point',
          at,
          target,
          progress: (travel * Math.acos(1 - 2 / ratio)) / Math.PI,
        };
        if (!i) break;
        low = h;
      } else high = h;
    }
    return trial;
  }
}

/** Compact registration dots, drawn only while hovering or carrying a corner. */
export class PointGuides {
  private readonly green = markerMaterial(true, '#137968');
  private readonly blue = markerMaterial(false);
  private readonly dots: Sprite[] = [];

  /** Attach reusable point markers to the viewport. */
  constructor(
    private readonly scene: Scene,
    private readonly camera: PaperCamera,
  ) {}

  /** Reset the markers before a redraw. */
  clear() {
    for (const dot of this.dots) dot.visible = false;
  }

  /** Show the actual lifted corner and optional table registrations. */
  show(origin: Vector3, table?: TableTargets, at?: UV, snap?: UV) {
    let index = 0;
    const dot = (p: Vector3, size: number, hand: boolean) => {
      const material = hand ? this.green : this.blue;
      let sprite = this.dots[index++];
      if (!sprite) {
        sprite = new Sprite(material);
        this.scene.add(sprite);
        this.dots.push(sprite);
      }
      sprite.material = material;
      sprite.renderOrder = hand ? 9 : 8;
      sprite.position.copy(p);
      sprite.scale.setScalar(size / this.camera.scaleAt(p));
      sprite.visible = true;
    };
    dot(origin, snap ? 16 : 21, true);
    if (!table || !at) return;
    for (const p of table.points) {
      if (gap(p, at) < 1e-8) continue;
      dot(table.world(p), snap && gap(p, snap) < 1e-8 ? 29 : 11, false);
    }
  }

  /** Detach sprites and release their shared textures. */
  dispose() {
    for (const s of this.dots) s.removeFromParent();
    for (const material of [this.green, this.blue]) {
      material.map?.dispose();
      material.dispose();
    }
  }
}
