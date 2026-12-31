import { Vector3 } from 'three';
import type { Bench, Command, Delta, Op, Touch, UV } from './protocol';

/** Maximum number of simultaneous material grips in a bench snapshot. */
export const MAX_FINGERS = 8;

// The simultaneous travel of a step is its longest fingertip movement.
function travel(frame: Delta[], previous?: Delta[]) {
  let longest = 0;
  for (const [i, [x, y, z]] of frame.entries()) {
    const [a, b, c] = previous?.[i] ?? [0, 0, 0];
    longest = Math.max(longest, Math.hypot(x - a, y - b, z - c));
  }
  return longest;
}

/** A local draft relative to one stationary mesh. Slots follow bench.grips,
 * so moving one target cannot reorder or release the other fingers. */
export class HandPlan {
  private readonly frames: Delta[][] = [];
  private readonly offsets = new Map<number, Delta>();

  /** Replace one goal, or remove it on a tap or a return to the contact. */
  set(index: number, delta?: Delta) {
    if (delta && Math.hypot(...delta) > 1e-7) this.offsets.set(index, delta);
    else this.offsets.delete(index);
  }

  /** World-space goal for drawing the spring, in metres. */
  goal(index: number, contact: Vector3) {
    const delta = this.offsets.get(index);
    return delta && contact.clone().add(new Vector3(...delta));
  }

  /** Number of captured intermediate steps. Move also sends the live target. */
  get steps() {
    return this.frames.length;
  }

  /** World path of this target, omitting stationary repeat coordinates. */
  trail(index: number, contact: Vector3) {
    const points = [contact];
    const append = (offset: Delta | undefined) => {
      const p = offset ? contact.clone().add(new Vector3(...offset)) : contact;
      if (!points.at(-1)?.equals(p)) points.push(p);
    };
    for (const frame of this.frames) append(frame[index]);
    append(this.offsets.get(index));
    return points;
  }

  /** Forget all targets before the reference mesh or tool changes. */
  clear() {
    const had = this.offsets.size > 0 || this.frames.length > 0;
    this.offsets.clear();
    this.frames.length = 0;
    return had;
  }

  private path(count: number) {
    if (count < 2 || count > MAX_FINGERS || this.frames.some((frame) => frame.length !== count))
      return null;
    for (const index of this.offsets.keys()) if (index < 0 || index >= count) return null;
    const offsets = Array.from(
      { length: count },
      (_, i): Delta => this.offsets.get(i) ?? [0, 0, 0],
    );
    // A tap on the current target clears only that finger. After a captured
    // step this can represent a deliberate return to the starting position.
    if (travel(offsets, this.frames.at(-1)) < 1e-9) return [...this.frames];
    return [...this.frames, offsets];
  }

  /** Explain why the current draft would violate the shared motion budget. */
  problem(count: number, adding = false) {
    if (adding && this.steps >= 23) return 'The last step is reserved for Move.';
    const path = this.path(count);
    if (!path?.length || (adding && path.length === this.steps))
      return 'Drag a finger or a target to set the next step.';
    let total = 0;
    for (const [i, frame] of path.entries()) {
      if (frame.some((d) => !(Math.hypot(...d) <= 0.4 + 1e-12)))
        return 'Keep each target within 400 mm.';
      total += travel(frame, path[i - 1]);
    }
    return total > 1.2 + 1e-12 ? 'Shorten the path to 1,200 mm or less.' : '';
  }

  /** Capture a step without releasing the targets or sending a request. */
  add(count: number) {
    if (this.problem(count, true)) return false;
    const next = this.path(count)?.at(-1);
    if (!next) return false;
    this.frames.push(next);
    return true;
  }

  /** Copy an acknowledged move into an independent draft. Keep the final targets editable. */
  resume(path: Delta[][], count: number) {
    if (!path.length || path.length > 24 || path.some((frame) => frame.length !== count))
      return false;
    this.clear();
    for (const frame of path.slice(0, -1)) this.frames.push(frame.map(([x, y, z]) => [x, y, z]));
    for (const [index, [x, y, z]] of path.at(-1)?.entries() ?? []) this.set(index, [x, y, z]);
    return true;
  }

