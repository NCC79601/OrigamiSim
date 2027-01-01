import type { Ray, Scene, Vector3 } from 'three';
import { HoldDepth } from './hold-depth';
import { contains, type LayerHit, LayerPick } from './layer-pick';
import { LayerView } from './layer-view';
import { localJoins } from './local-joins';
import { alignEdges, nearestEdge, snapPoint, through } from './panel-guides';
import type { Bench, Mesh, Op, SpotAction, UV } from './protocol';

const gap = (a: UV, b: UV) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Material hit and competing UVs in its projected layer stack. */
export type Sample = { panel: number; at: UV; others?: UV[]; saved?: { at: UV; linked: number[] } };
// Before a complete crease exists, one material panel can appear at
// several depths. Match each hit to the nearest UV on that same panel.
function owns(sample: Sample, at: UV) {
  const d = gap(sample.at, at);
  return !sample.others?.some((other) => gap(other, at) < d);
}
function sameFace(a: Sample, b: Sample) {
  return a.panel === b.panel && owns(a, b.at) && owns(b, a.at);
}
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

/** Resolve a local link on a new crease to the same child as the solver.
 * Both the point and polygons are Float64 material data from the snapshot. */
export function joinPanel(panels: UV[][], at: UV) {
  let panel = -1;
  let best: UV = [Infinity, Infinity];
  for (const [index, poly] of panels.entries()) {
    if (!contains(poly, at, 1e-12)) continue;
    const p = centroid(poly);
    if (p[0] < best[0] || (p[0] === best[0] && p[1] < best[1])) {
      panel = index;
      best = p;
    }
  }
  return panel;
}

function onBoundary(poly: UV[], at: UV) {
  return poly.some(([x, y], i) => {
    const q = poly[(i + 1) % poly.length];
    if (!q) return false;
    const dx = q[0] - x,
      dy = q[1] - y;
    return Math.abs((at[0] - x) * dy - (at[1] - y) * dx) <= 5e-8 * Math.hypot(dx, dy);
  });
}

// One original bond can cover several child panels after a new fold.
// Prefer the solver's regions and use an interior UV for each current panel.
function materialGroups(panels: UV[][], regions: UV[][][]) {
  const groups = regions.map(() => new Map<number, UV>());
  for (const [i, panel] of panels.entries()) {
    const at = centroid(panel);
    const owner = regions.findIndex((region) => region.some((p) => contains(p, at)));
    groups[owner]?.set(i, at);
  }
  return groups.filter((g) => g.size > 1);
}

// A face may have been picked at different points for separate merges. Join
// by the owning material cell, never by projected depth or nearly equal pins.
function legacyGroups(panels: UV[][], bonds: NonNullable<Bench['bonds']>) {
  const groups: Map<number, UV>[] = [];
  const owner = (at: UV) => {
    const matches = panels.filter((p) => contains(p, at));
    return matches.length === 1 && matches[0] ? panels.indexOf(matches[0]) : -1;
  };
  for (const { a, b } of bonds) {
    const left = owner(a),
      right = owner(b);
    if (left < 0 || right < 0 || left === right) continue;
    const first = groups.find((g) => g.has(left)),
      second = groups.find((g) => g.has(right));
    const group = first ?? second ?? new Map<number, UV>();
    if (!first && !second) groups.push(group);
    if (first && second && first !== second) {
      for (const [i, p] of second) first.set(i, p);
      groups.splice(groups.indexOf(second), 1);
    }
    group.set(left, a);
    group.set(right, b);
  }
  return groups;
}

