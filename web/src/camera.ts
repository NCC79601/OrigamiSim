import {
  type Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  type Ray,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import { HEIGHT, WIDTH } from './geometry';

const homeTilt = 0.43;
const home = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 0, 1), 0.105)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), homeTilt));
const radiansPerPixel = 0.006;
const perspectiveRadius = 0.48;

/** Standard views named from the front of an unfolded sheet. */
export type AxisView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

/** A shared orbit, image offset and zoom for the parallel and perspective views.
 * Use active when rendering or raycasting. The inherited camera is the parallel lens.
 */
export class PaperCamera extends OrthographicCamera {
  private readonly center = new Vector3(WIDTH / 2, HEIGHT / 2, 0);
  private readonly canvasSize = new Vector2(1, 1);
  private readonly lens = new PerspectiveCamera(42, 1, 0.05, 1.05);
  private usePerspective = false;
  private readonly axis = new Vector3();
  private readonly step = new Quaternion();
  private fit = 1;
  private readonly sight = new Raycaster();
  // Panning moves the view in camera coordinates. Orbit still turns about
  // the paper centre, even when that centre is no longer under the crosshair.
  private readonly shift = new Vector2();
  private readonly follow = new Vector2();

  /** Frame the A4 sheet with the parallel lens and the original orientation. */
  constructor() {
    super(-1, 1, 1, -1, 0.5, 1.5);
    this.reset();
  }

  /** Current lens with synchronized world and projection matrices. */
  get active(): OrthographicCamera | PerspectiveCamera {
    return this.usePerspective ? this.lens : this;
  }

  /** Whether the active lens uses perspective division. */
  get perspective() {
    return this.usePerspective;
  }

  /** Switch projection while preserving the scale and location of the centre plane. */
  setPerspective(enabled: boolean) {
    this.automatic = false;
    this.usePerspective = enabled;
  }

  /** Number of CSS pixels per simulated metre at the orbit centre. */
  get pixelsPerMeter() {
    return this.fit * this.zoom;
  }

  /** Number of CSS pixels per metre on the camera-facing plane through point. */
  scaleAt(point: Vector3) {
    if (!this.perspective) return this.pixelsPerMeter;
    const depth = -point.clone().applyMatrix4(this.lens.matrixWorldInverse).z;
    return (this.pixelsPerMeter * perspectiveRadius) / Math.max(depth, this.lens.near);
  }

