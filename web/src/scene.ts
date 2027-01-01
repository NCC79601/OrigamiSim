import * as THREE from 'three';
import { AngleControl } from './angle-control';
import { element } from './bench';
import type { Bending } from './bending';
import { PaperCamera } from './camera';
import { PaperDepth } from './depth';
import { FoldControl } from './fold-control';
import { meshLine } from './geometry';
import { HandPlan, MAX_FINGERS, PinchPlan } from './hand-plan';
import { FingerMarks, handAt, handLabels, PaperHandles } from './handles';
import { nearestPin } from './hold-depth';
import { LayerEditor } from './layer-editor';
import { contains } from './layer-pick';
import { ViewNavigation } from './navigation';
import { Sheet } from './paper';
import { PointGuides, TableTargets } from './point-grip';
import { type HeldPress, PointStroke, pressMode, StackStroke } from './pressure';
import type { Bench, Command, Delta, EdgeGrip, Mesh, Op, PointGrip, Touch, UV } from './protocol';
import { BrushPath, grip, Rim, reach, side } from './rim';

/** Primary paper tools. Camera drags remain available in each mode. */
export type Tool =
  | 'grab'
  | 'fold'
  | 'pull'
  | 'pin'
  | 'clamp'
  | 'pick'
  | 'align'
  | 'through'
  | 'brush'
  | 'angle'
  | 'hold'
  | 'refine';
/** Hooks for the studio transport and selection UI. */
export interface SceneCallbacks {
  send: (command: Command) => boolean;
  pull: Bending;
  hint: (s: string) => void;
  selected: () => void;
  paired?: (plan: PinchPlan) => void;
  staged?: (count: number) => void;
  pinTarget?: () => void;
  rendered: (id: number) => void;
}
type Gesture = { id: number; x: number; y: number } & (
  | { type: 'orbit'; pan: boolean }
  | { type: 'guide' }
  | {
      type: 'plan';
      finger: number;
      step: number | undefined;
      origin: THREE.Vector3;
      start: THREE.Vector3;
      depth: number;
      active: boolean;
    }
  | { type: 'pair'; finger: number }
  | { type: 'line'; a: UV; b: UV | null }
  | { type: 'unpin'; at: UV; panel: boolean }
  | { type: 'iron'; stroke: StackStroke }
  | { type: 'dab'; stroke: PointStroke; locked: boolean; through: boolean }
  | { type: 'sample'; stroke: PointStroke; locked: boolean }
  | {
      type: 'lip';
      at: UV;
      action: 'lift' | 'spread';
      initial: number;
      progress: number;
      travel: number;
    }
  | { type: 'select'; at: UV; ray: THREE.Ray }
  | { type: 'edge'; op: EdgeGrip; axis: UV }
  | { type: 'point'; at: UV; table: TableTargets; op: PointGrip | null }
  | { type: 'press'; stroke: BrushPath; rim: Rim; tap: UV | null }
  | {
      type: 'bend';
      at: UV;
      active: boolean;
      hand?: 'new' | 'move';
      finger?: number;
      initial?: Mesh;
      origin: THREE.Vector3;
      depth: number;
      target?: THREE.Vector3;
    }
);

