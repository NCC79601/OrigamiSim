import * as THREE from 'three';
import { PaperCamera } from './camera';
import { PaperDepth } from './depth';
import {
  crossesSheet,
  dragAngle,
  HEIGHT,
  MARKS,
  nearestVertex,
  panelDistance,
  snapBoundary,
  WIDTH,
} from './geometry';
import { flapTrack, tuckProgress } from './handfold';
import { PaperHandles } from './handles';
import { LayerEditor } from './layer-editor';
import { ViewNavigation } from './navigation';
import { markerMaterial, Sheet } from './paper';
import { endpointHeight, placeGrip, projectedEdge } from './patternGeometry';
import type { Crease, Layout, Mesh, Op, UV } from './protocol';
import { type Score, scoreAnchors, snappedStroke } from './scoring';

/** Gesture callbacks with material coordinates and world displacements in metres. */
export interface SceneCallbacks {
  preview: (angle: number) => void;
  commit: (angle: number) => void;
  layoutPreview: (right: number) => void;
  layoutCommit: (right: number) => void;
  cancel: () => void;
  pin: (at: UV, index: number) => void;
  tuck: (progress: number, commit: boolean) => void;
  bendStart: (at: UV) => void;
  bendMove: (delta: [number, number, number]) => void;
  bendEnd: () => void;
  draw: (a: UV, b: UV) => void;
  mark: (op: Extract<Op, { op: 'mark' }>) => void;
  selected: () => void;
  hint: (message: string) => void;
  /** The latest mesh id submitted to WebGL, excluding camera-only redraws. */
  rendered?: (id: number) => void;
}

type Gesture = { id: number } & (
  | { type: 'orbit'; x: number; y: number; pan: boolean }
  | {
      type: 'fold';
      start: number;
      x: number;
      y: number;
      last: number;
      track: ReturnType<typeof flapTrack> | null;
    }
  | {
      type: 'tuck';
      start: number;
      last: number;
      x: number;
      y: number;
      axis: THREE.Vector2;
      wing: boolean;
    }
  | { type: 'guide'; x: number; y: number }
  | { type: 'draw'; a: UV }
  | {
      type: 'layout';
      x: number;
      y: number;
      start: number;
      axis: THREE.Vector2;
      last: number | null;
    }
  | {
      type: 'bend';
      x: number;
      y: number;
      at: UV;
      active: boolean;
      origin: THREE.Vector3;
      depth: number;
      target?: THREE.Vector3;
    }
);

const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
const axisY = new THREE.Vector3(0, 1, 0);

