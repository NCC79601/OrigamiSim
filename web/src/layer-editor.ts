import type { Ray, Scene } from 'three';
import { contains, LayerPick } from './layer-pick';
import { LayerView } from './layer-view';
import { alignEdges, nearestEdge, snapPoint, through } from './panel-guides';
import type { Bench, Mesh, Op, UV } from './protocol';

const gap = (a: UV, b: UV) => Math.hypot(a[0] - b[0], a[1] - b[1]);
type Sample = { panel: number; at: UV };
type Stroke = Extract<Op, { op: 'mark' }>;
/** Current gesture on a selected material cell. Null enables direct grabbing. */
export type LayerMode = 'pick' | 'align' | 'through' | null;
const middle = (poly: UV[], i: number): UV => {
  const [x, y] = poly[i] ?? [0, 0],
    [u, v] = poly[(i + 1) % poly.length] ?? [0, 0];
  return [(x + u) / 2, (y + v) / 2];
};
function centroid(poly: UV[]): UV {
  const sum = poly.reduce<UV>(([x, y], [a, b]) => [x + a, y + b], [0, 0]);
  return [sum[0] / poly.length, sum[1] / poly.length];
}

/** View-local layer lock. Neither camera depth nor face indices are persisted. */
export class LayerEditor {
  private mesh: Mesh | null = null;
  private panels: UV[][] = [];
  private signature = '';
  private stack: Sample[] = [];
  private index = 0;
  private firstFace: Sample | null = null;
  private bonds: readonly { a: UV; b: UV }[] = [];
  private highlighted = -1;
  private mode: LayerMode = null;
  private mountain = false;
  private cursor: Sample | null = null;
  private start: Sample | null = null;
  private second = false;
  private cache: LayerPick | null = null;
  private view: LayerView;

  /** Create construction controls for this scene. */
  constructor(
    world: Scene,
    private commit: (op: Stroke) => void,
    private selected: () => void,
    private hint: (msg: string) => void,
  ) {
    this.view = new LayerView(world);
  }
  /** Change input interpretation without dropping a selection on a pull. */
  configurePanels(b: Pick<Bench, 'panels' | 'bonds'> | null) {
    this.bonds = b?.bonds ?? [];
    const sig = JSON.stringify(b?.panels ?? []);
    if (sig !== this.signature) {
      this.signature = sig;
      this.panels = b?.panels ?? [];
      this.firstFace = null;
      // Refinement can split or reorder material panels. Keep the pick
      // only when every material sample still has an unambiguous owner.
      for (const sample of this.stack) {
        const owners = this.panels.filter((p) => contains(p, sample.at));
        const owner = owners[0];
        if (!owner || owners.length !== 1) {
          this.clear();
          break;
        }
        sample.panel = this.panels.indexOf(owner);
      }
      this.reset();
      this.cache = null;
    }
  }
  /** Keep a two-click guide only while it belongs to the current tool. */
  configure(mode: LayerMode, mountain: boolean) {
    if (mode !== this.mode || mountain !== this.mountain) this.reset();
    this.mode = mode;
    this.mountain = mountain;
  }
  /** A new wire frame invalidates all world coordinates but preserves UV selection. */
  update(mesh: Mesh) {
    this.cache = null;
    this.mesh = mesh;
    this.reset();
  }
  private get pick() {
    if (!this.mesh) throw new Error('No mesh');
    this.cache ??= new LayerPick(this.mesh, this.panels);
    return this.cache;
  }
  /** Selected material panel, if any. */
  get locked() {
    return this.stack[this.index]?.panel;
  }
  // A single unscored panel may fold back over itself. Preserve its
  // selected material location even when the camera reverses depth order.
  private get focus(): UV | undefined {
    const selected = this.stack[this.index];
    if (!selected) return undefined;
    return this.stack.some((s) => s !== selected && s.panel === selected.panel)
      ? selected.at
      : undefined;
  }
  // If the chosen flap has moved away, a new ray may hit only the
  // opposite side. Do not silently reassign that grab to another layer.
  private onSelection(at: UV) {
    const focus = this.focus;
    if (!focus) return true;
    const distance = (p: UV) => Math.hypot(at[0] - p[0], at[1] - p[1]);
    const selected = distance(focus);
    return !this.stack.some((s) => s.panel === this.locked && distance(s.at) < selected);
  }
  /** Position in the stack sampled at the last explicit pick. */
  get selection() {
    return { count: this.stack.length, index: this.index };
  }
  /** Freeze the first face, keeping Next available at this same spot. */
  beginPair() {
    const sample = this.stack[this.index];
    if (!sample || this.firstFace) return false;
    this.reset();
    this.firstFace = sample;
    return true;
  }