/** View-local input state with material picks frozen for each drag. */
export class PaperScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly camera = new PaperCamera();
  private readonly raycaster = new THREE.Raycaster();

  private readonly sheet = new Sheet();
  private readonly depth = new PaperDepth(this.sheet);
  private readonly handles = new PaperHandles(this.world, this.camera, this.sheet);
  private readonly points = new PointGuides(this.world, this.camera);
  private readonly navigation: ViewNavigation;

  /** Material selection shared across paper tools. */
  readonly angles: AngleControl;
  private preview = false;
  readonly layers: LayerEditor;
  /** Construction of a guided edit on the current sheet. */
  readonly fold: FoldControl;
  private mesh: Mesh | null = null;
  private bench: Bench | null = null;
  private size: UV = [0.2, 0.2];
  private rim: Rim | null = null;
  private hover: THREE.Ray | null = null;
  private table = new TableTargets(this.size, false);
  private snapped: UV | null = null;
  private part: UV | null = null;
  private showingFan = false;

  /** Preview only the projected pin spans while inspecting the command. */
  previewFan(active: boolean) {
    this.showingFan = active;
    this.invalidate();
  }
  private hoveredPin: UV | null = null;
  private hoveredPanel: UV[] | undefined;
  private wire = false;
  private hoverCorner: UV | null = null;
  private hoverEdge: EdgeGrip | null = null;
  private tool: Tool = 'grab';
  private selected: UV | undefined;
  private readonly observer = new ResizeObserver(() => this.resize());
  private readonly events = new AbortController();
  private gesture: Gesture | null = null;
  private readonly cursor = document.createElement('div');
  /** Material radius of the local mesh brush, in metres. */
  brushRadius = 0.022;
  /** Apply local pressure to free material instead of lowering a whole panel. */
  localPress = true;
  /** Pressure action for a held sheet, independent of free-sheet brush settings. */
  heldPress: HeldPress = 'held';
  private get pressure() {
    return this.tool === 'brush' && this.bench
      ? pressMode(this.bench, this.layers.locked !== undefined, this.localPress, this.heldPress)
      : null;
  }
  private readonly hands: FingerMarks;
  private readonly plan = new HandPlan();
  private readonly pairs = new PinchPlan();
  private coordinated = false;
  private pairing = false;
  /** Draw an unbiased segment in the material chart with the mesh tool. */
  refineLine = false;
  // Across a tight stack the two endpoints may need different layer locks.
  // Keep only the first UV, never a stale world position or triangle index.
  private lineStart: UV | undefined;
  /** Cancel the first tap of a two-point sampling line. */
  cancelLine() {
    if (!this.lineStart) return false;
    this.lineStart = undefined;
    this.invalidate();
    return true;
  }
  private clearPlan() {
    if (this.gesture?.type === 'plan' || this.gesture?.type === 'pair') this.endGesture();
    const paired = this.pairs.clear();
    if (paired) this.callbacks.paired?.(this.pairs);
    if (this.plan.steps) this.callbacks.staged?.(0);
    return this.plan.clear() || paired;
  }
  /** Draft independent destinations for the current grips in Hold. */
  get together() {
    return this.coordinated;
  }
  /** Switch between independent grips, staged goals and paired pressure. */
  coordinate(enabled: boolean, pinch = false, arc = false) {
    if (this.plan.arc !== (enabled && arc)) {
      this.plan.arc = enabled && arc;
      this.callbacks.staged?.(this.plan.steps);
      this.invalidate();
    }
    if (this.coordinated === enabled && this.pairing === (enabled && pinch)) return;
    this.layers.depth.clear();
    this.coordinated = enabled;
    this.pairing = enabled && pinch;
    this.clearPlan();
    if (this.pairing) this.callbacks.paired?.(this.pairs);
    this.invalidate();
  }
  /** True when numbered hands are paired by clicking their labels. */
  get pinching() {
    return this.pairing;
  }
  /** Select a numbered finger for the next vertical pinch. */
  pairFinger(index: number) {
    if (!this.pairing || this.tool !== 'hold' || !this.bench?.grips?.[index]) return;
    this.pairs.toggle(index, this.bench.grips.length);
    this.callbacks.paired?.(this.pairs);
    this.invalidate();
  }
  /** Commit up to four complete pairs at a vertical spacing in millimetres. */
  pinch(gapMm: number) {
    if (!this.pairing || this.tool !== 'hold' || this.gesture) return false;
    const op = this.pairs.operation(this.bench?.grips ?? [], gapMm);
    if (!op || !this.callbacks.send({ type: 'commit', op })) return false;
    // Consume the draft once. A second Enter cannot resend the same pairs
    // while the first solve is still releasing them.
    this.clearPlan();
    this.invalidate();
    return true;
  }
  private planCount(adding: boolean) {
    if (!this.together || this.pairing || this.tool !== 'hold' || this.gesture) return 0;
    const count = this.bench?.grips?.length ?? 0;
    const problem = this.plan.problem(count, adding);
    this.callbacks.hint(problem);
    return problem ? 0 : count;
  }
  /** Revisit a saved motion without applying a force or consuming redo. */
  resumeMove(path: Delta[][], aligned = false) {
    if (!this.together || this.pairing || this.tool !== 'hold') return;
    if (this.plan.resume(path, this.bench?.grips?.length ?? 0, aligned)) {
      this.callbacks.staged?.(this.plan.steps);
      this.invalidate();
    }
  }
  /** Store the current targets locally and continue dragging the same hands. */
  addStep() {
    const count = this.planCount(true);
    if (!count || !this.plan.add(count)) return;
    this.callbacks.staged?.(this.plan.steps);
    this.callbacks.hint(
      this.plan.arc
        ? 'Drag to the end of the arc · Enter to move'
        : 'Step saved locally. Drag a green target to continue.',
    );
  }
  /** Apply all drafted goals relative to the last accepted mesh. */
  moveTogether(touch?: Touch, packet = false, stackGrip = false) {
    const count = this.planCount(false);
    if (!count || !this.plan.submit(count, this.callbacks.send, touch, packet, stackGrip))
      return false;
    this.callbacks.staged?.(0);
    this.invalidate();
    return true;
  }
  /** A rejected move leaves the displayed sheet and its contact order unchanged. */
  rejectMove() {
    if (!this.plan.restoreRejected(this.bench?.grips?.length ?? 0)) return;
    this.callbacks.staged?.(this.plan.steps);
    this.invalidate();
  }
  /** Keep the hand on the paper between successive strokes. */
  keep = false;
  /** Add clearance to free point drags. */
  lift = true;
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
    this.angles = new AngleControl(this.world, callbacks.send, () => this.invalidate());
    this.layers = new LayerEditor(
      this.world,
      (op) => callbacks.send({ type: 'commit', op }),
      callbacks.selected,
      callbacks.hint,
      (label) => {
        const depth = element('holdDepth');
        depth.textContent = label;
        depth.hidden = !label;
        element('hint').classList.toggle('d-none', !!label);
      },
    );
    this.fold = new FoldControl(
      this.world,
      this.layers,
      this.camera,
      this.visible,
      callbacks.selected,
      (op) => callbacks.send({ type: 'commit', op }),
    );
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    canvas.style.touchAction = 'none';
    this.navigation = new ViewNavigation(canvas.parentElement ?? canvas, this.camera, () => {
      this.clearViewPicks();
      this.invalidate();
    });

    this.world.add(this.sheet);
    this.cursor.id = 'brushCursor';
    this.cursor.hidden = true;
    canvas.parentElement?.append(this.cursor);
    this.hands = new FingerMarks(canvas.parentElement ?? canvas);
    const options = { signal: this.events.signal };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), options);
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerup', this.up, options);
    canvas.addEventListener('pointercancel', this.interrupt, options);
    // An intentional release after the first click keeps the guide pending.
    canvas.addEventListener(
      'lostpointercapture',
      (e) => {
        if (this.gesture?.id === e.pointerId) this.interrupt(e);
      },
      options,
    );
    canvas.addEventListener('wheel', this.wheel, { ...options, passive: false });

    canvas.addEventListener(
      'pointerleave',
      () => {
        this.hover = null;
        this.layers.depth.clear();
        this.snapped = null;
        this.fold.leave();
        this.hoveredPin = null;
        this.hoveredPanel = undefined;
        this.hoverCorner = null;
        this.hoverEdge = null;
        this.cursor.hidden = true;
        this.invalidate();
      },
      options,
    );
    window.addEventListener('blur', this.interrupt, options);
    this.observer.observe(canvas);
    this.resize();
  }

  private motion = 0;
  private finishMotion: (() => void) | undefined;
  private standing = false;
  /** Show accepted solver iterates on release. New input always picks the final state. */
  show(
    mesh: Mesh,
    b: Bench,
    motion?: number[][],
    preview = false,
    seated = false,
    standing?: boolean,
  ) {
    this.clearViewPicks();
    this.clearPlan();
    this.lineStart = undefined;
    this.snapped = null;
    this.size = b.paper === 'square' ? [0.2, 0.2] : [0.21, 0.297];
    this.table = new TableTargets(this.size, b.back, b.spread ? [...b.imprints, ...b.scores] : []);
    this.camera.setPaper(...this.size);
    // A free edit may move or refine the mesh. Keep the orbit pivot
    // fixed so the next click still hits the same point on the paper.
    if (
      standing !== undefined &&
      (standing !== this.standing || b.guided || this.bench?.paper !== b.paper)
    ) {
      this.standing = standing;
      this.camera.frameModel(mesh.positions, standing);
    }
    this.preview = preview;
    cancelAnimationFrame(this.motion);
    this.finishMotion = undefined;
    if (
      !motion?.length ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      motion.some((p) => p.length !== mesh.positions.length || !p.every(Number.isFinite))
    ) {
      this.display(mesh, b, seated);
      return;
    }
    const start = performance.now();
    const finish = () => {
      cancelAnimationFrame(this.motion);
      this.finishMotion = undefined;
      this.display(mesh, b, seated);
    };
    this.finishMotion = finish;
    const draw = (time: number) => {
      const i = Math.max(0, Math.floor((time - start) / 18));
      const p = motion[i];
      if (!p) {
        finish();
        return;
      }
      this.display({ ...mesh, positions: Float32Array.from(p) }, b);
      this.motion = requestAnimationFrame(draw);
    };
    draw(start);
  }

  private display(mesh: Mesh, b: Bench, seated = false) {
    this.bench = b;
    this.showingFan = false;
    this.part = null;
    if (
      !this.preview &&
      !b.grips?.length &&
      !b.hand &&
      !b.held &&
      !this.gesture &&
      (seated || b.spread)
    )
      this.camera.protectEdges(mesh.positions);
    // A thin corner may reuse an existing node instead of inserting the hit.
    // Correct the origin on the original surface, never on the moving pose.
    const g = this.gesture;
    if (g?.type === 'bend' && g.initial && g.finger !== undefined) {
      const resolved = b.grips?.[g.finger];
      if (resolved) {
        const origin = this.handles.surfacePoint(g.initial, resolved);
        g.target?.sub(g.origin).add(origin);
        g.origin = origin;
        delete g.initial;
      }
    }
    this.mesh = mesh;
    this.rim = new Rim(mesh, this.size);
    this.layers.configurePanels(b);
    this.layers.update(mesh);
    this.angles.update(mesh, b.creases ?? [], this.preview);
    this.sheet.update(
      mesh,
      // A single arm can reverse without changing the original guide.
      b.creases?.map(({ a, b, rest, pressed }) => ({
        a,
        b,
        pressed,
        kind: rest < 0 ? ('mountain' as const) : ('valley' as const),
      })) ?? [...b.scores, ...b.imprints.map((s) => ({ ...s, pressed: true }))],
      this.rim.sharpEdges,
    );
    this.pendingId = mesh.id;
    this.invalidate();
  }
  /** Choose paper input independently of view navigation. */
  configure(tool: Tool, mountain: boolean) {
    if (this.tool !== tool) this.clearPlan();
    this.tool = tool;
    if (tool !== 'pick' && (tool !== 'refine' || !this.refineLine)) this.lineStart = undefined;
    this.snapped = null;
    this.part = null;
    this.angles.enable(tool === 'angle');
    this.fold.enable(tool === 'fold');
    this.hoveredPin = null;
    this.hoveredPanel = undefined;
    this.hover = null;
    this.navigation.setPan(false);
    this.hoverCorner = null;
    this.hoverEdge = null;
    this.cursor.hidden = true;
    this.layers.configure(
      this.fold.selecting
        ? 'pick'
        : tool === 'pick' || tool === 'through' || tool === 'align'
          ? tool
          : null,
      mountain,
    );
    this.invalidate();
  }
  /** Locate an anchor from the sidebar even behind another layer. */
  highlight(at?: UV) {
    this.selected = at;
    this.invalidate();
  }
  /** Show or hide actual triangle edges. */
  setWireframe(on: boolean) {
    this.wire = on;
    this.snapped = null;
    this.sheet.setWireframe(on);
    this.invalidate();
  }
  // Depth targets and the stack silhouette belong to a single projected pose.
  private clearViewPicks() {
    this.layers.depth.clear();
    this.layers.clearProjectedJoins();
    if (this.gesture?.type === 'iron') this.endGesture();
  }
  /** Read local viewing metadata for a file download. */
  savedView() {
    return this.camera.snapshot();
  }

  /** Apply a file view after the corresponding sheet has loaded. */
  restoreView(value: unknown) {
    if (this.camera.restore(value)) {
      this.clearViewPicks();
      this.invalidate();
    }
  }

  /** Reset the view without touching the material history. */
  resetCamera() {
    this.clearViewPicks();
    this.camera.reset();
    if (this.mesh && this.standing) this.camera.frameModel(this.mesh.positions, true);
    else if (this.mesh) this.camera.protectEdges(this.mesh.positions);
    this.navigation.setPan(false);
    this.invalidate();
  }
  /** Release resources owned by this view. */
  dispose() {
    cancelAnimationFrame(this.motion);
    this.events.abort();
    this.observer.disconnect();
    this.endGesture();
    cancelAnimationFrame(this.frame);
    this.cursor.remove();
    this.hands.dispose();
    this.navigation.dispose();
    this.points.dispose();
    this.handles.dispose();
    this.angles.dispose();
    this.fold.dispose();
    this.layers.dispose();
    this.depth.dispose();
    this.sheet.dispose();
    this.renderer.dispose();
  }
  private resize() {
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.clearViewPicks();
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
    this.points.clear();
    this.handles.clear();
    const b = this.bench,
      m = this.mesh,
      g = this.gesture;
    if (!m || !b) return;
    this.layers.render(this.scale, this.tolerance, this.hoveredPin);
    this.fold.render(m, b);
    const finger = (g?.type === 'bend' || g?.type === 'plan') && g.active ? g.finger : undefined;
    const at = finger !== undefined ? b.grips?.[finger] : undefined;
    const contact = at
      ? this.handles.point(m, at)
      : g?.type === 'bend' && g.hand
        ? g.origin
        : undefined;
    if (this.tool === 'pin' && this.showingFan && b.anchors.length === 3) {
      const [p, a, c] = b.anchors.map((anchor) => this.handles.point(m, anchor.at));
      if (p && a && c) this.handles.fan(p, a, c);
    }
    const planned = new Map<number, number>();
    if (this.together) {
      for (const [i, uv] of (b.grips ?? []).entries()) {
        const start = this.handles.point(m, uv);
        const trail = this.plan.trail(i, start);
        const goal = trail.at(-1);
        if (goal && trail.length > 1) {
          const step = g?.type === 'plan' && finger === i ? g.step : undefined;
          planned.set(i, this.plan.goal(i, start, step)?.z ?? goal.z);
          this.handles.goal(i, start, goal, trail);
          for (const { point } of this.plan.waypoints(i, start)) this.handles.waypoint(point);
        }
      }
    }
    this.hands.show(this.labels(m, b.grips ?? []), finger, contact?.z, planned, this.pairs);
    if (g?.type === 'line' && g.b) this.handles.edge(m, 'target', this.lineStart ?? g.a, g.b);
    if (this.lineStart) {
      const start = this.handles.surfacePoint(m, this.lineStart);
      if (start) this.handles.goal(-1, start, start);
    }
    const focus = b.anchors.find((a) => a.at === this.selected)?.region;
    this.sheet.showMarks(!this.standing || this.wire || this.tool !== 'grab');
    this.sheet.setClamps(
      b.anchors.flatMap((a) => (a.region ? [a.region] : [])),
      focus ?? this.hoveredPanel,
    );
    // Hand supports are temporary solver nodes, never editable pins.
    const showNodes = this.wire || (!b.held && (this.tool === 'clamp' || !!focus));
    const fixed = showNodes ? b.fixed : [];
    this.handles.showFixed(m, fixed, this.selected);
    this.handles.supports(
      m,
      b.anchors.map((a) => a.at),
      g?.type === 'bend' || g?.type === 'point' ? g.at : null,
      g?.type === 'bend'
        ? g.target
        : g?.type === 'point' && g.op
          ? g.table.fingertip(g.op)
          : undefined,
      contact,
    );
    const held = g?.type === 'edge' ? g.op : (b.held ?? this.hoverEdge);
    if (!g && this.tool === 'pin' && this.part) {
      this.points.show(this.handles.surfacePoint(m, this.part));
    } else if (!g && this.snapped) {
      this.points.show(this.handles.point(m, this.snapped));
    } else if (b.hand) {
      this.points.show(this.handles.point(m, b.hand.at));
    } else if (g?.type === 'point') {
      this.points.show(
        this.handles.point(m, g.at),
        g.table,
        g.at,
        g.op?.progress === 1 ? g.op.target : undefined,
      );
    } else if (this.tool === 'brush' && b.held && b.ridge?.length) {
      this.handles.showRidge(m, b.ridge);
    } else if (held?.op === 'point') {
      this.points.show(this.handles.point(m, held.at));
    } else if (held) {
      this.handles.edge(m, 'grip', ...side(held.at, this.size));
      if (held.progress < 1) this.handles.edge(m, 'target', ...side(held.target, this.size));
    } else if (this.hoverCorner && !g) {
      this.points.show(
        b.spread ? this.table.world(this.hoverCorner) : this.handles.point(m, this.hoverCorner),
      );
    } else if (
      (this.tool === 'grab' || this.tool === 'pull') &&
      !g &&
      this.layers.locked === undefined
    ) {
      this.handles.boundaryGrips(m, b.scores, b.fixed, this.hover);
    }
  }
  private ray(e: Pick<PointerEvent, 'clientX' | 'clientY'>) {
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

  /** Project the measured world-space chord back onto the visible layer.
   * Interpolating material UVs instead would jump across tucked layers. */
  measurePin(numerator: number, denominator: number) {
    this.part = null;
    this.invalidate();
    const mesh = this.mesh;
    if (!mesh || !this.bench || this.tool !== 'pin' || this.gesture) return null;
    const pins = this.bench.anchors.filter((a) => !a.panel).slice(-2);
    const [a, b] = pins;
    if (
      !a ||
      !b ||
      !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) ||
      numerator < 1 ||
      numerator >= denominator
    )
      return null;
    const start = this.handles.point(mesh, a.at);
    const end = this.handles.point(mesh, b.at);
    const target = start.lerp(end, numerator / denominator).project(this.camera.active);
    if (Math.abs(target.z) > 1) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(target.x, target.y), this.camera.active);
    const at = this.pick(this.raycaster.ray);
    if (!at || this.bench.anchors.some((p) => Math.hypot(at[0] - p.at[0], at[1] - p.at[1]) < 5e-8))
      return null;
    this.part = at;
    return at;
  }
  private get tolerance() {
    return Math.min(0.01, 18 / this.scale);
  }

  private clamp([x, y]: UV): UV {
    return [THREE.MathUtils.clamp(x, 0, this.size[0]), THREE.MathUtils.clamp(y, 0, this.size[1])];
  }
  private pick(ray: THREE.Ray) {
    if (this.layers.locked !== undefined) return this.layers.target(ray, this.tolerance, false);
    const uv = this.raycaster.intersectObject(this.sheet, false)[0]?.uv;
    return uv ? this.clamp([uv.x, uv.y]) : null;
  }
  private visible = (p: THREE.Vector3) => this.camera.sees(p, this.sheet);
  private cornerAt(ray: THREE.Ray) {
    if (
      this.tool !== 'grab' ||
      this.layers.locked !== undefined ||
      !this.bench?.spread ||
      this.bench.held
    )
      return null;
    return this.table.corner(ray, this.camera, this.bench.fixed);
  }
  private gripAt(ray: THREE.Ray) {
    if (!this.rim || this.tool !== 'grab' || this.layers.locked !== undefined || this.bench?.held)
      return null;
    const edge = grip(this.rim.hit(ray, 13 / this.scale, false, this.visible), this.size);
    // An edge already lying on top of its partner should lift as a flap.
    if (
      edge &&
      this.mesh &&
      Math.hypot(...this.edgeAxis(edge, this.mesh)) < Math.max(12, 0.025 * this.scale)
    )
      return null;
    return edge;
  }
  private lipAt(ray: THREE.Ray) {
    const b = this.bench,
      m = this.mesh;
    if (!b || !m || this.tool !== 'grab' || !b.lips?.length) return;
    const face = b.panels[this.layers.locked ?? -1];
    const choices = b.lips.filter((s) => !face || contains(face, s.at));
    let best = Infinity,
      result: UV | undefined;
    for (const { at } of choices) {
      const p = this.handles.point(m, at);
      const pixels = ray.distanceToPoint(p) * this.camera.scaleAt(p);
      if (
        pixels < best &&
        pixels < Math.max(18, Math.min(68, this.scale * 0.021)) &&
        (face || this.visible(p) || pixels < 12)
      ) {
        result = at;
        best = pixels;
      }
    }
    return result;
  }
  /** Nearest folded end on the active material face. */
  get flapTip(): UV | undefined {
    const active = this.layers.active,
      face = this.bench?.panels[this.layers.locked ?? -1];
    if (!active || !face) return undefined;
    const d = (p: UV) => Math.hypot(p[0] - active[0], p[1] - active[1]);
    return this.bench?.lips
      ?.filter(({ at }) => contains(face, at))
      .sort((a, b) => d(a.at) - d(b.at))[0]?.at;
  }
  /** Use a single open, measured ridge after the two grips meet. */
  get fullBend() {
    return this.bench?.held?.progress === 1 ? (this.rim?.fullBend() ?? null) : null;
  }
  /** Apply the same material brush as a drag, over the entire measured bend. */
  pressBend() {
    const path = this.fullBend;
    if (!path) return;
    this.cancelGesture();
    const stroke = new BrushPath(null, true);
    for (const p of path) stroke.add(p, Infinity);
    this.callbacks.send({ type: 'commit', op: stroke.sweep(!this.keep) });
  }
  private brush(ray: THREE.Ray, rim: Rim, near?: UV) {
    if (this.bench?.held?.progress === 1 && rim.sharpEdges.length)
      return rim.snap(ray, this.camera, near)?.at ?? null;
    if (this.layers.locked !== undefined) return this.layers.target(ray, this.tolerance, false);
    return rim.brush(ray, this.camera, near);
  }
  private snap(ray: THREE.Ray, alt: boolean) {
    if (!this.wire || alt || !this.mesh || this.navigation.panning || this.together) return null;
    if (this.tool !== 'pin' && this.tool !== 'hold' && !(this.tool === 'refine' && this.refineLine))
      return null;
    const vertex = this.handles.snapVertex(
      this.mesh,
      ray,
      (at) => {
        if (!this.layers.acceptsGrip(at)) return false;
        if (
          this.tool === 'hold' &&
          this.bench?.grips?.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) < 5e-8)
        )
          return false;
        return true;
      },
      this.layers.locked !== undefined,
    );
    return vertex && this.clamp(vertex);
  }
  private lineHit(ray: THREE.Ray, alt: boolean) {
    // Preserve explicit layer locks. An unselected outer edge is also a
    // useful endpoint when the pointer misses it by a few screen pixels.
    const at =
      this.snap(ray, alt) ??
      this.pick(ray) ??
      (this.layers.locked === undefined
        ? this.rim?.hit(ray, 8 / this.scale, false, this.visible)
        : null);
    return at ? this.clamp(at) : null;
  }
  private trackBrush(e: PointerEvent) {
    const sampling =
      this.tool === 'refine' ||
      this.pressure === 'held' ||
      this.pressure === 'squeeze' ||
      this.pressure === 'point' ||
      this.pressure === 'stack';
    this.cursor.hidden =
      ((this.gesture?.type === 'dab' ||
        this.gesture?.type === 'sample' ||
        this.gesture?.type === 'iron') &&
        !this.gesture.stroke.active) ||
      (this.tool === 'refine' && this.refineLine) ||
      (!sampling && this.tool !== 'brush') ||
      this.navigation.panning ||
      e.shiftKey;
    if (this.cursor.hidden) return;
    const g = this.gesture;
    const rim = g?.type === 'press' ? g.rim : this.rim;
    const ray = this.ray(e);
    const guided = this.bench?.held?.progress === 1 && rim?.sharpEdges.length;
    const snap = guided
      ? rim?.snap(ray, this.camera, g?.type === 'press' ? g.stroke.path.at(-1) : undefined)
      : null;
    this.cursor.classList.toggle(
      'bent',
      sampling
        ? !!this.pick(ray)
        : guided
          ? !!snap
          : !!rim?.hit(ray, 17 / this.scale, true, this.visible),
    );
    const r = this.canvas.getBoundingClientRect();
    const ndc = snap?.point.project(this.camera.active);
    this.cursor.style.left = `${ndc ? ((1 + ndc.x) * r.width) / 2 : e.clientX - r.left}px`;
    this.cursor.style.top = `${ndc ? ((1 - ndc.y) * r.height) / 2 : e.clientY - r.top}px`;
    this.cursor.style.width = `${Math.max(16, this.scale * (sampling ? 2 * this.brushRadius : 0.042))}px`;
  }
  private edgeAxis(op: EdgeGrip, m: Mesh): UV {
    // Refinement can leave opposite edges with different node spacing.
    const point = (at: UV) =>
      (this.bench?.spread ? this.table.world(at) : this.handles.point(m, at)).project(
        this.camera.active,
      );
    const d = point(op.target).sub(point(op.at));
    return [(d.x * this.canvas.clientWidth) / 2, (-d.y * this.canvas.clientHeight) / 2];
  }

  private labels(m: Mesh, grips: UV[]) {
    if (!grips.length) return [];
    return handLabels(
      grips.map((p) => this.handles.point(m, p)),
      this.camera,
      this.canvas.clientWidth,
      this.canvas.clientHeight,
      this.visible,
    );
  }
  private down = (e: PointerEvent) => {
    this.finishMotion?.();
    if (
      this.gesture ||
      !this.mesh ||
      !this.bench ||
      !this.rim ||
      !e.isPrimary ||
      ![0, 1, 2].includes(e.button)
    )
      return;
    const pan = e.button !== 0 || e.shiftKey || this.navigation.panning;
    if (pan) this.layers.depth.clear();
    const base = { id: e.pointerId, x: e.clientX, y: e.clientY };
    const ray = this.ray(e);
    this.hoverCorner = null;
    this.hoverEdge = null;
    this.hoveredPin = null;
    this.hoveredPanel = undefined;
    this.callbacks.hint('');
    this.snapped = null;
    // A reply can install a new mesh between paints. Hit-test against
    // its locks even when the next animation frame has not run yet.
    if (this.frame && !pan && this.bench.anchors.length) {
      this.handles.supports(
        this.mesh,
        this.bench.anchors.map((a) => a.at),
        null,
      );
    }
    const hand = this.bench.hand;
    const lip = e.altKey ? undefined : this.lipAt(ray);
    const grips = this.bench.grips ?? [];
    // A deliberate material pick takes precedence over both the lock
    // centre and its protective halo, even after releasing the modifier.
    const pinDepth = this.tool === 'pin' ? this.layers.depth.at(e) : null;
    const throughPin = this.tool === 'pin' && (e.altKey || !!pinDepth);
    const pin =
      !throughPin &&
      !pan &&
      !hand &&
      !this.bench.held &&
      !e.altKey &&
      this.layers.locked === undefined &&
      ['pin', 'clamp', 'grab', 'pull'].includes(this.tool)
        ? this.bench.anchors[this.handles.releaseAt(ray)]
        : undefined;
    if (!pan && hand && this.tool === 'brush' && this.pick(ray)) {
      this.callbacks.send({
        type: 'commit',
        op: { op: 'lower', points: [hand.at], adaptive: true, dense: true, quality: true },
      });
      return;
    }
    if (this.tool === 'fold') {
      const add = e.button === 0 && e.shiftKey && this.fold.selecting && !this.navigation.panning;
      if ((!pan || add) && this.fold.down(ray, this.bench, this.tolerance, e.altKey, add)) {
        this.invalidate();
        return;
      }
    } else if (
      !pan &&
      this.tool === 'pick' &&
      this.layers.pickSite((p) => this.camera.screenDistance(ray, p), true)
    ) {
      this.invalidate();
      return;
    } else if (pin) {
      this.gesture = { ...base, type: 'unpin', at: pin.at, panel: pin.panel };
    } else if (!pan && this.tool === 'refine' && this.refineLine) {
      const a = this.lineHit(ray, e.altKey);
      if (a) this.gesture = { ...base, type: 'line', a, b: null };
    } else if (!pan && this.pressure === 'stack') {
      const at = this.pick(ray);
      if (at) {
        const r = this.canvas.getBoundingClientRect();
        const stroke = new StackStroke(at, this.brushRadius, this.mesh, (p) => {
          p.project(this.camera.active);
          return p.set(r.left + ((1 + p.x) * r.width) / 2, r.top + ((1 - p.y) * r.height) / 2, 0);
        });
        this.gesture = { ...base, type: 'iron', stroke };
      }
    } else if (
      !pan &&
      (this.pressure === 'point' ||
        this.pressure === 'held' ||
        this.pressure === 'squeeze' ||
        this.tool === 'refine')
    ) {
      const depth = this.pressure === 'squeeze' ? this.layers.depth.at(e) : null;
      const at = depth ?? this.pick(ray);
      if (depth) this.layers.depth.clear();
      const panel = this.bench.panels[this.layers.locked ?? -1];
      if (at)
        this.gesture = {
          ...base,
          type: this.tool === 'refine' ? 'sample' : 'dab',
          locked: !!panel,
          through: !!depth,
          stroke: new PointStroke(
            this.clamp(at),
            panel ? [panel] : this.bench.panels,
            this.brushRadius,
          ),
        };
    } else if (!pan && this.tool === 'hold') {
      const depth = this.layers.depth.at(e);
      const m = this.mesh;
      const rect = this.canvas.getBoundingClientRect();
      const labels = this.labels(m, grips);
      // A hidden finger's badge may be offset. Only a deliberate depth
      // pick can reach it at the contact itself, under a front badge.
      if (depth) {
        for (const label of labels) {
          label.x = label.contactX;
          label.y = label.contactY;
        }
      }
      let index = handAt(labels, e.clientX - rect.left, e.clientY - rect.top, (i) => {
        const p = grips[i];
        // Together edits only existing numbered contacts. A layer lock
        // still directs new grips, but cannot isolate one of these goals.
        return !!p && (this.together || this.layers.acceptsGrip(p));
      });
      // A deliberate depth pick or an active layer lock must always win.
      // In direct Hold a visible pin cannot itself take a second grip.
      if (
        index < 0 &&
        !this.together &&
        !depth &&
        !e.altKey &&
        this.layers.locked === undefined &&
        grips.length === 1 &&
        grips[0]
      ) {
        const pin = this.bench.anchors[this.handles.pinAt(ray)];
        if (pin && !pin.panel) {
          const origin = this.handles.point(m, grips[0]);
          const target = this.handles.point(m, pin.at);
          const plan = this.plan;
          this.callbacks.pinTarget?.();
          if (plan.aimAtPin(origin, target, e.shiftKey)) {
            this.callbacks.staged?.(plan.steps);
            this.callbacks.hint(
              'Drag the waypoint to shape the lift · Enter to move · Esc to cancel',
            );
            this.invalidate();
          } else {
            this.callbacks.hint('Choose a pin farther from the grip or draw a shorter path.');
          }
          return;
        }
      }
      // Filter the badges against the inspected material before consuming
      // the one-shot target. A finger in front must stay in place.
      this.layers.depth.clear();
      let target: THREE.Vector3 | undefined;
      let step: number | undefined;
      if (index < 0 && this.together && !this.pairing) {
        let best = 11;
        for (const [i, uv] of grips.entries()) {
          const origin = this.handles.point(m, uv);
          const goal = this.plan.goal(i, origin);
          const d = goal ? this.camera.screenDistance(ray, goal) : Infinity;
          if (d < best || (d === best && step !== undefined)) {
            index = i;
            target = goal;
            step = undefined;
            best = d;
          }
          for (const control of this.plan.waypoints(i, origin)) {
            const distance = this.camera.screenDistance(ray, control.point);
            if (distance >= Math.min(best, 8)) continue;
            index = i;
            target = control.point;
            step = control.step;
            best = distance;
          }
        }
      }
      const moving = grips[index];
      if (this.together) {
        if (moving && this.pairing) this.gesture = { ...base, type: 'pair', finger: index };
        else if (moving) {
          const origin = this.handles.point(m, moving);
          this.gesture = {
            ...base,
            type: 'plan',
            finger: index,
            step,
            origin,
            start: target ?? origin,
            depth: 0,
            active: false,
          };
        }
      } else {
        const at =
          moving ??
          depth ??
          this.snap(ray, e.altKey) ??
          this.pick(ray) ??
          (this.layers.locked === undefined
            ? this.rim.hit(ray, this.tolerance, false, this.visible)
            : null);
        if (at) {
          if (!moving && grips.length >= MAX_FINGERS) {
            this.callbacks.hint('Drag a numbered hand or click it to let go.');
            return;
          }
          this.gesture = {
            ...base,
            type: 'bend',
            at: this.clamp(at),
            origin: moving ? this.handles.point(m, at) : this.handles.surfacePoint(m, at),
            depth: 0,
            active: false,
            finger: moving ? index : grips.length,
            ...(!moving ? { initial: m } : {}),
            hand: moving ? 'move' : 'new',
          };
        }
      }
    } else if (!pan && lip && (!hand || hand.spread < 1)) {
      const action = hand?.lift === 1 ? 'spread' : 'lift';
      const initial = hand?.[action] ?? 0;
      this.gesture = {
        ...base,
        type: 'lip',
        at: lip,
        action,
        initial,
        progress: initial,
        travel: Math.max(36, Math.min(120, this.scale * 0.036)),
      };
    } else if (hand) {
      this.gesture = { ...base, type: 'orbit', pan };
    } else if (
      this.tool === 'pick' &&
      e.shiftKey &&
      e.button === 0 &&
      this.layers.down(ray, this.tolerance, true)
    ) {
      this.invalidate();
      return;
    } else if (!pan && this.tool === 'angle') {
      if (this.angles.pick(ray, 12 / this.scale, this.bench.panels[this.layers.locked ?? -1]))
        return;
    } else if (!pan && this.layers.editing) {
      const picking = this.tool === 'pick';
      const locked =
        picking && this.layers.locked !== undefined
          ? this.layers.target(ray, this.tolerance, false)
          : null;
      if (locked) {
        this.gesture = { ...base, type: 'select', at: this.clamp(locked), ray: ray.clone() };
      } else if (this.layers.down(ray, this.tolerance)) {
        this.invalidate();
        if (picking) return;
        this.gesture = { ...base, type: 'guide' };
      }
    } else if (!pan && this.tool === 'brush') {
      // A tap loads the visible face, while strokes follow the ridge
      // under the brush. Never redirect a locked pick onto another flap.
      const tap =
        this.bench.held || this.bench.spread
          ? null
          : (this.pick(ray) ??
            (this.layers.locked === undefined
              ? this.rim.hit(ray, 10 / this.scale, false, this.visible)
              : null));
      const at = this.brush(ray, this.rim) ?? tap;
      if (at || (this.bench.held && this.pick(ray)))
        this.gesture = {
          ...base,
          type: 'press',
          tap,
          stroke: new BrushPath(at && this.clamp(at), !!this.bench.held),
          rim: this.rim,
        };
    } else if (!pan && !this.bench.held) {
      const corner = e.altKey ? null : this.cornerAt(ray);
      const edge = corner || e.altKey ? null : this.gripAt(ray);
      const index = !throughPin && this.layers.locked === undefined ? this.handles.pinAt(ray) : -1;
      const anchor = pinDepth
        ? nearestPin(this.bench.anchors, pinDepth, Math.min(0.002, 7 / this.scale))
        : this.bench.anchors[index];
      const handle =
        this.layers.locked === undefined && this.tool !== 'pin' && this.tool !== 'clamp'
          ? this.handles.gripAt(ray)
          : null;
      const rim = this.tool === 'pin' || this.tool === 'pull' || (this.tool === 'grab' && e.altKey);
      const at =
        handle ??
        pinDepth ??
        this.snap(ray, e.altKey) ??
        this.pick(ray) ??
        (rim && this.layers.locked === undefined
          ? this.rim.hit(ray, this.tolerance, false, this.visible)
          : null);
      if (this.tool === 'pin' || this.tool === 'clamp') {
        if (pinDepth) this.layers.depth.clear();
        if (anchor || at) {
          if (anchor) {
            // A lock halo may be visible over a nearby potential pin. Require
            // a deliberate click in its centre before removing a constraint.
            const point = this.layers.position(anchor.at);
            if (!pinDepth && point && ray.distanceToPoint(point) * this.camera.scaleAt(point) > 7) {
              this.callbacks.hint(
                'Click the centre of the lock to release it. Alt-click to pin nearby.',
              );
              return;
            }
          } else if (
            at &&
            this.tool === 'pin' &&
            (this.bench.fixed.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < 5e-8) ||
              this.bench.anchors.some((a) => a.region && contains(a.region, at)))
          ) {
            this.callbacks.hint('Already fixed. Choose another point or click the lock.');
            return;
          }
          const pin = anchor ?? { at: this.clamp(at ?? [0, 0]), panel: this.tool === 'clamp' };
          this.callbacks.send({
            type: 'commit',
            op: {
              at: pin.at,
              panel: pin.panel,
              op: 'anchor',
              ...(!anchor && !pin.panel ? { exact: true } : {}),
            },
          });
          return;
        }
      } else if (corner) {
        this.gesture = { ...base, type: 'point', at: corner, table: this.table, op: null };
      } else if (edge) {
        this.gesture = { ...base, type: 'edge', op: edge, axis: this.edgeAxis(edge, this.mesh) };
      } else if (at) {
        const origin = this.handles.point(this.mesh, at);
        this.gesture = {
          ...base,
          type: 'bend',
          at: this.clamp(at),
          origin,
          depth: 0,
          active: false,
        };
      }
    }
    this.gesture ??= { ...base, type: 'orbit', pan };
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.style.setProperty('--paper-cursor', 'grabbing');
    this.invalidate();
  };
  private bend(g: Extract<Gesture, { type: 'bend' | 'plan' }>, e: MouseEvent, final: boolean) {
    const dx = e.clientX - g.x,
      dy = g.y - e.clientY;
    if (g.type === 'plan') {
      if (Math.hypot(dx, dy) >= 4 || Math.abs(g.depth) >= 1e-6) g.active = true;
      if (g.active) {
        const grips = this.bench?.grips;
        if (
          final &&
          this.plan.arc &&
          g.step === undefined &&
          !e.altKey &&
          !g.depth &&
          grips &&
          this.mesh
        ) {
          const pin = this.bench?.anchors[this.handles.pinAt(this.ray(e))];
          if (
            pin &&
            !pin.panel &&
            this.plan.aimFinger(
              g.finger,
              grips.length,
              g.origin,
              this.handles.point(this.mesh, pin.at),
              e.shiftKey,
            )
          ) {
            this.callbacks.staged?.(this.plan.steps);
            const low = this.plan.goal(g.finger, g.origin, 0);
            this.callbacks.hint(
              low && low.z < 0
                ? 'The arc reaches below the table · Raise the waypoint or lift the sheet first'
                : 'Drag another finger · Alt + scroll on a number to adjust timing',
            );
            this.invalidate();
            return;
          }
        }
        const d = new THREE.Vector3(...this.camera.handDelta(dx, dy, g.start, g.depth, false));
        const delta = d.add(g.start).sub(g.origin).clampLength(0, 0.4).toArray();
        if (g.step === undefined) this.plan.set(g.finger, delta);
        else this.plan.moveWaypoint(g.finger, g.step, delta);
      } else if (final && g.step === undefined) this.plan.set(g.finger);
      this.invalidate();
      return;
    }
    if (!g.active && Math.hypot(dx, dy) < (g.hand ? 4 : 2) && Math.abs(g.depth) < 1e-6) {
      if (final && g.hand)
        this.callbacks.send({
          type: 'commit',
          op:
            g.hand === 'move'
              ? { op: 'letgo', at: g.at }
              : { op: 'hold', at: g.at, path: [[0, 0, 0]] },
        });
      return;
    }
    if (!g.active) {
      g.active = true;
      this.callbacks.pull.start(g.at, [], !!g.hand);
    }
    const d = g.hand
      ? this.camera.handDelta(dx, dy, g.origin, g.depth, this.lift && g.hand === 'new')
      : this.camera.pullDelta(dx, dy, g.origin, g.depth, this.lift);
    g.target = g.origin.clone().add(new THREE.Vector3(...d));
    this.callbacks.pull.move(d);
    if (final) this.callbacks.pull.end();
    this.invalidate();
  }
  private drag(e: PointerEvent, g: Gesture, final: boolean) {
    const dx = e.clientX - g.x,
      dy = e.clientY - g.y;
    if (g.type === 'orbit') {
      if (g.pan) this.camera.pan(dx, dy);
      else {
        this.camera.orbit(dx, dy);
        if (dx || dy) this.layers.clearProjectedJoins();
      }
      g.x = e.clientX;
      g.y = e.clientY;
    } else if (g.type === 'pair') {
      if (Math.hypot(dx, dy) >= 5) this.endGesture();
      else if (final) this.pairFinger(g.finger);
    } else if (g.type === 'line') {
      g.b = this.lineHit(this.ray(e), e.altKey);
      if (final) {
        const travel = Math.hypot(dx, dy);
        if (!this.lineStart && travel < 3) {
          this.lineStart = g.a;
          this.callbacks.hint('Pick the other end · Switch layers if needed · Esc cancels');
        } else {
          const op = meshLine(g.a, g.b, travel, this.lineStart);
          if (op) {
            if (this.callbacks.send({ type: 'commit', op })) this.lineStart = undefined;
          } else this.callbacks.hint('Pick two distinct points on the paper.');
        }
      }
    } else if (g.type === 'unpin') {
      if (Math.hypot(dx, dy) >= 4) this.endGesture();
      else if (final)
        this.callbacks.send({ type: 'commit', op: { op: 'anchor', at: g.at, panel: g.panel } });
    } else if (g.type === 'iron') {
      g.stroke.trace(g.x, g.y, dx, dy, this.scale, (clientX, clientY) =>
        this.pick(this.ray({ clientX, clientY })),
      );
      g.x = e.clientX;
      g.y = e.clientY;
      if (!g.stroke.active) this.cursor.hidden = true;
      if (final) this.callbacks.send({ type: 'commit', op: g.stroke.operation(this.keep) });
    } else if (g.type === 'dab' || g.type === 'sample') {
      // Probe between sparse events. A pointer crossing an edge or a hole
      // must never draw a material chord into the next visible layer.
      const count = Math.ceil(Math.hypot(dx, dy) / 4);
      for (let i = 1; i <= count; i++) {
        const probe = this.ray({
          clientX: g.x + (dx * i) / count,
          clientY: g.y + (dy * i) / count,
        });
        const at =
          g.type === 'dab' && g.through
            ? this.layers.nearby(probe, g.stroke.tip)
            : this.pick(probe);
        if (!g.stroke.add(at && this.clamp(at), Math.hypot(dx, dy) / (count * this.scale))) break;
      }
      g.x = e.clientX;
      g.y = e.clientY;
      if (!g.stroke.active) this.cursor.hidden = true;
      if (final) {
        const dab = g.stroke.operation();
        const op: Op =
          g.type === 'dab'
            ? this.pressure === 'squeeze'
              ? { op: 'squeeze', path: dab.path, radius: dab.radius, bounded: true }
              : dab
            : {
                ...dab,
                op: 'refine',
                relax: true,
                points: g.locked ? dab.path.slice(0, 1) : [],
                quality: true,
              };
        this.callbacks.send({ type: 'commit', op });
      }
    } else if (g.type === 'select') {
      if (Math.hypot(dx, dy) < 4) {
        if (final) this.layers.down(g.ray, this.tolerance);
        return;
      }
      if (!this.mesh) return;
      const grips = this.bench?.grips ?? [];
      if (grips.length >= MAX_FINGERS) {
        this.callbacks.hint('Use Hold to move or release a finger.');
        this.endGesture();
        return;
      }
      const move: Gesture = {
        type: 'bend',
        id: g.id,
        x: g.x,
        y: g.y,
        at: g.at,
        active: false,
        origin: grips.length
          ? this.handles.surfacePoint(this.mesh, g.at)
          : this.handles.point(this.mesh, g.at),
        ...(grips.length ? { hand: 'new' as const, finger: grips.length, initial: this.mesh } : {}),
        depth: 0,
      };
      this.gesture = move;
      this.bend(move, e, final);
    } else if (g.type === 'lip') {
      const amount = Math.max(0, Math.hypot(dx, dy) - 4) / g.travel;
      const progress = Math.min(1, g.initial + Math.round(10 * amount) / 10);
      if (progress > g.initial) {
        if (final || progress !== g.progress)
          this.callbacks.send({
            type: final ? 'commit' : 'preview',
            op: { op: g.action, at: g.at, progress },
          });
      } else if (g.progress > g.initial) this.callbacks.send({ type: 'cancel' });
      g.progress = progress;
    } else if (g.type === 'guide') {
      if (final) this.layers.up(this.ray(e), this.tolerance, Math.hypot(dx, dy) > 4);
      else this.layers.hover(this.ray(e), this.tolerance);
    } else if (g.type === 'bend' || g.type === 'plan') this.bend(g, e, final);
    else if (g.type === 'point') {
      const snap = g.op?.progress === 1 ? g.op.target : null;
      const op =
        Math.hypot(dx, dy) < 4 ? null : g.table.move(g.at, this.ray(e), this.camera, snap, final);
      if (op) {
        if (final || snap !== op.target)
          this.callbacks.send({ type: final ? 'commit' : 'preview', op });
      } else if (g.op) this.callbacks.send({ type: 'cancel' });
      g.op = op;
    } else if (g.type === 'edge') {
      const progress = reach(dx, dy, g.axis);
      if (progress > 0.045) {
        if (final || progress !== g.op.progress) {
          g.op = { ...g.op, progress };
          this.callbacks.send({ type: final ? 'commit' : 'preview', op: g.op });
        }
      } else if (g.op.progress > 0) {
        g.op = { ...g.op, progress: 0 };
        this.callbacks.send({ type: 'cancel' });
      }
    } else {
      if (g.tap && Math.hypot(dx, dy) < 4) {
        if (final)
          this.callbacks.send({
            type: 'commit',
            op: {
              op: 'lower',
              points: [this.clamp(g.tap)],
              adaptive: true,
              dense: true,
              quality: true,
            },
          });
        return;
      }
      g.tap = null;
      const at = this.brush(this.ray(e), g.rim, g.stroke.path.at(-1));
      if (g.stroke.add(at && this.clamp(at), Math.hypot(dx, dy) / this.scale)) {
        g.x = e.clientX;
        g.y = e.clientY;
      } else if (!final) return;
      if (!g.stroke.path.length) {
        if (final) this.callbacks.hint('Move closer to the bend and try again.');
        return;
      }
      const op = g.stroke.sweep(final && !this.keep);
      this.callbacks.send({ type: final ? 'commit' : 'preview', op });
    }
    this.invalidate();
  }
  private move = (e: PointerEvent) => {
    this.trackBrush(e);
    const g = this.gesture;
    if (g) {
      if (g.id !== e.pointerId) return;
      // Browsers can batch a quick reversal into a single pointermove.
      // Let the same bounded tail preserve it even before the next paint.
      if (g.type === 'bend' && g.hand) {
        for (const sample of e.getCoalescedEvents?.() ?? []) this.bend(g, sample, false);
      } else if (g.type === 'iron') {
        for (const sample of e.getCoalescedEvents?.() ?? []) this.drag(sample, g, false);
      }
      this.drag(e, g, false);
      return;
    }
    const ray = this.ray(e);
    this.snapped = this.layers.depth.at(e) ? null : this.snap(ray, e.altKey || e.shiftKey);
    if (this.tool === 'brush' || this.tool === 'refine') {
      if ((this.tool === 'refine' && this.refineLine) || this.pressure === 'squeeze')
        this.invalidate();
      this.canvas.style.setProperty('--paper-cursor', 'crosshair');
      return;
    }
    this.hover = ray.clone();
    if (this.tool === 'pin' || this.tool === 'clamp') {
      const at = this.layers.depth.at(e) ?? this.snapped ?? this.pick(ray);
      this.hoveredPin = this.tool === 'pin' ? at : null;
      this.hoveredPanel =
        this.tool === 'clamp' && at
          ? this.bench?.panels.find((poly) => contains(poly, at))
          : undefined;
    }
    const free = e.altKey || e.shiftKey || this.navigation.panning;
    this.hoverCorner = free ? null : (this.lipAt(ray) ?? this.cornerAt(ray));
    this.hoverEdge = free || this.hoverCorner ? null : this.gripAt(ray);
    if (this.tool === 'fold' && this.bench) {
      if (this.navigation.panning) this.fold.leave();
      else this.fold.hover(ray, this.bench, e.altKey);
    }
    if (this.tool === 'angle')
      this.angles.hover(ray, 12 / this.scale, this.bench?.panels[this.layers.locked ?? -1]);
    const site =
      !free &&
      this.tool === 'pick' &&
      this.layers.pickSite((p) => this.camera.screenDistance(ray, p));
    if (!site && this.layers.editing) this.layers.hover(ray, this.tolerance);
    const pointer =
      site ||
      (!free &&
        !this.bench?.held &&
        !this.bench?.hand &&
        this.layers.locked === undefined &&
        ['pin', 'grab', 'pull', 'clamp'].includes(this.tool) &&
        this.handles.releaseAt(ray) >= 0)
        ? 'pointer'
        : this.navigation.panning || e.shiftKey
          ? 'move'
          : this.tool === 'grab' || this.tool === 'pull' || this.tool === 'hold'
            ? 'grab'
            : 'crosshair';
    this.canvas.style.setProperty('--paper-cursor', pointer);
    this.invalidate();
  };
  private up = (e: PointerEvent) => {
    if (this.gesture?.id !== e.pointerId) return;
    this.drag(e, this.gesture, true);
    this.endGesture();
  };
  private endGesture() {
    const id = this.gesture?.id;
    this.gesture = null;
    this.hoverCorner = null;
    this.hoverEdge = null;
    if (id !== undefined && this.canvas.hasPointerCapture(id))
      this.canvas.releasePointerCapture(id);
    this.canvas.style.setProperty('--paper-cursor', 'grab');
    this.invalidate();
  }
  // Local strokes may retain partial progress. A stack press can release
  // the user's fingers, so cancellation must never commit it.
  private interrupt = (event: Event) => {
    const g = this.gesture;
    if (event instanceof PointerEvent && event.pointerId !== g?.id) return;
    if (g?.type === 'dab' && this.pressure === 'held') {
      this.endGesture();
      this.callbacks.send({ type: 'commit', op: g.stroke.operation() });
    } else if (g?.type === 'press' && g.stroke.held && g.stroke.path.length) {
      this.endGesture();
      this.callbacks.send({ type: 'commit', op: g.stroke.sweep(false) });
    } else this.cancelGesture();
  };
  /** Resolve pressure hits in original stock coordinates, including rim picks. */
  pressurePoints() {
    return this.layers.points().map((at) => this.clamp(at));
  }
  /** Abort an uncommitted motion, restoring the acknowledged sheet. */
  cancelGesture() {
    const g = this.gesture,
      had = this.layers.reset(),
      planned = this.clearPlan();
    this.endGesture();
    this.callbacks.pull.stop();
    if (
      g &&
      (g.type === 'lip' ||
        g.type === 'point' ||
        g.type === 'edge' ||
        g.type === 'bend' ||
        g.type === 'press')
    )
      this.callbacks.send({ type: 'cancel' });
    return !!g || had || planned;
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 0 ? 1 : 16);
    if (this.gesture?.type === 'bend' || this.gesture?.type === 'plan') {
      const g = this.gesture;
      const limit = 0.25;
      const amount = g.type === 'plan' || g.hand ? (e.shiftKey ? 0.000005 : 0.00004) : 0.00018;
      g.depth = THREE.MathUtils.clamp(g.depth - delta * amount, -limit, limit);
      this.bend(g, e, false);
      return;
    }
    if (this.gesture) return;
    const grips = this.bench?.grips;
    if (
      this.tool === 'hold' &&
      this.together &&
      this.plan.arc &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      grips &&
      grips.length > 1 &&
      this.mesh
    ) {
      const box = this.canvas.getBoundingClientRect();
      const index = handAt(
        this.labels(this.mesh, grips),
        e.clientX - box.left,
        e.clientY - box.top,
        () => true,
      );
      if (index >= 0) {
        const phase = this.plan.retime(index, delta);
        this.callbacks.hint(
          phase
            ? `Finger ${index + 1} reaches its waypoint at ${Math.round(100 * phase)}% · Scroll up for earlier`
            : 'Set a waypoint for this finger first',
        );
        this.invalidate();
        return;
      }
    }
    if (
      (this.tool === 'hold' || this.tool === 'pin' || this.pressure === 'squeeze') &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !this.together &&
      !this.navigation.panning &&
      this.layers.locked === undefined
    ) {
      this.finishMotion?.();
      this.snapped = null;
      this.layers.depth.scroll(
        this.ray(e),
        e,
        delta,
        e.timeStamp,
        this.tool === 'hold' || this.tool === 'pin' ? this.tool : 'squeeze',
      );
      this.invalidate();
      return;
    }
    this.layers.depth.clear();
    if (this.tool === 'angle' && !e.ctrlKey && !e.metaKey && this.angles.scroll(delta, e.shiftKey))
      return;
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
    this.layers.clearProjectedJoins();
    this.invalidate();
  };
}
