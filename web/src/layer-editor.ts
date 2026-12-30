import type { Ray, Scene } from 'three';
import { contains, LayerPick } from './layer-pick';
import { LayerView } from './layer-view';
import { alignEdges, nearestEdge, snapPoint, through } from './panel-guides';
import type { Bench, Mesh, Op, UV } from './protocol';

const maxGroup = 8;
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
  private first = 0;
  private last = 0;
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
  configurePanels(b: Pick<Bench, 'panels'> | null) {
    const sig = JSON.stringify(b?.panels ?? []);
    if (sig !== this.signature) {
      this.signature = sig;
      this.panels = b?.panels ?? [];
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
  /** Inclusive, zero-based range in the original near-to-far pickup order.
   * The primary selection remains fixed as the range grows. */
  get group() {
    const size = this.stack.length ? this.last - this.first + 1 : 0;
    return {
      first: this.first,
      last: size ? this.last : -1,
      size,
      canMerge: size > 0 && size < Math.min(maxGroup, this.stack.length),
    };
  }

  /** Extend this temporary grip by one adjacent layer. Prefer the nearer
   * neighbour of the primary pick, going deeper on a tie. Never wrap. */
  merge(side?: 'above' | 'below'): boolean {
    if (!this.group.canMerge) return false;
    const above = this.first > 0,
      below = this.last + 1 < this.stack.length;
    const up = side
      ? side === 'above'
      : !below || (above && this.index - this.first < this.last - this.index);
    if (up ? !above : !below) return false;
    this.reset();
    if (up) this.first--;
    else this.last++;
    return true;
  }

  /** Leave only the original primary layer selected. No material is edited. */
  split() {
    this.reset();
    this.first = this.last = this.index;
  }

  private get members() {
    const primary = this.stack[this.index];
    return primary
      ? [primary, ...this.stack.slice(this.first, this.last + 1).filter((s) => s !== primary)]
      : [];
  }

  /** UVs in metres at the explicit pickup, primary first. These stay
   * attached to the same material through camera and pose changes. */
  points(): UV[] {
    return this.members.map(({ at }): UV => [...at]);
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

  /** Resolve a new pull in primary-first order. A grouped pull must
   * intersect the entire contiguous stack, even when viewed from below.
   * Missing or ambiguous members never degrade to a single-point pull. */
  targets(ray: Ray, tol: number): UV[] | null {
    if (this.group.size < 2) {
      const at = this.target(ray, tol, false);
      return at ? [at] : null;
    }
    const hits = this.hits(ray);
    const resolved = new Map<Sample, number>();
    for (const [depth, hit] of hits.entries()) {
      const candidates = this.stack
        .filter((s) => s.panel === hit.panel)
        .sort((a, b) => gap(a.at, hit.at) - gap(b.at, hit.at));
      const owner = candidates[0],
        other = candidates[1];
      if (!owner) continue;
      const index = this.stack.indexOf(owner);
      if (index < this.first || index > this.last) continue;
      if (resolved.has(owner) || (other && gap(other.at, hit.at) - gap(owner.at, hit.at) <= 5e-8))
        return null;
      resolved.set(owner, depth);
    }
    let previous: number | undefined;
    for (const sample of this.stack.slice(this.first, this.last + 1)) {
      const current = resolved.get(sample);
      if (current === undefined || (previous !== undefined && Math.abs(previous - current) !== 1))
        return null;
      previous = current;
    }
    const points: UV[] = [];
    for (const member of this.members) {
      const hit = hits[resolved.get(member) ?? -1];
      if (!hit) return null;
      points.push(hit.at);
    }
    return points;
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
    this.split();
  }
  /** Cycle through the layers at the selected spot, nearest first. */
  next() {
    if (this.stack.length) this.index = (this.index + 1) % this.stack.length;
    this.split();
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
      this.split();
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
  /** Paint the selection and exact candidate on the deformed paper. */
  render(scale: number, tol: number) {
    const v = this.view;
    v.clear();
    const i = this.start?.panel ?? this.cursor?.panel ?? this.locked;
    if (i === undefined || !this.mesh) return;
    const p = this.panels[i];
    if (!p) return;
    const pick = this.pick;
    if (!this.mode || (this.mode === 'pick' && !this.cursor)) {
      for (const sample of this.members) {
        const panel = this.panels[sample.panel];
        if (!panel) continue;
        // On an undivided sheet, don't wash the other side of the fold.
        let separation = Infinity;
        for (const s of this.stack) {
          if (s !== sample && s.panel === sample.panel)
            separation = Math.min(separation, gap(s.at, sample.at));
        }
        const focus = Number.isFinite(separation) ? sample.at : undefined;
        v.panel(pick, sample.panel, panel, focus, Math.min(24 / scale, 0.45 * separation));
      }
      const primary = this.stack[this.index];
      if (primary) v.dot(pick.path(i, primary.at, primary.at)[0], 12 / scale);
      return;
    }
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