  /** True while the user is choosing a second face. */
  get pairing() {
    return this.firstFace !== null;
  }

  /** Return two distinct material samples in user order. Only Julia can
   * determine whether their deformed faces can actually be bonded. */
  get pair(): { a: UV; b: UV } | null {
    const a = this.firstFace?.at,
      b = this.stack[this.index]?.at;
    return a && b && gap(a, b) > 5e-8 ? { a: [...a], b: [...b] } : null;
  }

  /** Current single-layer pressure point. Existing bonds act in the solver. */
  points(): UV[] {
    const hit = this.stack[this.index];
    return hit ? [[...hit.at]] : [];
  }

  /** Locate a saved pin or bond between mesh nodes using its material UV. */
  position(at: UV) {
    if (!this.mesh) return undefined;
    const i = this.panels.findIndex((poly) => contains(poly, at));
    return i < 0 ? undefined : this.pick.path(i, at, at)[0];
  }

  /** Emphasize one active pair while inspecting the Split control. */
  highlightBond(index = -1) {
    this.highlighted = index;
  }

  private hits(ray: Ray) {
    // Adjacent polygons both own a shared material edge. It is only one
    // sheet there, even if its two triangles have different normals.
    const stack: Sample[] = [];
    for (const { panel, at } of this.pick.hits(ray)) {
      if (!stack.some((sample) => gap(sample.at, at) <= 5e-8)) stack.push({ panel, at });
    }
    return stack;
  }

  /** Consume pointer input for layer selection or construction. */
  get editing() {
    return !!this.mode;
  }
  /** Clear guides when an interaction is cancelled. */
  reset() {
    const had = !!this.start;
    if (had) this.hint('');
    this.cursor = this.start = null;
    this.second = false;
    return had;
  }
  /** Resume normal depth picking. */
  clear() {
    this.stack = [];
    this.index = 0;
    this.firstFace = null;
    this.reset();
  }
  /** Cycle through the layers at the selected spot, nearest first. */
  next() {
    if (this.stack.length) this.index = (this.index + 1) % this.stack.length;
    this.reset();
  }

  private sample(ray: Ray, tol: number, press = false): Sample | null {
    if (!this.mode || !this.mesh || !this.panels.length) return null;
    const panel = this.start?.panel ?? (this.mode === 'pick' ? undefined : this.locked);
    if (panel === undefined) return this.pick.hits(ray)[0] ?? null;
    const at = this.pick.trace(panel, ray, this.start?.at ?? this.focus);
    if (!this.start || press) {
      if (!this.onSelection(at)) return null;
      const point = this.pick.path(panel, at, at)[0];
      if (!point || ray.distanceToPoint(point) > tol) return null;
    }
    return { panel, at };
  }
  /** Pin or grab only the chosen cell. A ray outside its silhouette or
   * handle tolerance remains available for camera gestures. */
  target(ray: Ray, tol: number, node: boolean): UV | null {
    const i = this.locked;
    if (i === undefined || !this.mesh) return null;
    const at = this.pick.trace(i, ray, this.focus),
      pos = this.pick.path(i, at, at)[0];
    if (!pos || ray.distanceToPoint(pos) > tol || !this.onSelection(at)) return null;
    // Restore exact corner and midpoint UVs after the Float32 mesh trip.
    return node ? snapPoint(this.panels[i] ?? [], this.pick.node(i, at), 5e-8) : at;
  }
  /** Capture a panel and the first construction point at pointer down. */
  down(ray: Ray, tol: number) {
    if (this.mode === 'pick') {
      if (!this.mesh || !this.panels.length) return false;
      const hits = this.hits(ray);
      if (!hits.length) return false;
      this.stack = hits;
      this.index = 0;
      this.reset();
      this.selected();
      return true;
    }
    const hit = this.sample(ray, tol, true);
    if (!hit) return false;
    this.cursor = hit;
    this.second = !!this.start;
    this.start ??= hit;
    return true;
  }
  /** Update the prospective guide, even over another layer. */
  hover(ray: Ray, tol: number) {
    this.cursor = this.sample(ray, tol);
  }
  private construct(tol: number) {
    const { start, cursor, mode } = this;
    if (!start || !cursor || !mode || mode === 'pick') return null;
    const p = this.panels[start.panel];
    if (!p) return null;
    const align = mode === 'align';
    const i = nearestEdge(p, start.at),
      j = nearestEdge(p, cursor.at);
    const chord = align ? alignEdges(p, i, j) : through(p, start.at, cursor.at, tol);
    if (!chord) return null;
    const op: Stroke = {
      op: 'mark',
      inside: centroid(p),
      guide: mode,
      a: align ? middle(p, i) : snapPoint(p, start.at, tol),
      b: align ? middle(p, j) : snapPoint(p, cursor.at, tol),
      kind: this.mountain ? 'mountain' : 'valley',
    };
    return { op, chord };
  }
  /** Accept either a drag or two deliberate clicks. */
  up(ray: Ray, tol: number, drag: boolean) {
    if (!this.start) return;
    this.hover(ray, tol);
    if (!drag && !this.second) {
      this.hint(
        this.mode === 'align' ? 'Choose the second edge' : 'Choose a second point · Esc cancels',
      );
      return;
    }
    const result = this.construct(tol);
    this.reset();
    if (result) this.commit(result.op);
    else
      this.hint(
        this.mode === 'align'
          ? 'Pick two edges that overlap when folded.'
          : 'Choose two points across the panel.',
      );
  }
  private showFace(sample: Sample, scale: number) {
    const poly = this.panels[sample.panel];
    if (!poly) return;
    let separation = Infinity;
    for (const other of this.stack) {
      if (other !== sample && other.panel === sample.panel) {
        const d = gap(other.at, sample.at);
        if (d > 5e-8) separation = Math.min(separation, d);
      }
    }
    const focus = Number.isFinite(separation) ? sample.at : undefined;
    this.view.panel(this.pick, sample.panel, poly, focus, Math.min(24 / scale, 0.45 * separation));
  }

