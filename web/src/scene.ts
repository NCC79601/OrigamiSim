import * as THREE from 'three';
import {
  crossesSheet,
  dragAngle,
  HEIGHT,
  MARKS,
  panelDistance,
  snapBoundary,
  WIDTH,
} from './geometry';
import { markerMaterial, Sheet } from './paper';
import type { Crease, Mesh, UV } from './protocol';

/** Gesture boundaries. Only commit and draw may append to the operation history. */
export interface SceneCallbacks {
  preview: (angle: number) => void;
  commit: (angle: number) => void;
  cancel: () => void;
  draw: (a: UV, b: UV) => void;
  hint: (message: string) => void;
  /** The latest mesh id submitted to WebGL, excluding camera-only redraws. */
  rendered?: (id: number) => void;
}

type Gesture = { id: number } & (
  | { type: 'orbit'; x: number; y: number }
  | { type: 'fold'; start: number; y: number; last: number }
  | { type: 'draw'; a: UV }
);

const center = new THREE.Vector3(WIDTH / 2, HEIGHT / 2, 0);
const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
const axisY = new THREE.Vector3(0, 1, 0);

/** Orthographic WebGL viewport for inspecting and manipulating a single A4 fold. */
export class PaperScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 3);
  private readonly raycaster = new THREE.Raycaster();
  private readonly sheet = new Sheet();
  private readonly line = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 12),
    new THREE.MeshBasicMaterial({ color: 0x255de5, depthTest: false, depthWrite: false }),
  );
  private readonly dotMaterial = markerMaterial(false);
  private readonly grip = new THREE.Sprite(markerMaterial(true));
  private readonly dots = Array.from(
    { length: MARKS.length + 2 },
    () => new THREE.Sprite(this.dotMaterial),
  );
  private readonly observer = new ResizeObserver(() => this.resize());
  private readonly events = new AbortController();
  private crease: Crease | null = null;
  private drawing = false;
  private gesture: Gesture | null = null;
  private endpoint: UV | null = null;
  private yaw = 0.105;
  private tilt = 0.43;
  private zoom = 1;
  private scale = 1;
  private frame = 0;
  private pendingId: number | null = null;
  private renderedId: number | null = null;

  /** Attach the viewport to an existing transparent, CSS-sized canvas. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: SceneCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    canvas.style.touchAction = 'none';
    canvas.style.filter =
      'drop-shadow(1px 3px 3px rgb(26 39 58 / 12%)) drop-shadow(6px 18px 19px rgb(26 39 58 / 14%))';
    this.line.renderOrder = 1;
    for (const dot of this.dots) dot.renderOrder = 2;
    this.grip.renderOrder = 3;
    this.world.add(this.sheet, this.line, ...this.dots, this.grip);
    const options = { signal: this.events.signal };
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerup', this.up, options);
    canvas.addEventListener('pointercancel', this.cancel, options);
    canvas.addEventListener('lostpointercapture', this.cancel, options);
    canvas.addEventListener('wheel', this.wheel, { ...options, passive: false });
    window.addEventListener('keydown', this.key, options);
    window.addEventListener('blur', this.cancel, options);
    this.observer.observe(canvas);
    this.resize();
  }

  /** Display one complete server snapshot with its paired crease state. */
  public show(mesh: Mesh, crease: Crease | null): void {
    this.crease = crease;
    this.sheet.update(mesh, crease);
    this.pendingId = mesh.id;
    this.invalidate();
  }

  /** Enable the boundary-to-boundary drawing aid on a flat sheet. */
  public setDrawMode(enabled: boolean): void {
    if (this.drawing === enabled) return;
    this.cancel();
    this.drawing = enabled;
    this.canvas.style.cursor = enabled ? 'crosshair' : 'grab';
    this.invalidate();
  }

  /** Restore the initial A4 framing without changing the model. */
  public resetCamera(): void {
    this.yaw = 0.105;
    this.tilt = 0.43;
    this.zoom = 1;
    this.view();
  }

  /** Release WebGL resources, pointer capture, and every DOM subscription. */
  public dispose(): void {
    this.events.abort();
    this.observer.disconnect();
    this.endGesture();
    cancelAnimationFrame(this.frame);
    for (const object of [this.sheet, this.line]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    for (const material of [this.grip.material, this.dotMaterial]) {
      material.map?.dispose();
      material.dispose();
    }
    this.renderer.dispose();
    this.canvas.style.removeProperty('touch-action');
    this.canvas.style.removeProperty('filter');
    this.canvas.style.removeProperty('cursor');
  }

  private resize() {
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.view();
  }

  private view() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.scale = this.zoom * Math.min((0.8 * h) / HEIGHT, (0.76 * w) / WIDTH);
    const c = this.camera;
    c.right = w / (2 * this.scale);
    c.left = -c.right;
    c.top = h / (2 * this.scale);
    c.bottom = -c.top;
    const sx = Math.sin(this.yaw),
      cx = Math.cos(this.yaw);
    const sy = Math.sin(this.tilt),
      cy = Math.cos(this.tilt);
    c.position.set(sx * sy, -cx * sy, cy).add(center);
    c.up.set(-sx * cy, cx * cy, sy);
    c.lookAt(center);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.invalidate();
  }

  // No idle loop. Coalesce redraws, never command or history events.
  private invalidate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.overlay();
      this.renderer.render(this.world, this.camera);
      const id = this.pendingId;
      this.pendingId = null;
      if (id !== null && id !== this.renderedId) {
        this.renderedId = id;
        this.callbacks.rendered?.(id);
      }
    });
  }

  private overlay() {
    const draft = this.gesture?.type === 'draw' ? this.gesture : null;
    const a = this.drawing ? draft?.a : this.crease?.a;
    const b = this.drawing ? this.endpoint : this.crease?.b;
    const points: UV[] = this.drawing ? [...MARKS] : [];
    const markers = points.length;
    if (a) points.push(a);
    if (b) points.push(b);
    this.dots.forEach((dot, i) => {
      const p = points[i];
      dot.visible = !!p;
      if (p) {
        dot.position.set(p[0], p[1], 0);
        dot.scale.setScalar((i < markers ? 8 : 12) / this.scale);
      }
    });
    this.grip.visible = !this.drawing && !!this.crease;
    this.line.visible = !!(a && b && crossesSheet(a, b));
    if (!this.line.visible || !a || !b) return;
    const segment = new THREE.Vector3(b[0] - a[0], b[1] - a[1], 0);
    this.line.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
    this.line.scale.set(1 / this.scale, segment.length(), 1 / this.scale);
    this.line.quaternion.setFromUnitVectors(axisY, segment.normalize());
    this.grip.position.copy(this.line.position);
    this.grip.scale.setScalar(32 / this.scale);
  }

  private ray(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      this.camera,
    );
    return this.raycaster.ray;
  }

  private boundary(e: PointerEvent, starting = false): UV | null {
    const hit = this.ray(e).intersectPlane(plane, new THREE.Vector3());
    if (!hit || Math.abs(this.raycaster.ray.direction.z) < 0.05) return null;
    const point = snapBoundary([hit.x, hit.y], Math.min(0.01, 13 / this.scale));
    if (starting && Math.hypot(hit.x - point[0], hit.y - point[1]) * this.scale > 28) return null;
    return point;
  }

  private onFlap(e: PointerEvent) {
    const crease = this.crease;
    if (!crease || !this.sheet.visible) return false;
    const ray = this.ray(e);
    const a = new THREE.Vector3(...crease.a, 0);
    const b = new THREE.Vector3(...crease.b, 0);
    if (
      ray.distanceSqToSegment(a, b) < (9 / this.scale) ** 2 ||
      ray.distanceToPoint(a.lerp(b, 0.5)) < 16 / this.scale
    )
      return true;
    const uv = this.raycaster.intersectObject(this.sheet, false)[0]?.uv;
    return !!uv && panelDistance(crease, [uv.x, uv.y]) > 0;
  }

  private down = (e: PointerEvent) => {
    if (this.gesture || !e.isPrimary || e.button !== 0) return;
    const id = e.pointerId;
    const a = this.drawing ? this.boundary(e, true) : null;
    if (a) {
      this.endpoint = a;
      this.gesture = { type: 'draw', id, a };
    } else if (!this.drawing && this.crease && this.onFlap(e)) {
      const start = this.crease.angle;
      this.gesture = { type: 'fold', id, start, last: start, y: e.clientY };
    } else {
      this.gesture = { type: 'orbit', id, x: e.clientX, y: e.clientY };
    }
    this.canvas.setPointerCapture(id);
    this.canvas.style.cursor = a ? 'crosshair' : 'grabbing';
    this.invalidate();
  };

  private move = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g) {
      if (!this.drawing) this.canvas.style.cursor = this.onFlap(e) ? 'ns-resize' : 'grab';
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.type === 'orbit') {
      this.yaw += (e.clientX - g.x) * 0.006;
      this.tilt += (e.clientY - g.y) * 0.006;
      g.x = e.clientX;
      g.y = e.clientY;
      this.view();
    } else if (g.type === 'draw') {
      this.endpoint = this.boundary(e);
      this.invalidate();
    } else {
      const angle = dragAngle(g.start, g.y - e.clientY, this.canvas.clientHeight);
      if (angle === g.last) return;
      g.last = angle;
      this.callbacks.preview(angle);
    }
  };

  private up = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    this.endGesture();
    if (g.type === 'fold') {
      const angle = dragAngle(g.start, g.y - e.clientY, this.canvas.clientHeight);
      if (angle !== g.start) this.callbacks.commit(angle);
      else if (g.last !== g.start) this.callbacks.cancel();
    } else if (g.type === 'draw') {
      const b = this.boundary(e);
      if (b && crossesSheet(g.a, b)) this.callbacks.draw(g.a, b);
      else this.callbacks.hint('Draw between two different edges of the sheet.');
    }
  };

  private endGesture() {
    const id = this.gesture?.id;
    this.gesture = null;
    this.endpoint = null;
    if (id !== undefined && this.canvas.hasPointerCapture(id))
      this.canvas.releasePointerCapture(id);
    this.canvas.style.cursor = this.drawing ? 'crosshair' : 'grab';
    this.invalidate();
  }

  private cancel = () => {
    this.cancelGesture();
  };

  /** Consume Undo when a pointer gesture is still active. No history operation is needed. */
  public cancelGesture(): boolean {
    if (!this.gesture) return false;
    const fold = this.gesture.type === 'fold';
    this.endGesture();
    if (fold) this.callbacks.cancel();
    return true;
  }

  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.cancel();
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.gesture) return;
    const delta = e.deltaY * (e.deltaMode === 0 ? 1 : 16);
    this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(-0.0015 * delta), 0.45, 4);
    this.view();
  };
}
