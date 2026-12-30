import { type Mesh, OrthographicCamera, Quaternion, Raycaster, Vector3 } from 'three';
import { HEIGHT, WIDTH } from './geometry';

const center = new Vector3(WIDTH / 2, HEIGHT / 2, 0);
const homeTilt = 0.43;
const home = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 0, 1), 0.105)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), homeTilt));
const radiansPerPixel = 0.006;

// Express the existing upward grab at the home view in camera coordinates.
// A rolled or inverted view can then use the same gesture without recovering yaw.
const lift = new Vector3(0, 0.3 * Math.cos(homeTilt), 1.25).applyAxisAngle(
  new Vector3(1, 0, 0),
  -homeTilt,
);

/** Orthographic orbit around the material center. Its local frame is the only rotation state. */
export class PaperCamera extends OrthographicCamera {
  private readonly axis = new Vector3();
  private readonly step = new Quaternion();
  private fit = 1;
  private readonly sight = new Raycaster();

  /** Frame the A4 sheet at a one-metre orbit radius with room for displaced corners. */
  constructor() {
    super(-1, 1, 1, -1, 0.5, 1.5);
    this.reset();
  }

  /** Number of CSS pixels per simulated metre in the current view plane. */
  get pixelsPerMeter() {
    return this.fit * this.zoom;
  }

  /** Preserve both magnification and orientation across resizes. */
  resize(width: number, height: number) {
    const w = Math.max(1, width),
      h = Math.max(1, height);
    this.fit = Math.min((0.8 * h) / HEIGHT, (0.76 * w) / WIDTH);
    this.right = w / (2 * this.fit);
    this.left = -this.right;
    this.top = h / (2 * this.fit);
    this.bottom = -this.top;
    this.updateProjectionMatrix();
  }

  /** Restore the initial A4 framing, including any accumulated roll. */
  reset() {
    this.zoom = 1;
    this.quaternion.copy(home);
    this.updateProjectionMatrix();
    this.place();
  }

  /** Orbit in local screen axes. Straight strokes compose to the same rotation at any event rate. */
  orbit(dx: number, dy: number) {
    const distance = Math.hypot(dx, dy);
    if (!distance) return;
    this.axis.set(dy, -dx, 0).divideScalar(distance);
    this.step.setFromAxisAngle(this.axis, distance * radiansPerPixel);
    this.quaternion.multiply(this.step).normalize();
    this.place();
  }

  private place() {
    this.position.set(0, 0, 1).applyQuaternion(this.quaternion).add(center);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.updateMatrixWorld();
  }

  /** Test a marker's centre against the actual surface. Ignore only the last
   * 0.05 mm so the triangle carrying the marker cannot hide its own handle. */
  sees(anchor: Vector3, surface: Mesh) {
    const { ray } = this.sight;
    this.getWorldDirection(ray.direction);
    const distance = ray.origin.subVectors(anchor, this.position).dot(ray.direction);
    ray.origin.copy(anchor).addScaledVector(ray.direction, -distance);
    this.sight.far = distance - 0.00005;
    return (
      distance >= this.near &&
      distance <= this.far &&
      this.sight.intersectObject(surface, false).length === 0
    );
  }

  /** Convert a wheel movement in CSS pixels to bounded optical zoom. */
  magnify(delta: number) {
    this.zoom = Math.max(0.45, Math.min(4, this.zoom * Math.exp(-0.0015 * delta)));
    this.updateProjectionMatrix();
  }

  /** Convert a screen drag to an absolute world offset in metres, bounded by the grip radius. */
  bendDelta(right: number, upward: number): [number, number, number] {
    const offset = new Vector3(right, upward * lift.y, upward * lift.z).applyQuaternion(
      this.quaternion,
    );
    offset.multiplyScalar(
      Math.min(1 / this.pixelsPerMeter, (0.06 - Number.EPSILON) / offset.length()),
    );
    return [offset.x, offset.y, offset.z];
  }
}