  /** Fit a new paper size in metres. Keep the lens and viewing direction.
   * Repeat snapshots of the same size must preserve pan and zoom.
   */
  setPaper(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new RangeError('Paper dimensions must be positive and finite');
    }
    if (Math.abs(width - 2 * this.center.x) < 5e-8 && Math.abs(height - 2 * this.center.y) < 5e-8)
      return;
    this.center.set(width / 2, height / 2, 0);
    this.zoom = 1;
    this.shift.set(0, 0);
    this.follow.set(0, 0);
    this.resize(this.canvasSize.x, this.canvasSize.y);
    this.place();
  }

  /** Preserve magnification and orientation when resizing the canvas. */
  resize(width: number, height: number) {
    const w = Math.max(1, width),
      h = Math.max(1, height);
    this.canvasSize.set(w, h);
    // Leave a pointer-width margin around the marked corners on phones.
    const usable = w < 520 ? Math.min(0.76 * w, Math.max(0.48 * w, (w - 122) / 1.15)) : 0.76 * w;
    // Keep both tips reachable below the toolbar and above the compass
    // on short windows. Always leave some paper visible in a split pane.
    const available = Math.min(0.8 * h, Math.max(0.48 * h, h - 140));
    this.fit = Math.min(available / (2 * this.center.y), usable / (2 * this.center.x));
    this.right = w / (2 * this.fit);
    this.left = -this.right;
    this.top = h / (2 * this.fit);
    this.bottom = -this.top;
    this.lens.aspect = w / h;
    this.lens.fov = (2 * Math.atan(this.top / perspectiveRadius) * 180) / Math.PI;
    this.updateLenses();
  }

  private updateLenses() {
    this.updateProjectionMatrix();
    this.lens.zoom = this.zoom;
    this.lens.updateProjectionMatrix();
  }

  // A model stood on edge needs an orbit centre on the folded paper.
  // Keep a manually chosen view untouched when the document changes.
  private modelCenter: Vector3 | null = null;
  private automatic = true;

  /** Frame a turned sheet from an oblique angle and restore the editing view on return. */
  frameModel(positions: Float32Array, standing: boolean) {
    if (!standing) {
      if (this.modelCenter && this.automatic) this.reset();
      else if (this.modelCenter) {
        this.modelCenter = null;
        this.place();
      }
      return;
    }
    if (!this.automatic || !positions.length) return;
    this.shift.set(0, 0);
    this.follow.set(0, 0);
    this.quaternion
      .setFromAxisAngle(this.axis.set(0, 0, 1), -0.28)
      .multiply(this.step.setFromAxisAngle(this.axis.set(1, 0, 0), 1.11));
    const inverse = this.quaternion.clone().invert();
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    const point = new Vector3();
    for (let i = 0; i < positions.length; i += 3) {
      point.fromArray(positions, i).applyQuaternion(inverse);
      min.min(point);
      max.max(point);
    }
    this.modelCenter = min.clone().lerp(max, 0.5).applyQuaternion(this.quaternion);
    const size = max.sub(min);
    const { x, y } = this.canvasSize;
    this.zoom = Math.min(
      2.5,
      Math.max(0.45, Math.min((x * 0.64) / size.x, (y * 0.61) / size.y) / this.fit),
    );
    this.updateLenses();
    this.place();
  }

  /** Save a manually composed view independently of solver history. */
  snapshot() {
    if (this.automatic) return undefined;
    return {
      rotation: this.quaternion.toArray(),
      pivot: this.modelCenter?.toArray() ?? null,
      shift: this.shift.toArray(),
      zoom: this.zoom,
      perspective: this.usePerspective,
    };
  }

  /** Restore a file view atomically. Bad metadata leaves the camera untouched. */
  restore(value: unknown) {
    if (!value || typeof value !== 'object') return false;
    const { rotation, pivot, shift, zoom, perspective } = value as Record<string, unknown>;
    const vector = (v: unknown, n: number): v is number[] =>
      Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 2);
    if (
      !vector(rotation, 4) ||
      Math.abs(Math.hypot(...rotation) - 1) > 1e-6 ||
      !(pivot === null || vector(pivot, 3)) ||
      !vector(shift, 2) ||
      typeof zoom !== 'number' ||
      !(zoom >= 0.45 && zoom <= 4) ||
      typeof perspective !== 'boolean'
    )
      return false;
    this.automatic = false;
    this.modelCenter = pivot === null ? null : new Vector3().fromArray(pivot);
    this.follow.set(0, 0);
    this.shift.fromArray(shift);
    this.quaternion.fromArray(rotation).normalize();
    this.usePerspective = perspective;
    this.zoom = zoom;
    this.updateLenses();
    this.place();
    return true;
  }

  /** Restore the current sheet’s initial framing, projection and orientation. */
  reset() {
    this.modelCenter = null;
    this.automatic = true;
    this.usePerspective = false;
    this.shift.set(0, 0);
    this.follow.set(0, 0);
    this.zoom = 1;
    this.quaternion.copy(home);
    this.updateLenses();
    this.place();
  }

  /** Centre the sheet and look along a world axis, keeping the current zoom. */
  align(view: AxisView) {
    this.automatic = false;
    const xTurn = view === 'top' || view === 'bottom';
    const axis = this.axis.set(xTurn ? 1 : 0, xTurn ? 0 : 1, 0);
    const quarterTurns = { front: 0, back: 2, left: -1, right: 1, top: -1, bottom: 1 };
    this.quaternion.setFromAxisAngle(axis, (quarterTurns[view] * Math.PI) / 2);
    this.shift.set(0, 0);
    this.follow.set(0, 0);
    this.place();
  }

  /** Orbit in local axes from a drag in CSS pixels, positive right and down. */
  orbit(dx: number, dy: number) {
    const distance = Math.hypot(dx, dy);
    if (!distance) return;
    this.automatic = false;
    // The camera moves opposite the visible near side of the sheet.
    this.axis.set(-dy, -dx, 0).divideScalar(distance);
    this.step.setFromAxisAngle(this.axis, distance * radiansPerPixel);
    this.quaternion.multiply(this.step).normalize();
    this.place();
  }

  /** Move the image by CSS pixels, positive right and down. */
  pan(dx: number, dy: number) {
    this.automatic = false;
    this.shift.x -= dx / this.pixelsPerMeter;
    this.shift.y += dy / this.pixelsPerMeter;
    this.place();
  }

  /** Keep newly seated edges clear of the controls in the untouched home view.
   * Stop following as soon as the user takes control of the camera. */
  protectEdges(positions: Float32Array) {
    if (
      this.perspective ||
      this.zoom !== 1 ||
      !this.quaternion.equals(home) ||
      !this.shift.equals(this.follow) ||
      !positions.length
    )
      return;
    const low = new Vector2(Infinity, Infinity);
    const high = new Vector2(-Infinity, -Infinity);
    const p = new Vector3();
    for (let i = 0; i < positions.length; i += 3) {
      p.fromArray(positions, i).project(this);
      const x = (p.x * this.canvasSize.x) / 2 + this.follow.x * this.fit;
      const y = (p.y * this.canvasSize.y) / 2 + this.follow.y * this.fit;
      low.x = Math.min(low.x, x);
      low.y = Math.min(low.y, y);
      high.x = Math.max(high.x, x);
      high.y = Math.max(high.y, y);
    }
    const clearance = (min: number, max: number, size: number) => {
      const span = Math.max(size * 0.32, size / 2 - 68);
      if (max - min > 2 * span || Math.max(max, -min) <= size / 2 - 48) return 0;
      return Math.min(min + span, Math.max(0, max - span));
    };
    this.follow
      .set(clearance(low.x, high.x, this.canvasSize.x), clearance(low.y, high.y, this.canvasSize.y))
      .divideScalar(this.fit);
    this.shift.copy(this.follow);
    this.place();
  }

  private place() {
    const { x, y } = this.shift;
    this.position
      .set(x, y, 1)
      .applyQuaternion(this.quaternion)
      .add(this.modelCenter ?? this.center);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.updateMatrixWorld();
    this.lens.position
      .set(x, y, perspectiveRadius)
      .applyQuaternion(this.quaternion)
      .add(this.modelCenter ?? this.center);
    this.lens.quaternion.copy(this.quaternion);
    this.lens.up.copy(this.up);
    this.lens.updateMatrixWorld();
  }

  /** Distance from a pointer ray in CSS pixels, projected at the hit depth.
   * The optional scratch vector avoids allocations during a vertex scan. */
  screenDistance(ray: Ray, point: Vector3, scratch = new Vector3()) {
    const normal = this.axis.set(0, 0, 1).applyQuaternion(this.quaternion);
    const depth = scratch.subVectors(this.active.position, point).dot(normal);
    if (depth < this.active.near || depth > this.active.far) return Infinity;
    const t = scratch.subVectors(point, ray.origin).dot(normal) / ray.direction.dot(normal);
    if (!(t >= 0)) return Infinity;
    const scale = this.pixelsPerMeter * (this.perspective ? perspectiveRadius / depth : 1);
    return ray.at(t, scratch).distanceTo(point) * scale;
  }

  /** Test marker visibility through the same lens as the sheet. Ignore the
   * last 0.05 mm so the carrying triangle cannot hide its own marker. */
  sees(anchor: Vector3, surface: Mesh) {
    const camera = this.active;
    const ndc = anchor.clone().project(camera);
    if (Math.abs(ndc.z) > 1) return false;
    this.sight.setFromCamera(new Vector2(ndc.x, ndc.y), camera);
    const { ray } = this.sight;
    const axial = -anchor.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const distance = anchor.distanceTo(ray.origin);
    this.sight.near = (camera.near * distance) / axial;
    this.sight.far = distance - 0.00005;
    return this.sight.intersectObject(surface, false).length === 0;
  }

  /** Zoom optically, keeping an optional world point fixed under the pointer. */
  magnify(delta: number, focus?: Vector3) {
    this.automatic = false;
    const old = this.zoom;
    this.zoom = Math.max(0.45, Math.min(4, old * Math.exp(-0.0015 * delta)));
    if (focus) {
      const p = focus.clone().applyMatrix4(this.active.matrixWorldInverse);
      const fraction = 1 - old / this.zoom;
      this.shift.x += p.x * fraction;
      this.shift.y += p.y * fraction;
      this.place();
    }
    this.updateLenses();
  }

  /** Unproject an absolute drag from the original world hit. Right and upward are CSS
   * pixels. Depth is in metres toward the camera. The returned world offset in metres
   * is unclamped so the caller can apply the solver's displacement limit once. */
  planeDelta(right: number, upward: number, anchor: Vector3, depth = 0): [number, number, number] {
    const local = anchor.clone().applyMatrix4(this.active.matrixWorldInverse);
    const fraction = this.perspective ? depth / -local.z : 0;
    const meters = (1 - fraction) / this.scaleAt(anchor);
    return new Vector3(
      right * meters - local.x * fraction,
      upward * meters - local.y * fraction,
      depth,
    )
      .applyQuaternion(this.quaternion)
      .toArray();
  }

  /** Slide the grip along its viewing ray to provide finger clearance above
   * the work surface. The projected target remains under the pointer. The
   * wheel offsets this starting depth. No material crease enters this map. */
  pullDelta(right: number, upward: number, anchor: Vector3, depth: number, lift: boolean) {
    const flat = new Vector3(...this.planeDelta(right, upward, anchor));
    const ray = new Vector3(...this.planeDelta(right, upward, anchor, 1)).sub(flat);
    if (lift && ray.z > 0.35) {
      const height = Math.min(0.04, 0.72 * flat.length());
      depth += Math.max(0, (height - anchor.z - flat.z) / ray.z);
    }
    return flat.addScaledVector(ray, depth).clampLength(0, 0.4).toArray();
  }

  /** Position a held fingertip. Without an initial lift, drag at the
   * acquired height, with depth adjustment along the viewing ray. Near
   * edge-on views the screen plane itself provides direct height control. */
  handDelta(right: number, upward: number, anchor: Vector3, depth: number, lift: boolean) {
    if (lift) return this.pullDelta(right, upward, anchor, depth, true);
    const flat = new Vector3(...this.planeDelta(right, upward, anchor));
    const ray = new Vector3(...this.planeDelta(right, upward, anchor, 1)).sub(flat);
    if (Math.abs(ray.z) > 0.35) depth -= flat.z / ray.z;
    return flat.addScaledVector(ray, depth).clampLength(0, 0.4).toArray();
  }

  /** Convert a screen drag to an absolute world offset in metres, bounded by the grip radius. */
  bendDelta(
    right: number,
    upward: number,
    anchor = this.center,
    depth = 0,
  ): [number, number, number] {
    return new Vector3(...this.planeDelta(right, upward, anchor, depth))
      .clampLength(0, 0.06 - Number.EPSILON)
      .toArray();
  }
}