/** View-local layer lock. Neither camera depth nor face indices are persisted. */
export class LayerEditor {
  private mesh: Mesh | null = null;
  private panels: UV[][] = [];
  private signature = '';
  private stack: Sample[] = [];
  private contacts: (Sample & LayerHit)[] = [];
  private sites = new Map<UV, UV[]>();
  private cut = 0;
  private overlapping: UV[] = [];
  private markers: { at: UV; point: Vector3 }[] | undefined;
  private site: UV | undefined;
  private hoveredSite: UV | undefined;
  private index = 0;
  /** Temporary Hold target at the pointer, separate from collected panels. */
  readonly depth: HoldDepth<Sample>;
  private members: Sample[] = [];
  private groups: Map<number, UV>[] = [];
  private bondSignature = '';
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
    private changed: () => void,
    private hint: (msg: string) => void,
    depthHint?: (label: string) => void,
  ) {
    this.view = new LayerView(world);
    this.depth = new HoldDepth(
      (ray) =>
        this.mesh && this.panels.length && !this.mode && this.locked === undefined
          ? this.hits(ray)
          : [],
      depthHint,
    );
  }
  /** Change input interpretation without dropping a selection on a pull. */
  configurePanels(b: Pick<Bench, 'panels' | 'bonds' | 'stacks'> | null) {
    const sig = JSON.stringify(b?.panels ?? []);
    const bonds = b?.bonds ?? [];
    const key = JSON.stringify([b?.stacks, bonds]);
    if (sig !== this.signature || key !== this.bondSignature) {
      this.groups = b?.stacks
        ? materialGroups(b.panels, b.stacks)
        : legacyGroups(
            b?.panels ?? [],
            bonds.filter((bond) => !bond.spot),
          );
      this.sites = localJoins(bonds);
      this.markers = this.site = this.hoveredSite = undefined;
      this.contacts = [];
      this.bondSignature = key;
    }
    if (sig !== this.signature) {
      this.signature = sig;
      this.panels = b?.panels ?? [];
      // Refinement can split or reorder material panels. Keep the pick
      // only when every material sample still has an unambiguous owner.
      for (const sample of [...this.stack, ...this.members]) {
        const owners = this.panels.filter((p) => contains(p, sample.at));
        const owner = owners[0];
        if (!owner || owners.length !== 1) {
          this.clear();
          break;
        }
        sample.panel = this.panels.indexOf(owner);
        if (sample.others) sample.others = sample.others.filter((at) => contains(owner, at));
      }
      this.reset();
      this.cache = null;
    }
  }
  /** Keep a two-click guide only while it belongs to the current tool. */
  configure(mode: LayerMode, mountain: boolean) {
    this.depth.clear();
    if (mode !== this.mode || mountain !== this.mountain) this.reset();
    if (mode !== 'pick') this.site = this.hoveredSite = undefined;
    this.mode = mode;
    this.mountain = mountain;
  }
  /** A new wire frame invalidates all world coordinates but preserves UV selection. */
  update(mesh: Mesh) {
    if (!this.cache?.refit(mesh)) this.cache = null;
    if (mesh !== this.mesh) {
      this.contacts = [];
      this.markers = this.site = this.hoveredSite = undefined;
    }
    this.mesh = mesh;
    this.reset();
  }
  /** Shared ray and material lookup for projected fold guides. */
  get pick() {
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
    return selected?.others?.length ? selected.at : undefined;
  }
  // When a flap moves away, do not redirect its grab onto the far side.
  private onSelection(at: UV) {
    const sample = this.stack[this.index];
    return !sample || owns(sample, at);
  }
  /** A nearby fingertip on another material layer must not intercept a
   * locked pick, even when an unscored panel folds over itself. */
  acceptsGrip(at: UV) {
    const sample = this.stack[this.index] ?? this.depth.active;
    return !sample || (contains(this.panels[sample.panel] ?? [], at) && owns(sample, at));
  }
  /** Position in the stack sampled at the last explicit pick. */
  get selection() {
    return { count: this.stack.length, index: this.index };
  }
  /** Focus follows Next independently of the faces being collected. */
  get active(): UV | undefined {
    const hit = this.stack[this.index];
    return hit && [...hit.at];
  }

  /** Owned copies in selection order for a single atomic operation. */
  get selected(): UV[] {
    return this.members.map(({ at }) => [...at]);
  }

  /** A second full-face merge cannot add a link inside one connected stack. */
  get joined() {
    return (
      this.members.length > 1 &&
      this.groups.some((g) => this.members.every((member) => g.has(member.panel)))
    );
  }

  /** Index zero opens this whole run. Positive values name gaps in pickup order. */
  get release() {
    const points = this.site && this.sites.get(this.site);
    if (!points || !this.site) return undefined;
    return {
      count: points.length,
      gap: this.cut,
      index: this.overlapping.indexOf(this.site),
      total: this.overlapping.length,
    };
  }

  /** Preview the two material faces on either side of the selected gap. */
  selectGap(gap: number) {
    const run = this.release;
    if (!run || !Number.isInteger(gap) || gap < 0 || gap >= run.count) return;
    this.cut = gap;
    this.changed();
  }

  /** Join only consecutive intersections of the same click. The stored face
   * selection can span unrelated picks or survive later mesh edits. */
  get spot(): SpotAction | undefined {
    if (this.site) {
      const run = this.sites.get(this.site);
      if (!run) return undefined;
      const path = this.cut ? run.slice(this.cut - 1, this.cut + 1) : run;
      return { op: 'split', spot: true, span: true, points: path.map((at) => [...at]) };
    }
    const hits = this.contacts;
    if (hits !== this.stack || hits.length < 2) return undefined;
    const touching = (i: number) => {
      const a = hits[i],
        b = hits[i + 1];
      if (!a || !b) return false;
      const d = a.point.distanceTo(b.point);
      return d > 1e-10 && d < 0.001;
    };
    let first = this.index,
      last = this.index;
    if (this.members.length > 1) {
      const ids = this.members.map((member) => hits.findIndex((h) => gap(member.at, h.at) <= 5e-8));
      first = Math.min(...ids);
      last = Math.max(...ids);
      if (first < 0 || last - first + 1 !== ids.length || new Set(ids).size !== ids.length)
        return undefined;
      for (let i = first; i < last; i++) if (!touching(i)) return undefined;
    } else {
      while (touching(first - 1)) first--;
      while (touching(last)) last++;
    }
    if (last <= first || last - first >= 8) return undefined;
    const run = hits.slice(first, last + 1);
    if (new Set(run.map((h) => h.panel)).size !== run.length) return undefined;
    if (run.some((h) => onBoundary(this.panels[h.panel] ?? [], h.at))) return undefined;
    return { op: 'merge', points: run.map(({ at }) => [...at]), stack: true, spot: true };
  }

  private get siteMarkers() {
    this.markers ??= [...this.sites.keys()].flatMap((at) => {
      const point = this.position(at);
      return point ? [{ at, point }] : [];
    });
    return this.markers;
  }

  /** Discard screen-space ties after navigation, retaining the selected material gap. */
  clearProjectedJoins() {
    this.hoveredSite = undefined;
    if (!this.site || this.overlapping.length < 2) return;
    this.overlapping = [this.site];
    this.changed();
  }

  /** Highlight or choose the nearest join in CSS pixels, including hidden sites. */
  pickSite(distance: (p: Vector3) => number, select = false) {
    const hits = this.siteMarkers
      .map(({ at, point }) => ({ at, d: distance(point) }))
      .filter((h) => h.d < 10);
    const nearest = Math.min(...hits.map((h) => h.d));
    // A few CSS pixels of pointer jitter must not make a hidden run
    // unreachable. Keep document order within a projected tie.
    const tied = hits.filter((h) => h.d <= nearest + 2).map((h) => h.at);
    const index = this.site ? tied.indexOf(this.site) : -1;
    const hit = tied[select && tied.length ? (index + 1) % tied.length : Math.max(0, index)];
    this.hoveredSite = hit;
    if (!hit) return false;
    this.cursor = null;
    if (select) {
      if (hit !== this.site) this.clear();
      this.overlapping = tied;
      this.site = hit;
      this.changed();
    }
    return true;
  }

  /** Preserve exact history coordinates when a seam handle was drawn inside a face. */
  get turnSeeds(): UV[] {
    return this.members.map((sample) => [...(sample.saved?.at ?? sample.at)]);
  }

  /** Restore a fold's material seeds without redirecting hidden ones onto the
   * first ray hit. A shared seed still denotes one point in the document. */
  restoreSeeds(
    points: readonly UV[],
    rayThrough: (p: Vector3) => Ray,
    side: (p: Vector3) => number,
  ) {
    this.clear();
    if (!this.mesh) return false;
    const seeds: Sample[] = [];
    for (const original of points) {
      const owners = this.panels.flatMap((poly, i) => (contains(poly, original) ? [i] : []));
      const source = this.position(original);
      if (!source) return false;
      let chosen: Sample | undefined;
      for (const panel of owners) {
        const poly = this.panels[panel];
        if (!poly) continue;
        const middle = centroid(poly);
        const boundary = onBoundary(poly, original);
        // Inset only the handle. Stay on the original moving side even for
        // a thin tip, where the panel centroid may be across the fold axis.
        let at: UV = [...original];
        if (boundary) {
          let t = Math.min(0.12, 0.003 / gap(original, middle));
          const signed = side(source);
          for (let n = 0; n < 16; n++, t /= 2) {
            const inset: UV = [
              original[0] + (middle[0] - original[0]) * t,
              original[1] + (middle[1] - original[1]) * t,
            ];
            const p = this.pick.path(panel, inset, inset)[0];
            if (
              p &&
              side(p) * signed > 0 &&
              owners.every((i) => i === panel || !contains(this.panels[i] ?? [], inset))
            ) {
              at = inset;
              break;
            }
          }
        }
        if (!this.pick.path(panel, at, at).length) continue;
        chosen = {
          panel,
          at,
          saved: { at: [...original], linked: owners.filter((i) => i !== panel) },
        };
        if (!boundary || gap(at, original) > 5e-8) break;
      }
      if (!chosen) return false;
      seeds.push(chosen);
    }
    const first = seeds[0];
    if (first) {
      const pos = this.pick.path(first.panel, first.at, first.at)[0];
      if (!pos) return false;
      const stack = this.hits(rayThrough(pos));
      const i = stack.findIndex((s) => s.panel === first.panel && gap(s.at, first.at) < 5e-7);
      // A tangent view may not intersect the selected triangle. Keep the UV
      // focus even then, rather than inventing an unrelated visible sample.
      this.stack = i < 0 ? [first] : stack;
      this.index = Math.max(0, i);
      this.stack[this.index] = first;
    }
    this.members = seeds;
    return true;
  }

  /** Whether the focused face already belongs to the selection. */
  get isSelected(): boolean {
    const hit = this.stack[this.index];
    return !!hit && this.members.some((sample) => sameFace(sample, hit));
  }

  /** Keep only the focused layer, even when it is behind the visible paper. */
  only() {
    const hit = this.stack[this.index];
    if (hit) this.members = [hit];
    this.reset();
  }

  /** Add or remove the focused layer without changing depth. */
  toggle() {
    const hit = this.stack[this.index];
    if (!hit) return;
    const index = this.members.findIndex((sample) => sameFace(sample, hit));
    if (index >= 0) this.remove(index);
    else if (this.members.length < 8) this.members.push(hit);
    this.reset();
  }

  /** Deselect a face. Never leave a removed face armed for the next drag. */
  remove(index: number) {
    const member = this.members[index];
    if (!member) return;
    this.members.splice(index, 1);
    const remaining = this.members.at(-1);
    if (!remaining) {
      this.clear();
      return;
    }
    const current = this.stack[this.index];
    if (current && sameFace(current, member)) {
      this.index = this.stack.findIndex((hit) => sameFace(hit, remaining));
      if (this.index < 0) {
        this.stack = [remaining];
        this.index = 0;
      }
    }
    this.reset();
  }

  /** Press a collection together. For a single layer follow the focus
   * so that inspecting a deeper hit does not press the front one. */
  points(): UV[] {
    if (this.members.length > 1) return this.selected;
    const at = this.active;
    return at ? [at] : this.selected;
  }

  /** Locate a saved pin or bond between mesh nodes using its material UV. */
  position(at: UV) {
    if (!this.mesh) return undefined;
    for (const [i, panel] of this.panels.entries()) {
      if (!contains(panel, at)) continue;
      const p = this.pick.path(i, at, at)[0];
      if (p) return p;
    }
    return undefined;
  }

  /** Return an interior sample of the selected face. A Next preview alone
   * never authorizes splitting a different hidden layer. */
  get merged() {
    const panel = this.locked;
    if (panel === undefined || !this.isSelected) return undefined;
    const group = this.groups.find((g) => g.has(panel));
    const at = group?.get(panel);
    if (!group || !at) return undefined;
    return { at: [...at] as UV, count: group.size };
  }

  /** Follow a depth pick through changing overlaps. The caller checks
   * material travel to stop at gaps, even on a self-overlapping panel. */
  nearby(ray: Ray, previous: UV): UV | null {
    let nearest: UV | null = null;
    let distance = Infinity;
    for (const { at } of this.pick.hits(ray)) {
      const d = gap(at, previous);
      if (d < distance) {
        nearest = at;
        distance = d;
      }
    }
    return nearest;
  }

  private hits(ray: Ray) {
    // Adjacent polygons both own a shared material edge. It is only one
    // sheet there, even if its two triangles have different normals.
    const stack: (Sample & LayerHit)[] = [];
    for (const hit of this.pick.hits(ray)) {
      if (!stack.some((sample) => gap(sample.at, hit.at) <= 5e-8)) stack.push(hit);
    }
    for (const sample of stack) {
      const others = stack.filter((s) => s !== sample && s.panel === sample.panel);
      if (others.length) sample.others = others.map((s) => s.at);
    }
    return stack;
  }

  /** Consume pointer input for layer selection or construction. */
  get editing() {
    return !!this.mode;
  }
  /** Clear guides when an interaction is cancelled. */
  reset() {
    const had = !!this.start || !!this.depth.active;
    if (this.start) this.hint('');
    this.depth.clear();
    this.cursor = this.start = null;
    this.hoveredSite = undefined;
    this.second = false;
    return had;
  }
  /** Resume normal depth picking. */
  clear() {
    this.stack = [];
    this.contacts = [];
    this.site = undefined;
    this.overlapping = [];
    this.cut = 0;
    this.index = 0;
    this.members = [];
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
  // Ordinary clicks toggle the visible face, or the explicitly browsed
  // depth at this location. Only Shift searches for a fresh layer.
  private candidate(hits: Sample[], tol: number, add: boolean) {
    const top = hits[0],
      previous = this.stack[0],
      focus = this.stack[this.index];
    if (add) {
      const fresh = hits.findIndex((hit) => !this.members.some((s) => sameFace(s, hit)));
      if (fresh >= 0) return fresh;
    }
    if (top && previous && focus && gap(top.at, previous.at) <= tol) {
      const index = hits.findIndex((s) => sameFace(s, focus));
      if (index >= 0) return index;
    }
    return 0;
  }

  /** Capture a panel and the first construction point at pointer down.
   * Shift prefers a new depth even away from the previous pick. */
  down(ray: Ray, tol: number, add = false) {
    if (this.mode === 'pick') {
      if (!this.mesh || !this.panels.length) return false;
      const hits = this.hits(ray);
      if (!hits.length) return false;
      this.index = this.candidate(hits, tol, add);
      this.site = undefined;
      this.stack = this.contacts = hits;
      this.toggle();
      this.changed();
      if (this.members.length === 8 && !this.isSelected)
        this.hint('Remove a face before selecting more than eight.');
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
    this.hoveredSite = undefined;
    if (this.mode === 'pick' && this.mesh && this.panels.length) {
      const hits = this.hits(ray);
      this.cursor = hits[this.candidate(hits, tol, false)] ?? null;
    } else this.cursor = this.sample(ray, tol);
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
    const separation = Math.min(...(sample.others ?? []).map((at) => gap(at, sample.at)));
    const focus = Number.isFinite(separation) ? sample.at : undefined;
    this.view.panel(this.pick, sample.panel, poly, focus, Math.min(24 / scale, 0.45 * separation));
  }

  private showSelection(scale: number) {
    const current = this.stack[this.index] ?? this.depth.active;
    if (current) {
      this.showFace(current, scale);
      this.view.dot(this.position(current.at), (this.isSelected ? 14 : 10) / scale, 'active');
    }
    for (const sample of this.members) {
      if (current && sameFace(sample, current)) continue;
      this.showFace(sample, scale);
      this.view.dot(this.position(sample.at), 9 / scale, 'member');
    }
    // A material seam may carry two or more connected panels. Show all
    // owners without duplicating the seed in the selection list.
    const painted = new Set(this.members.map((s) => s.panel));
    if (current) painted.add(current.panel);
    for (const sample of this.members) {
      for (const panel of sample.saved?.linked ?? []) {
        if (painted.has(panel)) continue;
        painted.add(panel);
        this.showFace({ panel, at: sample.at }, scale);
      }
    }
    const cursor = this.cursor;
    if (this.mode !== 'pick' || !cursor || (current && sameFace(cursor, current))) return;
    if (!this.members.some((s) => sameFace(s, cursor))) this.showFace(cursor, scale);
    this.view.dot(this.position(cursor.at), 8 / scale);
  }

  /** Paint the active bonds, exact prospective pin and construction guides. */
  render(scale: number, tol: number, pin?: UV | null) {
    const v = this.view;
    v.clear(this.groups.length);
    if (!this.mesh) return;
    if (this.groups.length) {
      for (const [index, group] of this.groups.entries()) {
        v.tint(this.pick, group, index);
      }
    }
    for (const { at, point } of this.siteMarkers) {
      const active = at === this.site || at === this.hoveredSite;
      v.dot(point, (active ? 21 : 15) / scale, 'site');
    }
    if (this.site) {
      const op = this.spot;
      if (op?.op === 'split') {
        for (const at of op.points) {
          const panel = joinPanel(this.panels, at);
          if (panel >= 0) this.showFace({ panel, at }, scale);
        }
      }
      return;
    }
    if (pin) v.dot(this.position(pin), 12 / scale, 'active');
    if (!this.mode || this.mode === 'pick') {
      this.showSelection(scale);
      return;
    }
    const i = this.start?.panel ?? this.cursor?.panel ?? this.locked;
    if (i === undefined) return;
    const p = this.panels[i];
    if (!p) return;
    const pick = this.pick;
    v.panel(pick, i, p, this.focus, 24 / scale);
    const dot = (u: UV, active = false) =>
      v.dot(pick.path(i, u, u)[0], (active ? 14 : 9) / scale, active ? 'active' : 'guide');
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
  /** Restrict the current wash to the selected side of a projected fold axis. */
  clipSelection(x: number, y: number, offset: number) {
    this.view.clip(x, y, offset);
  }
  /** Release the preview resources. */
  dispose() {
    this.view.dispose();
  }
}
