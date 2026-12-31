import { type Ray, Raycaster, type Scene, Vector2, type Vector3 } from 'three';
import { element } from './bench';
import type { PaperCamera } from './camera';
import type { LayerEditor } from './layer-editor';
import type { LayerPick } from './layer-pick';
import { LayerView } from './layer-view';
import type { Bench, Mesh, Turn, UV } from './protocol';
import { type FoldPoint, foldAnchors, foldAxis, makeTurn, snapFold } from './turn';

const button = (id: string) => element<HTMLButtonElement>(id);

/** A guided edit is local to one accepted snapshot. Only Apply writes history. */
export class FoldControl {
  private readonly guides: LayerView;
  private readonly degrees = element<HTMLInputElement>('foldDegrees');
  private readonly scopeInput = element<HTMLSelectElement>('foldScope');
  private readonly inside = element<HTMLInputElement>('foldInside');
  private readonly apply = button('foldApply');
  private readonly axis: FoldPoint[] = [];
  private target: FoldPoint | null = null;
  private anchors: FoldPoint[] = [];
  private source: LayerPick | null = null;
  private pose = -1;
  private match = false;
  private enabled = false;
  private pending = false;
  private upcoming: { op: Turn; degrees: number; redo: () => boolean } | null = null;
  private prompt = '';

