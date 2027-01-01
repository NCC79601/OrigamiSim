import { Triangle, Vector3 } from 'three';
import { clipInterval, contains } from './layer-pick';
import type { Bench, Mesh, Op, UV } from './protocol';

/** Pressure tools available while the sheet is held by its material points. */
export type HeldPress = 'held' | 'stack' | 'squeeze';

/** A layer lock keeps its dedicated flap gesture and a held alignment
 * always follows its measured ridge. */
export function pressMode(
  b: Pick<Bench, 'held' | 'hand' | 'spread' | 'grips' | 'guided'>,
  locked: boolean,
  point: boolean,
  held: HeldPress = 'held',
) {
  if (b.held || b.hand) return 'guided';
  if (b.grips?.length) return b.guided ? 'held' : held;
  if (b.spread) return 'guided';
  if (locked) return 'layer';
  return point ? 'point' : 'flap';
}

/** A local tap or continuous pass on one material face. An exit ends
 * sampling for this pass, even when the cursor later crosses the sheet. */
export class PointStroke {
  private readonly path: UV[];
  private readonly panels: UV[][];
  private last: UV;
  private ended = false;

  /** The radius and material points are in metres on the original stock. */
  constructor(
    at: UV,
    panels: readonly UV[][],
    private readonly radius: number,
  ) {
    this.last = at;
    this.path = [at];
    // A vertex can lie on several faces. Resolve that ambiguity with the
    // first interior movement rather than the order of the polygons.
    this.panels = panels.filter((p) => contains(p, at));
    this.ended = panels.length > 0 && !this.panels.length;
  }

  /** Whether this pass can still accept new points. */
  get active() {
    return !this.ended;
  }

  /** Most recent material pick, including sub-sample pointer motion. */
  get tip() {
    return this.last;
  }

  private onFace(at: UV) {
    if (!this.panels.length) return true;
    for (let i = this.panels.length - 1; i >= 0; i--) {
      const panel = this.panels[i];
      if (panel && !contains(panel, at)) this.panels.splice(i, 1);
    }
    return this.panels.length > 0;
  }

  /** Check every small pointer increment, including those too short to
   * record. A panel folded onto itself can have multiple hit depths. */
  add(at: UV | null, travel: number) {
    if (this.ended) return false;
    if (
      !at ||
      !this.onFace(at) ||
      Math.hypot(at[0] - this.last[0], at[1] - this.last[1]) >
        Math.min(this.radius, 0.0005 + 3 * travel)
    ) {
      this.ended = true;
      return false;
    }
    this.last = at;
    const previous = this.path.at(-1);
    if (previous && Math.hypot(at[0] - previous[0], at[1] - previous[1]) > this.radius * 0.12)
      this.path.push(at);
    this.ended = this.path.length >= 600;
    return !this.ended;
  }

  /** Submit exactly the traversed footprint, including a single-point tap. */
  operation(): Extract<Op, { op: 'dab' }> {
    return { op: 'dab', balanced: true, isotropic: true, radius: this.radius, path: this.path };
  }
}

/** A stack pass follows the visible surface. Two consecutive hits can be
 * distant on the original sheet, even on a single unscored panel. */
export class StackStroke {
  private readonly path: UV[];
  private readonly faces: Triangle[] = [];
  private ended = false;

  /** Freeze the projected silhouette at pointer down. Screen coordinates
   * are in CSS pixels and the material footprint is in metres. */
  constructor(
    at: UV,
    private readonly radius: number,
    mesh: Mesh,
    project: (p: Vector3) => Vector3,
  ) {
    this.path = [at];
    const points = Array.from({ length: mesh.positions.length / 3 }, (_, i) =>
      project(new Vector3().fromArray(mesh.positions, 3 * i)).setZ(0),
    );
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = points[mesh.indices[i] ?? -1],
        b = points[mesh.indices[i + 1] ?? -1],
        c = points[mesh.indices[i + 2] ?? -1];
      if (a && b && c) this.faces.push(new Triangle(a, b, c));
    }
  }

  /** Whether the pass still touches the projected stack. */
  get active() {
    return !this.ended;
  }

  // Checking just the sampled points can bridge a narrow hole. Merge the
  // intervals of projected paper only up to the first uncovered pixel.
  private covered(a: Vector3, b: Vector3) {
    const spans: (readonly [number, number])[] = [];
    const from = new Vector3(),
      to = new Vector3();
    for (const face of this.faces) {
      if (!face.getBarycoord(a, from) || !face.getBarycoord(b, to)) continue;
      const span = clipInterval(from, to);
      if (!span) continue;
      if (span[0] === 0 && span[1] === 1) return 1;
      spans.push(span);
    }
    let end = 0;
    for (const [start, stop] of spans.sort((p, q) => p[0] - q[0])) {
      if (start > end + 1e-9) break;
      end = Math.max(stop, end);
    }
    return end;
  }

  /** Sample only the connected screen segment. Re-entering after an exit
   * needs a new gesture, even when both endpoints hit the same material. */
  trace(
    x: number,
    y: number,
    dx: number,
    dy: number,
    scale: number,
    pick: (x: number, y: number) => UV | null,
  ) {
    if (this.ended || (!dx && !dy)) return;
    const end = this.covered(new Vector3(x, y), new Vector3(x + dx, y + dy));
    const count = Math.ceil(
      (end * Math.hypot(dx, dy)) / Math.min(4, Math.max(0.5, 0.5 * this.radius * scale)),
    );
    for (let i = 1; i <= count; i++) {
      const t = (i * end) / count;
      const at = pick(x + dx * t, y + dy * t);
      if (!at) {
        this.ended = true;
        return;
      }
      const last = this.path.at(-1);
      if (last && Math.hypot(at[0] - last[0], at[1] - last[1]) > 0.12 * this.radius)
        this.path.push(at);
      if (this.path.length >= 600) {
        this.ended = true;
        return;
      }
    }
    this.ended = end < 1;
  }

  /** Preserve the exact material samples, including a one-point tap. */
  operation(keep = false): Extract<Op, { op: 'iron' }> {
    return { op: 'iron', path: this.path, radius: this.radius, ...(keep ? { keep } : {}) };
  }
}