  /** Paint the active bonds, exact prospective pin and construction guides. */
  render(scale: number, tol: number, pin?: UV | null) {
    const v = this.view;
    v.clear();
    if (!this.mesh) return;
    for (const [index, { a, b }] of this.bonds.entries()) {
      const inspect = index === this.highlighted;
      if (inspect) {
        for (const at of [a, b]) {
          const panel = this.panels.findIndex((poly) => contains(poly, at));
          if (panel >= 0) this.showFace({ panel, at }, scale);
        }
      }
      v.pair(this.position(a), this.position(b), (inspect ? 19 : 11) / scale);
    }
    if (pin) v.dot(this.position(pin), 12 / scale, true);
    const selected = this.stack[this.index];
    if (this.firstFace) {
      this.showFace(this.firstFace, scale);
      const second = this.pair ? selected : this.cursor;
      const distinct = second && gap(second.at, this.firstFace.at) > 5e-8 ? second : null;
      if (distinct) this.showFace(distinct, scale);
      v.pair(
        this.position(this.firstFace.at),
        distinct ? this.position(distinct.at) : undefined,
        19 / scale,
      );
      return;
    }
    if (!this.mode || (this.mode === 'pick' && !this.cursor)) {
      if (selected) {
        this.showFace(selected, scale);
        v.dot(this.position(selected.at), 12 / scale);
      }
      return;
    }
    const i = this.start?.panel ?? this.cursor?.panel ?? this.locked;
    if (i === undefined) return;
    const p = this.panels[i];
    if (!p) return;
    const pick = this.pick;
    const focus = this.mode === 'pick' ? this.cursor?.at : this.focus;
    v.panel(pick, i, p, focus, 24 / scale);
    if (this.mode === 'pick') return;
    const dot = (u: UV, active = false) =>
      v.dot(pick.path(i, u, u)[0], (active ? 14 : 9) / scale, active);
    for (const [j, x] of p.entries()) {
      if (this.mode === 'through') dot(x);
      dot(middle(p, j));
    }
    const show = (sample: Sample | null, role: 'first' | 'second') => {
      if (!sample) return;
      if (this.mode === 'through') dot(snapPoint(p, sample.at, tol), true);
      else {
        const j = nearestEdge(p, sample.at);
        const a = p[j],
          b = p[(j + 1) % p.length];
        if (a && b) {
          v.draw(role, pick.path(i, a, b));
          dot(middle(p, j), true);
        }
      }
    };
    show(this.start, 'first');
    show(this.cursor, 'second');
    const chord = this.construct(tol)?.chord;
    if (chord) {
      v.draw('guide', pick.path(i, chord.a, chord.b), this.mountain);
      dot(chord.a);
      dot(chord.b);
    }
  }
  /** Release the preview resources. */
  dispose() {
    this.view.dispose();
  }
}