  /** Submit all simultaneous steps in one edit. A failed enqueue keeps the draft. */
  submit(count: number, send: (command: Command) => boolean, touch?: Touch) {
    if (this.problem(count)) return false;
    const path = this.path(count);
    if (!path || !send({ type: 'commit', op: { op: 'move', path, ...(touch ? { touch } : {}) } }))
      return false;
    this.clear();
    return true;
  }
}

/** Read a strength control. Firm deliberately keeps the original wire format. */
export function touchSetting(value: string): Touch | undefined {
  if (value === 'soft' || value === 'light' || value === 'fine' || value === 'feather')
    return value;
  return undefined;
}

/** Resolve a held press without silently increasing force under fixed pins. */
export function heldPress(bench: Pick<Bench, 'grips' | 'anchors'>, touch?: Touch): Op | null {
  if (!bench.grips?.length) return null;
  if (touch) return bench.anchors.length ? null : { op: 'seat', touch, gap: 0.0016 };
  return { op: 'press', rework: true, refine: true, adaptive: true, dense: true, quality: true };
}

/** Measured vertical clearance of the sheet in millimetres. */
export function clearance(positions: Float32Array) {
  let z = Infinity;
  for (let i = 2; i < positions.length; i += 3) z = Math.min(z, positions[i] ?? Infinity);
  return Number.isFinite(z) ? Math.max(0, Math.round(z * 10000) / 10) : 0;
}

/** A free sheet may be lifted to an absolute table clearance, in millimetres. */
export function carry(
  bench: Pick<Bench, 'grips' | 'held' | 'hand' | 'anchors'>,
  mm: number,
): Op | null {
  if (
    bench.grips?.length ||
    bench.anchors.length ||
    bench.hand ||
    bench.held ||
    !Number.isFinite(mm) ||
    mm < 0 ||
    mm > 200
  )
    return null;
  return { op: 'carry', height: mm / 1000 };
}

/** Pair existing hands by click order. Removing a pair does not change
 * the partners of any other pair. The draft never outlives the grip list. */
export class PinchPlan {
  /** Completed pairs, indexed into the acknowledged grip list. */
  readonly pairs: [number, number][] = [];
  /** First hand awaiting its partner. */
  pending: number | undefined;

  /** True when one to four disjoint pairs are ready to use. */
  get ready() {
    return this.pending === undefined && this.pairs.length > 0;
  }

  /** Choose a hand, cancel a pending choice or remove its whole pair. */
  toggle(index: number, count = MAX_FINGERS) {
    if (!Number.isInteger(index) || index < 0 || index >= Math.min(count, MAX_FINGERS)) return;
    const pair = this.pairs.findIndex((p) => p.includes(index));
    if (pair >= 0) this.pairs.splice(pair, 1);
    else if (this.pending === index) this.pending = undefined;
    else if (this.pending !== undefined) {
      this.pairs.push([this.pending, index]);
      this.pending = undefined;
    } else if (this.pairs.length < MAX_FINGERS / 2 && count >= 2 * this.pairs.length + 2)
      this.pending = index;
  }

  /** Forget all hand indices when changing tool or mesh. */
  clear() {
    const had = this.pending !== undefined || this.pairs.length > 0;
    this.pending = undefined;
    this.pairs.length = 0;
    return had;
  }

  /** Only material points and vertical spacing in metres enter history. */
  operation(grips: readonly UV[], gapMm: number): Op | null {
    if (!this.ready || !Number.isFinite(gapMm) || gapMm < 0.2 || gapMm > 20) return null;
    const pairs: [UV, UV][] = [];
    for (const [i, j] of this.pairs) {
      const a = grips[i],
        b = grips[j];
      if (!a || !b) return null;
      pairs.push([a, b]);
    }
    return { op: 'pinch', pairs, gap: gapMm / 1000 };
  }
}