  /** Share the studio's camera and layer selection, including hidden depths. */
  constructor(
    world: Scene,
    private readonly layers: LayerEditor,
    private readonly camera: PaperCamera,
    private readonly visible: (p: Vector3) => boolean,
    private readonly changed: () => void,
    private readonly commit: (op: Turn) => boolean,
  ) {
    this.guides = new LayerView(world);
    for (const mode of ['foldAxis', 'foldMatch']) {
      button(mode).onclick = () => {
        this.source = null;
        this.match = mode === 'foldMatch';
        this.changed();
      };
    }
    button('foldOnly').onclick = () => {
      layers.only();
      this.changed();
    };
    button('foldReset').onclick = () => {
      this.clearMarks();
      this.changed();
    };
    this.scopeInput.onchange = () => {
      if (this.scope === 'sheet') layers.clear();
      this.changed();
    };
    this.degrees.oninput = () => this.changed();
    button('foldReverse').onclick = () => {
      if (Number.isFinite(this.degrees.valueAsNumber))
        this.degrees.value = String(-this.degrees.valueAsNumber);
      this.changed();
    };
    this.inside.onchange = () => this.changed();
    this.apply.onclick = () => {
      const op = this.command();
      if (!this.enabled || this.pending || !op) return;
      this.pending = this.upcoming?.op === op ? this.upcoming.redo() : this.commit(op);
      this.refresh();
    };
  }
  private get scope(): Turn['scope'] {
    const scope = this.scopeInput.value;
    return scope === 'sheet' || scope === 'stack' ? scope : 'flap';
  }
  /** Accept layer selections only once both axis samples have been placed. */
  get selecting() {
    return this.enabled && this.axis.length === 2 && this.scope !== 'sheet';
  }
  /** Activate the fold editor without altering the document. */
  enable(on: boolean) {
    if (this.enabled === on) return;
    this.enabled = on;
    this.reset();
    if (!on) this.guides.clear();
  }
  /** Inspect the next recorded fold on this prefix without editing the file.
   * Capture the redo action so unchanged numeric values never truncate history. */
  preview(op: Turn, redo: () => boolean) {
    if (!this.enabled) return false;
    this.reset();
    const start = this.layers.position(op.a),
      end = this.layers.position(op.b);
    if (!start || !end) return false;
    const axis = foldAxis(start, end, !!op.match);
    const rayThrough = (point: Vector3) => {
      const p = point.clone().project(this.camera.active);
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(p.x, p.y), this.camera.active);
      return ray.ray;
    };
    if (
      op.scope !== 'sheet' &&
      !this.layers.restoreSeeds(op.points, rayThrough, (p) => axis?.side(p) ?? 1)
    )
      return false;
    this.axis.push({ at: [...op.a], point: start }, { at: [...op.b], point: end });
    const degrees = Number(((op.angle * 180) / Math.PI).toPrecision(12));
    this.upcoming = { op, degrees, redo };
    this.degrees.value = String(degrees);
    this.scopeInput.value = op.scope;
    this.inside.checked = !!op.inside;
    this.match = !!op.match;
    this.changed();
    return true;
  }
  /** Clear snapshot-dependent coordinates, keeping repeatable tool settings. */
  reset() {
    this.upcoming = null;
    this.clearMarks();
  }
  private clearMarks() {
    this.axis.length = 0;
    this.target = null;
    this.source = null;
    this.pending = false;
    if (this.enabled || this.layers.selected.length) this.layers.clear();
  }
  /** Preserve the entire failed draft for correction. */
  rejected() {
    this.pending = false;
    this.refresh();
  }
  private seeds() {
    return this.layers.turnSeeds.flatMap((at) => {
      const point = this.layers.position(at);
      return point ? [{ at, point }] : [];
    });
  }
  private command() {
    const seeds = this.seeds();
    if (seeds.length !== this.layers.selected.length) return null;
    const saved = this.upcoming;
    const degrees = this.degrees.valueAsNumber;
    const same = (a: UV | undefined, b: UV | undefined) =>
      !!a && !!b && a[0] === b[0] && a[1] === b[1];
    // Compare material samples, not projected dots or the layer browsed
    // with Next. Reuse the exact input radians when other fields change.
    if (saved && degrees === saved.degrees) {
      const op = saved.op;
      if (
        this.scope === op.scope &&
        this.match === !!op.match &&
        this.inside.checked === !!op.inside &&
        same(this.axis[0]?.at, op.a) &&
        same(this.axis[1]?.at, op.b) &&
        (op.scope === 'sheet' ||
          (seeds.length === op.points.length && seeds.every((s, i) => same(s.at, op.points[i]))))
      )
        return op;
    }
    const edit = makeTurn(
      this.axis,
      seeds,
      this.degrees.valueAsNumber,
      this.scope,
      this.match,
      this.inside.checked,
    );
    if (edit && saved) {
      if (degrees === saved.degrees) edit.angle = saved.op.angle;
      if (edit.scope === 'sheet' && saved.op.scope === 'sheet')
        edit.points = saved.op.points.map((at) => [...at]);
    }
    return edit;
  }
  /** Refresh accessible prompts and enforce the same conditions as Apply. */
  refresh() {
    if (!this.enabled) return;
    const angle = this.degrees.valueAsNumber;
    const sheet = this.scope === 'sheet';
    const tuck = !sheet && Math.abs(angle) === 180;
    if (!tuck) this.inside.checked = false;
    element('insideRow').hidden = !tuck;
    button('foldAxis').setAttribute('aria-pressed', String(!this.match));
    button('foldMatch').setAttribute('aria-pressed', String(this.match));
    button('foldReset').disabled = !this.axis.length || this.pending;
    const valid = this.command();
    const original = !!valid && valid === this.upcoming?.op;
    this.apply.disabled = this.pending || !valid;
    this.apply.textContent = original ? 'Next step' : this.upcoming ? 'Apply edit' : 'Apply';
    this.apply.title = original
      ? 'Continue without replacing any later steps'
      : this.upcoming
        ? 'Replace this and all later steps'
        : 'Apply this geometric fold';
    const count = this.layers.selected.length;
    let prompt: string;
    if (this.pending) prompt = 'Applying fold…';
    else if (original) prompt = 'Preview · Next step keeps the recording · Esc exits';
    else if (this.upcoming && valid) prompt = 'Applying this edit replaces the remaining steps';
    else if (!Number.isFinite(angle) || !angle || Math.abs(angle) > 180)
      prompt = 'Enter a nonzero angle from −180° to 180°';
    else if (this.axis.length === 0)
      prompt = this.match ? 'Choose the point to match' : 'Choose the start of the fold line';
    else if (this.axis.length === 1)
      prompt = this.match
        ? 'Choose its destination · The fold line bisects the gap'
        : this.anchors.some((p) => p.bisector)
          ? 'Choose another point · Blue dots bisect corner angles'
          : 'Choose a second point on the fold line';
    else if (sheet) prompt = 'Apply to turn the whole model about this line';
    else if (!count)
      prompt =
        this.scope === 'stack'
          ? 'Click the side to move · All layers on that side will fold'
          : 'Click the flap to move · Click again to deselect';
    else if (!valid) prompt = 'Choose faces on the same side, clear of the fold line';
    else if (!this.layers.isSelected)
      prompt = 'Only moves this layer alone · Add includes it with the others';
    else if (this.scope === 'stack') prompt = 'Apply to fold every layer on this side';
    else if (this.layers.selection.count > 1)
      prompt = 'Next finds a hidden layer · Apply folds the selection';
    else prompt = 'Apply to fold · Click another face to include it';
    this.prompt = prompt;
    element('hint').textContent = prompt;
  }
  /** Stop showing the last hover when the pointer leaves the paper workspace. */
  leave() {
    if (this.enabled && this.target?.bisector) element('hint').textContent = this.prompt;
    this.target = null;
  }
  private targets(panels: Bench['panels']) {
    const pick = this.layers.pick;
    if (this.source !== pick || this.pose !== pick.pose) {
      this.source = pick;
      this.pose = pick.pose;
      this.anchors = foldAnchors(pick, panels, this.match ? undefined : this.axis[0]?.point);
    }
    return this.anchors;
  }
  /** Locate construction handles through the active lens in CSS pixels. */
  hover(ray: Ray, b: Bench, free: boolean) {
    this.leave();
    if (this.pending || this.axis.length === 2) return;
    const snap = free
      ? undefined
      : snapFold(ray, this.targets(b.panels), (p) => this.camera.scaleAt(p), this.visible);
    this.target = snap ?? this.layers.pick.hits(ray)[0] ?? null;
    if (snap?.bisector) element('hint').textContent = 'Angle bisector · Click to use this point';
  }
  /** Resolve a click, leaving background gestures for camera navigation. */
  down(ray: Ray, b: Bench, tolerance: number, free: boolean, add: boolean) {
    if (this.pending) return true;
    if (this.axis.length === 2) return this.selecting && this.layers.down(ray, tolerance, add);
    this.hover(ray, b, free);
    const next = this.target;
    if (!next) return false;
    const a = this.axis[0];
    if (a && !foldAxis(a.point, next.point, this.match)) {
      element('hint').textContent = 'Choose a different point in the table plane';
      return true;
    }
    this.axis.push(next);
    this.source = null;
    if (this.axis.length === 1) this.targets(b.panels);
    this.target = null;
    this.changed();
    return true;
  }
  /** Paint the working line in world XY. No solver preview or sample indices
   * are retained, even if a new edit splits the picked material panels. */
  render(mesh: Mesh, b: Bench) {
    if (!this.enabled) return;
    const v = this.guides;
    v.clear();
    const dot = (p: Vector3, r: number, role: 'member' | 'guide' | 'active') =>
      v.dot(p, r / this.camera.scaleAt(p), role);
    if (this.axis.length < 2) {
      const anchors = this.targets(b.panels);
      for (const { point, bisector } of anchors) {
        if (
          !bisector &&
          anchors.length > 18 &&
          (!this.target || point.distanceTo(this.target.point) * this.camera.scaleAt(point) > 64)
        )
          continue;
        if (this.visible(point)) dot(point, bisector ? 10 : 7, bisector ? 'member' : 'guide');
      }
    }
    const [a, end] = this.axis;
    const next = end ?? this.target;
    if (a) dot(a.point, 14, 'member');
    if (next) dot(next.point, 14, 'active');
    if (!a || !next) return;
    const axis = foldAxis(a.point, next.point, this.match);
    if (!axis) return;
    if (this.match) v.draw('first', [a.point, next.point]);
    const { center, direction, normal } = axis;
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const d =
        ((mesh.positions[i] ?? 0) - center.x) * direction.x +
        ((mesh.positions[i + 1] ?? 0) - center.y) * direction.y;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    v.draw(
      'guide',
      [
        center.clone().addScaledVector(direction, lo),
        center.clone().addScaledVector(direction, hi),
      ],
      this.degrees.valueAsNumber < 0,
    );
    const first = this.seeds()[0];
    if (first && this.scope !== 'sheet') {
      const side = Math.sign(axis.side(first.point));
      this.layers.clipSelection(side * normal.x, side * normal.y, -side * normal.dot(center));
    }
  }
  /** Dispose the fold guide geometry. */
  dispose() {
    this.guides.dispose();
  }
}