/** WebGL viewport for inspecting and manipulating the A4 sheet. */
export class PaperScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new PaperCamera();
  private readonly raycaster = new THREE.Raycaster();
  private readonly nearest = new THREE.Vector3();
  private readonly sheet = new Sheet();
  private readonly depth = new PaperDepth(this.sheet);
  private readonly handles = new PaperHandles(this.world, this.camera, this.sheet);
  private readonly navigation: ViewNavigation;
  private lift = true;
  private fixed: UV[] = [];
  /** Explicit layer selection and geometric constructions in material space. */
  readonly layers: LayerEditor;
  private scores: Score[] | null = null;
  private pins: UV[] = [];
  private pinMode = false;
  private clampMode = false;
  private guideMask: number | null = null;
  private tucking = false;
  private readonly line = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 12),
    new THREE.MeshBasicMaterial({ color: 0x255de5, depthTest: false, depthWrite: false }),
  );
  private readonly dotMaterial = markerMaterial(false);
  private readonly blueGrip = markerMaterial(true);
  private readonly redGrip = markerMaterial(true, '#e13d49');
  private readonly grip = new THREE.Sprite(this.blueGrip);
  private readonly endpointGrip = new THREE.Sprite(markerMaterial('endpoint'));
  private readonly link = new THREE.Sprite(markerMaterial(false, '#e13d49'));
  private readonly dots = Array.from(
    { length: Math.max(18, MARKS.length + 2) },
    () => new THREE.Sprite(this.dotMaterial),
  );
  private readonly observer = new ResizeObserver(() => this.resize());
  private readonly events = new AbortController();
  private crease: Crease | null = null;
  private layout: Layout | null = null;
  private drawing = false;
  private bending = false;
  private canBend = true;
  private held = false;
  private lastPick: UV | null = null;
  private mesh: Mesh | null = null;
  private gesture: Gesture | null = null;
  private endpoint: UV | null = null;
  private get scale() {
    return this.camera.pixelsPerMeter;
  }
  private frame = 0;
  private pendingId: number | null = null;
  private renderedId: number | null = null;

  /** Attach the viewport to an existing transparent, CSS-sized canvas. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: SceneCallbacks,
  ) {
    this.layers = new LayerEditor(this.world, callbacks.mark, callbacks.selected, callbacks.hint);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    canvas.style.touchAction = 'none';
    this.navigation = new ViewNavigation(canvas.parentElement ?? canvas, this.camera, () =>
      this.invalidate(),
    );
    this.line.renderOrder = 1;
    for (const dot of this.dots) dot.renderOrder = 2;
    this.grip.renderOrder = 3;
    this.endpointGrip.renderOrder = 4;
    this.link.renderOrder = 2;
    this.world.add(this.sheet, this.line, ...this.dots, this.grip, this.endpointGrip, this.link);
    const options = { signal: this.events.signal };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), options);
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerup', this.up, options);
    canvas.addEventListener('pointercancel', this.cancel, options);
    // An intentional release after the first click keeps the guide pending.
    canvas.addEventListener(
      'lostpointercapture',
      (e) => {
        if (this.gesture?.id === e.pointerId) this.cancel();
      },
      options,
    );
    canvas.addEventListener('wheel', this.wheel, { ...options, passive: false });
    window.addEventListener('keydown', this.key, options);
    window.addEventListener('blur', this.cancel, options);
    this.observer.observe(canvas);
    this.resize();
  }

  /** Display one complete server snapshot with its paired crease state. */
  public show(
    mesh: Mesh,
    crease: Crease | null,
    layout: Layout | null = null,
    canBend = true,
  ): void {
    this.canBend = canBend;
    this.layout = layout;
    this.crease = crease;
    this.mesh = mesh;
    this.layers.update(mesh);
    this.sheet.update(mesh, crease, layout, this.scores ?? []);
    this.pendingId = mesh.id;
    this.invalidate();
  }

  /** Set physical score lines independently of the optional template overlay. */
  public freeFold(scores: Score[] | null, fixed: UV[] = [], lift = true) {
    this.lift = lift;
    this.fixed = fixed;
    this.scores = scores;
    this.invalidate();
  }

  /** Refresh tool overlays without changing the camera or recording an edit. */
  public tools(
    pins: UV[],
    pinMode: boolean,
    guideMask: number | null,
    tucking: boolean,
    clampMode = false,
  ) {
    this.clampMode = clampMode;
    this.pins = pins;
    this.pinMode = pinMode;
    this.guideMask = guideMask;
    this.tucking = tucking;
    this.invalidate();
  }

  /** Capture the active grip on release even if Hold was off at pointer down. */
  get grabbing() {
    return this.gesture?.type === 'bend' && this.gesture.active;
  }

  /** Return from the dedicated pan tool when switching to a paper tool. */
  public leavePan() {
    this.navigation.setPan(false);
  }

  /** Enable the boundary-to-boundary drawing aid on a flat sheet. */
  public setDrawMode(enabled: boolean): void {
    if (this.drawing === enabled) return;
    this.cancel();
    this.drawing = enabled;
    this.canvas.style.cursor = enabled ? 'crosshair' : 'grab';
    this.invalidate();
  }

  /** Let any visible point on the sheet initiate a material-space drag. */
  public setBendMode(enabled: boolean): void {
    if (this.bending === enabled) return;
    this.cancel();
    this.bending = enabled;
    this.canvas.style.cursor = this.drawing ? 'crosshair' : 'grab';
    this.invalidate();
  }

  /** Hold a deformation for inspection. Use the recorded UV to restore a
   * previously held point during undo, redo or document loading. */
  public setHeld(on: boolean, at?: UV): void {
    if (this.held === on && !at) return;
    this.held = on;
    this.lastPick = on ? (at ?? this.lastPick) : null;
    this.canvas.style.cursor = on ? 'move' : 'grab';
    this.invalidate();
  }

  /** Show or hide the triangulation without changing picking or simulation state. */
  public setWireframe(enabled: boolean): void {
    this.sheet.setWireframe(enabled);
    this.invalidate();
  }

  /** Restore the initial A4 framing without changing the model. */
  public resetCamera(): void {
    this.leavePan();
    this.camera.reset();
    this.invalidate();
  }

  /** Release WebGL resources, pointer capture, and every DOM subscription. */
  public dispose(): void {
    this.events.abort();
    this.observer.disconnect();
    this.endGesture();
    cancelAnimationFrame(this.frame);
    this.navigation.dispose();
    this.handles.dispose();
    this.layers.dispose();
    this.depth.dispose();
    this.sheet.dispose();
    this.line.geometry.dispose();
    this.line.material.dispose();
    for (const material of [
      this.blueGrip,
      this.redGrip,
      this.dotMaterial,
      this.endpointGrip.material,
      this.link.material,
    ]) {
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
    this.camera.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    this.invalidate();
  }

  // No idle loop. Coalesce redraws, never command or history events.
  private invalidate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.sheet.visible)
        this.sheet.setDepth(
          this.depth.render(this.renderer, this.camera.active),
          this.renderer.getPixelRatio(),
        );
      this.overlay();
      this.navigation.update();
      this.renderer.render(this.world, this.camera.active);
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
    const b = this.endpoint;
    this.line.visible = false;
    this.grip.visible = false;
    this.endpointGrip.visible = false;
    this.link.visible = false;
    for (const dot of this.dots) dot.visible = false;
    this.handles.clear();
    this.layers.render(this.scale, this.tolerance);
    if (this.layers.editing) return;
    if (this.drawing) {
      const marks = this.scores ? scoreAnchors(this.scores) : MARKS;
      marks.forEach((p, i) => {
        this.mark(i, new THREE.Vector3(...p, 0), 8);
      });
      if (this.guideMask !== null) this.handles.suggest(this.guideMask);
      if (!draft) return;
      const pair = this.scores && b ? snappedStroke(draft.a, b, this.scores, this.tolerance) : null;
      const a = pair?.[0] ?? draft.a;
      this.mark(marks.length, new THREE.Vector3(...a, 0), 12);
      const end = pair?.[1] ?? b;
      if (!end) return;
      this.mark(marks.length + 1, new THREE.Vector3(...end, 0), 12);
      if (!this.scores && !crossesSheet(a, end)) return;
      const segment = new THREE.Vector3(end[0] - a[0], end[1] - a[1], 0);
      this.line.visible = true;
      this.line.position.set((a[0] + end[0]) / 2, (a[1] + end[1]) / 2, 0);
      this.line.scale.set(1 / this.scale, segment.length(), 1 / this.scale);
      this.line.quaternion.setFromUnitVectors(axisY, segment.normalize());
      return;
    }
    if (this.tucking && this.mesh) {
      this.handles.tuck(this.mesh, this.canvas.clientWidth, this.canvas.clientHeight);
      return;
    }
    if (this.bending || this.held) {
      if (
        this.scores &&
        this.mesh &&
        !this.pinMode &&
        !this.gesture &&
        this.layers.locked === undefined
      ) {
        this.handles.boundaryGrips(this.mesh, this.scores, this.fixed);
      }
      const at = this.gesture?.type === 'bend' ? this.gesture.at : this.held ? this.lastPick : null;
      if (this.mesh)
        this.handles.supports(
          this.mesh,
          this.pins,
          at,
          this.gesture?.type === 'bend' ? this.gesture.target : undefined,
        );
      if (at && this.mesh) {
        const index = nearestVertex(this.mesh.uvs, at);
        if (index >= 0)
          this.mark(0, new THREE.Vector3().fromArray(this.mesh.positions, 3 * index), 17);
      }
      return;
    }
    const path = this.sheet.path;
    const start = path[0],
      end = path[path.length - 1];
    if (!start || !end || path.length < 2) return;
    if (!this.layout) {
      this.mark(0, start, 12);
      this.mark(1, end, 12);
    } else if (this.crease?.angle === 0 && (this.layout.mask ?? 7) === 7) {
      this.endpointGrip.position.set(WIDTH, this.layout.right, 0);
      this.endpointGrip.scale.setScalar(32 / this.camera.scaleAt(this.endpointGrip.position));
      const edge = projectedEdge(this.camera.quaternion, this.scale);
      this.endpointGrip.visible =
        !!edge && this.camera.sees(this.endpointGrip.position, this.sheet);
      if (edge) this.endpointGrip.material.rotation = Math.atan2(-edge.x, -edge.y);
      if (this.layout.horizontal === null) {
        this.link.position.set(...this.layout.intersection, 0);
        this.link.scale.setScalar(13 / this.camera.scaleAt(this.link.position));
        this.link.visible = this.camera.sees(this.link.position, this.sheet);
      }
    }
    this.grip.material = this.layout?.line === 'C' ? this.redGrip : this.blueGrip;
    placeGrip(path, !!this.layout, this.grip.position);
    this.grip.visible = this.camera.sees(this.grip.position, this.sheet);
    this.grip.scale.setScalar(32 / this.camera.scaleAt(this.grip.position));
  }

  private mark(index: number, p: THREE.Vector3, size: number) {
    const dot = this.dots[index];
    if (!dot || (!this.drawing && !this.camera.sees(p, this.sheet))) return;
    dot.visible = true;
    dot.position.copy(p);
    dot.scale.setScalar(size / this.camera.scaleAt(p));
  }

  private ray(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      this.camera.active,
    );
    return this.raycaster.ray;
  }

  private get tolerance() {
    return Math.min(0.01, 18 / this.scale);
  }
  private boundary(e: PointerEvent, starting = false): UV | null {
    const hit = this.ray(e).intersectPlane(plane, new THREE.Vector3());
    if (!hit || Math.abs(this.raycaster.ray.direction.z) < 0.05) return null;
    if (this.scores) {
      const d = Math.min(
        Math.abs(hit.x),
        Math.abs(hit.y),
        Math.abs(hit.x - WIDTH),
        Math.abs(hit.y - HEIGHT),
      );
      if (
        starting &&
        (d > this.tolerance ||
          hit.x < -this.tolerance ||
          hit.x > WIDTH + this.tolerance ||
          hit.y < -this.tolerance ||
          hit.y > HEIGHT + this.tolerance)
      )
        return null;
      return [hit.x, hit.y];
    }
    const point = snapBoundary([hit.x, hit.y], Math.min(0.01, 13 / this.scale));
    if (starting && Math.hypot(hit.x - point[0], hit.y - point[1]) * this.scale > 28) return null;
    return point;
  }

  private pick(e: PointerEvent): UV | null {
    if (!this.sheet.visible) return null;
    this.ray(e);
    const uv = this.raycaster.intersectObject(this.sheet, false)[0]?.uv;
    if (!uv) return null;
    return [THREE.MathUtils.clamp(uv.x, 0, WIDTH), THREE.MathUtils.clamp(uv.y, 0, HEIGHT)];
  }

  private layoutAxis(e: PointerEvent) {
    if (
      !this.layout ||
      this.crease?.angle !== 0 ||
      this.bending ||
      this.drawing ||
      this.held ||
      !this.endpointGrip.visible ||
      this.ray(e).distanceToPoint(this.endpointGrip.position) > 16 / this.scale
    )
      return null;
    return projectedEdge(this.camera.quaternion, this.scale);
  }

  private onFlap(e: PointerEvent) {
    if (!this.crease || !this.sheet.visible) return false;
    const ray = this.ray(e);
    if (this.grip.visible && ray.distanceToPoint(this.grip.position) < 16 / this.scale) return true;
    const path = this.sheet.path;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      if (
        a &&
        b &&
        ray.distanceSqToSegment(a, b, undefined, this.nearest) < (9 / this.scale) ** 2 &&
        this.camera.sees(this.nearest, this.sheet)
      )
        return true;
    }
    const at = this.pick(e);
    return !!at && panelDistance(this.crease, at) > 0;
  }

  private down = (e: PointerEvent) => {
    if (this.gesture || !e.isPrimary || ![0, 1, 2].includes(e.button)) return;
    const id = e.pointerId;
    const pan = e.button !== 0 || e.shiftKey || this.navigation.panning;
    if (!pan && this.layers.editing) {
      const picking = !this.drawing;
      if (this.layers.down(this.ray(e), this.tolerance)) {
        if (!picking) {
          this.gesture = { type: 'guide', id, x: e.clientX, y: e.clientY };
          this.canvas.setPointerCapture(id);
        }
        this.invalidate();
        return;
      }
    }
    const a = !this.layers.editing && !this.held && this.drawing ? this.boundary(e, true) : null;
    const grip =
      this.scores && !this.pinMode && !this.drawing ? this.handles.gripAt(this.ray(e)) : null;
    const at =
      !this.held && this.bending && this.canBend && !this.drawing && !this.layers.editing
        ? this.layers.locked !== undefined
          ? this.layers.target(this.ray(e), this.tolerance, !this.clampMode)
          : (grip ?? this.pick(e))
        : null;
    const axis = this.layoutAxis(e);
    const panel = this.tucking ? this.pick(e) : null;
    const tuck = this.tucking
      ? (this.handles.tuckAt(this.ray(e)) ??
        (panel
          ? this.handles.panelAt(panel, this.canvas.clientWidth, this.canvas.clientHeight)
          : null))
      : null;
    const pin =
      this.layers.editing || this.layers.locked !== undefined
        ? -1
        : this.handles.pinAt(this.ray(e));
    if (pan) {
      this.gesture = { type: 'orbit', id, x: e.clientX, y: e.clientY, pan: true };
    } else if (this.tucking) {
      if (tuck) {
        const start = this.layout?.closure ?? 0;
        this.gesture = {
          type: 'tuck',
          id,
          x: e.clientX,
          y: e.clientY,
          start,
          last: start,
          ...tuck,
        };
      } else this.gesture = { type: 'orbit', id, x: e.clientX, y: e.clientY, pan: false };
    } else if (this.bending && !this.drawing && !this.held && (pin >= 0 || (this.pinMode && at))) {
      const point = this.pins[pin] ?? at;
      if (point) this.callbacks.pin(point, pin);
      return;
    } else if (axis && this.layout) {
      this.gesture = {
        type: 'layout',
        id,
        x: e.clientX,
        y: e.clientY,
        start: this.layout.right,
        axis,
        last: null,
      };
    } else if (at && this.mesh) {
      const origin = this.handles.point(this.mesh, at);
      this.gesture = {
        type: 'bend',
        id,
        x: e.clientX,
        y: e.clientY,
        at,
        active: false,
        origin,
        depth: 0,
      };
    } else if (a) {
      this.endpoint = a;
      this.gesture = { type: 'draw', id, a };
    } else if (!this.held && !this.bending && !this.drawing && this.crease && this.onFlap(e)) {
      const start = this.crease.angle;
      const pick = this.pick(e);
      const track =
        pick && panelDistance(this.crease, pick) * this.scale > 15
          ? flapTrack(
              this.crease,
              pick,
              this.camera.active,
              this.canvas.clientWidth,
              this.canvas.clientHeight,
            )
          : null;
      this.gesture = { type: 'fold', id, start, last: start, x: e.clientX, y: e.clientY, track };
    } else {
      this.gesture = { type: 'orbit', id, x: e.clientX, y: e.clientY, pan: false };
    }
    this.canvas.setPointerCapture(id);
    this.canvas.style.cursor = a ? 'crosshair' : 'grabbing';
    this.invalidate();
  };

  private tuck(g: Extract<Gesture, { type: 'tuck' }>, e: PointerEvent, final: boolean) {
    const drag = new THREE.Vector2(e.clientX - g.x, e.clientY - g.y);
    const p = tuckProgress(g.start, drag.dot(g.axis) / g.axis.lengthSq(), g.wing);
    if (final && p === g.start) {
      if (g.last !== p) this.callbacks.cancel();
    } else if (final || p !== g.last) this.callbacks.tuck(p, final);
    g.last = p;
  }

  private bend(g: Extract<Gesture, { type: 'bend' }>, e: MouseEvent, final: boolean) {
    const x = e.clientX - g.x,
      y = g.y - e.clientY;
    if (Math.hypot(x, y) < 2 && Math.abs(g.depth) < 1e-6) {
      if (g.active) {
        if (final) this.callbacks.cancel();
        else this.callbacks.bendMove([0, 0, 0]);
      }
      return;
    }
    if (!g.active) {
      g.active = true;
      this.callbacks.bendStart(g.at);
    }
    const delta = new THREE.Vector3(
      ...(this.scores
        ? this.camera.pullDelta(x, y, g.origin, g.depth, this.lift)
        : this.camera.bendDelta(x, y, g.origin, g.depth)),
    );
    g.target = g.origin.clone().add(delta);
    this.invalidate();
    this.callbacks.bendMove(delta.toArray());
    if (final) {
      this.lastPick = g.at;
      this.callbacks.bendEnd();
    }
  }

  private move = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g) {
      if (this.tucking || this.navigation.panning || e.shiftKey) {
        this.canvas.style.cursor =
          this.tucking && this.handles.tuckAt(this.ray(e)) ? 'grab' : 'move';
        return;
      }
      if (this.held) {
        this.canvas.style.cursor = 'move';
        return;
      }
      if (this.layers.editing) {
        this.layers.hover(this.ray(e), this.tolerance);
        this.canvas.style.cursor = 'crosshair';
        this.invalidate();
        return;
      }
      if (this.layoutAxis(e)) {
        this.canvas.style.cursor = 'grab';
        return;
      }
      if (!this.drawing)
        this.canvas.style.cursor = this.bending
          ? this.canBend && this.pick(e)
            ? 'grab'
            : 'move'
          : this.onFlap(e)
            ? 'ns-resize'
            : 'grab';
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.type === 'orbit') {
      if (g.pan) this.camera.pan(e.clientX - g.x, e.clientY - g.y);
      else this.camera.orbit(e.clientX - g.x, e.clientY - g.y);
      g.x = e.clientX;
      g.y = e.clientY;
      this.invalidate();
    } else if (g.type === 'guide') {
      this.layers.hover(this.ray(e), this.tolerance);
      this.invalidate();
    } else if (g.type === 'tuck') this.tuck(g, e, false);
    else if (g.type === 'layout') {
      const right = endpointHeight(g.start, g.axis, e.clientX - g.x, e.clientY - g.y);
      if (right === (g.last ?? g.start)) return;
      g.last = right;
      this.callbacks.layoutPreview(right);
    } else if (g.type === 'bend') {
      this.bend(g, e, false);
    } else if (g.type === 'draw') {
      this.endpoint = this.boundary(e);
      this.invalidate();
    } else {
      const angle =
        g.track?.(e.clientX - g.x, e.clientY - g.y) ??
        dragAngle(g.start, g.y - e.clientY, this.canvas.clientHeight);
      if (angle === g.last) return;
      g.last = angle;
      this.callbacks.preview(angle);
    }
  };

  private up = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    this.endGesture();
    if (g.type === 'guide')
      this.layers.up(this.ray(e), this.tolerance, Math.hypot(e.clientX - g.x, e.clientY - g.y) > 4);
    else if (g.type === 'tuck') this.tuck(g, e, true);
    else if (g.type === 'layout') {
      const right = endpointHeight(g.start, g.axis, e.clientX - g.x, e.clientY - g.y);
      if (right !== g.start) this.callbacks.layoutCommit(right);
      else if (g.last !== null) this.callbacks.cancel();
    } else if (g.type === 'bend') {
      this.bend(g, e, true);
    } else if (g.type === 'fold') {
      const angle =
        g.track?.(e.clientX - g.x, e.clientY - g.y) ??
        dragAngle(g.start, g.y - e.clientY, this.canvas.clientHeight);
      if (angle !== g.start) this.callbacks.commit(angle);
      else if (g.last !== g.start) this.callbacks.cancel();
    } else if (g.type === 'draw') {
      const b = this.boundary(e);
      if (this.scores) {
        const pair = b && snappedStroke(g.a, b, this.scores, this.tolerance);
        if (pair) this.callbacks.draw(...pair);
        else this.callbacks.hint('Join two different edges with a new crease.');
        return;
      }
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
    const drafting = this.layers.reset();
    if (!this.gesture) {
      this.invalidate();
      return drafting;
    }
    const preview =
      this.gesture.type === 'fold' ||
      this.gesture.type === 'tuck' ||
      this.gesture.type === 'layout' ||
      (this.gesture.type === 'bend' && this.gesture.active);
    this.endGesture();
    if (preview) this.callbacks.cancel();
    return true;
  }

  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      this.leavePan();
      this.cancel();
    }
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 0 ? 1 : 16);
    if (this.gesture?.type === 'bend') {
      const g = this.gesture;
      const limit = this.scores ? 0.25 : 0.06;
      g.depth = THREE.MathUtils.clamp(g.depth - delta * 0.00018, -limit, limit);
      this.bend(g, e, false);
      return;
    }
    if (this.gesture) return;
    const rect = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      this.camera.active,
    );
    this.camera.magnify(delta, ray.intersectObject(this.sheet, false)[0]?.point);
    this.invalidate();
  };
}
