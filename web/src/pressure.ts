import { contains } from './layer-pick';
import type { Bench, Op, UV } from './protocol';

/** A layer lock keeps its dedicated flap gesture and a held alignment
 * always follows its measured ridge. */
export function pressMode(
  b: Pick<Bench, 'held' | 'hand' | 'spread' | 'grips'>,
  locked: boolean,
  point: boolean,
) {
  if (b.held || b.hand) return 'guided';
  if (b.grips?.length) return 'held';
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
