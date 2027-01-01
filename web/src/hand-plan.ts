import { Vector3 } from 'three';
import type { Bench, Command, Delta, Op, Touch, UV } from './protocol';

/** Maximum number of simultaneous material grips in a bench snapshot. */
export const MAX_FINGERS = 8;

const validCount = (count: number) => Number.isInteger(count) && count >= 1 && count <= MAX_FINGERS;

// The simultaneous travel of a step is its longest fingertip movement.
function travel(frame: Delta[], previous?: Delta[]) {
  let longest = 0;
  for (const [i, [x, y, z]] of frame.entries()) {
    const [a, b, c] = previous?.[i] ?? [0, 0, 0];
    longest = Math.max(longest, Math.hypot(x - a, y - b, z - c));
  }
  return longest;
}

// Interpolate each finger in the plane of its contact, waypoint and
// destination. Keep all three user-specified points at the same times
// across fingers. Avoid a circular detour for stops and near U-turns.
const arcSteps = 10;
function through(mid: Delta, end: Delta, steps: number, pivot: number): Delta[] {
  const a = new Vector3(...mid);
  const b = new Vector3(...end);
  const half = b.length() / 2;
  const u = b.clone().normalize();
  const d = a.clone().addScaledVector(b, -0.5);
  const along = d.dot(u);
  const v = d.clone().addScaledVector(u, -along);
  const height = v.length();
  v.normalize();
  const c = (d.lengthSq() - half * half) / (2 * Math.max(height, 1e-10));
  const angle = Math.atan2(half, -c);
  const via = Math.atan2(along, height - c);
  const radius = Math.hypot(c, half);
  const straight = half < 1e-7 || height < 1e-7 || angle + Math.abs(via) > Math.PI;
  const phase = pivot / steps;
  return Array.from({ length: steps }, (_, i): Delta => {
    const progress = (i + 1) / steps;
    if (i + 1 === pivot) return mid;
    if (i + 1 === steps) return end;
    // An out-and-back finger brakes at its turning point. Other arcs
    // remap time monotonically without changing the three controls.
    if (phase !== 0.5 && half < 1e-7 && b.lengthSq() === 0) {
      const s = progress < phase ? progress / phase : (1 - progress) / (1 - phase);
      return a
        .clone()
        .multiplyScalar(Math.sin((s * Math.PI) / 2))
        .toArray();
    }
    const t =
      phase === 0.5
        ? progress
        : (2 / Math.PI) *
          Math.atan(Math.tan((progress * Math.PI) / 2) / Math.tan((phase * Math.PI) / 2));
    if (straight)
      return (t < 0.5 ? a.clone().multiplyScalar(2 * t) : a.clone().lerp(b, 2 * t - 1)).toArray();
    const theta = t < 0.5 ? -angle + (angle + via) * 2 * t : via + (angle - via) * (2 * t - 1);
    return u
      .clone()
      .multiplyScalar(half + radius * Math.sin(theta))
      .addScaledVector(v, c + radius * Math.cos(theta))
      .toArray();
  });
}

/** A local draft relative to one stationary mesh. Slots follow bench.grips,
 * so moving one target cannot reorder or release the other fingers. */
export class HandPlan {
  /** Interpolate through one explicit waypoint before sending ordinary move frames. */
  arc = false;
  private alignedDraft = false;
  private timing = new Map<number, number>();
  private frames: Delta[][] = [];
  private offsets = new Map<number, Delta>();
  private pending:
    | {
        count: number;
        arc: boolean;
        alignedDraft: boolean;
        timing: Map<number, number>;
        frames: Delta[][];
        offsets: Map<number, Delta>;
      }
    | undefined;

  /** Draft a single editable lift to a point pin. Only the finger has a
   * target. Neither the route nor the support implies a hinge in the sheet. */
  aimAtPin(origin: Vector3, pin: Vector3, below = false) {
    if (Math.hypot(pin.x - origin.x, pin.y - origin.y) < 0.02) return false;
    const draft = new HandPlan();
    if (!draft.aimFinger(0, 1, origin, pin, below)) return false;
    this.clear();
    this.arc = true;
    this.frames = draft.frames;
    this.offsets = draft.offsets;
    return true;
  }

  /** Set the lift of one finger without changing its neighbours or sampling
   * a fold axis. The intermediate point of each arc stays editable. */
  aimFinger(index: number, count: number, origin: Vector3, pin: Vector3, below: boolean) {
    if (!validCount(count) || !Number.isInteger(index) || index < 0 || index >= count) return false;
    if (this.steps > 1 || (this.frames[0] && this.frames[0].length !== count)) return false;
    const end = pin.clone().sub(origin);
    const span = Math.hypot(end.x, end.y);
    if (!(span >= 0.004)) return false;
    const side = below ? -1 : 1;
    const via: Delta = [end.x / 2, end.y / 2, side * (Math.max(0, side * end.z) + span / 2)];
    end.z += side * 0.002;
    if (!(Math.hypot(...via) <= 0.4 && end.length() <= 0.4)) return false;
    // Other targets drafted before the first snap should still travel straight.
    const frame =
      this.frames[0]?.slice() ??
      Array.from({ length: count }, (_, i): Delta => {
        const [x, y, z] = this.offsets.get(i) ?? [0, 0, 0];
        return [x / 2, y / 2, z / 2];
      });
    this.arc = true;
    frame[index] = via;
    this.frames = [frame];
    this.set(index, end.toArray());
    return true;
  }

  /** Replace one goal, or remove it on a tap or a return to the contact. */
  set(index: number, delta?: Delta) {
    this.pending = undefined;
    if (delta && Math.hypot(...delta) > 1e-7) this.offsets.set(index, delta);
    else this.offsets.delete(index);
  }

  /** World-space target or captured control point, in metres. */
  goal(index: number, contact: Vector3, step?: number) {
    const delta = step === undefined ? this.offsets.get(index) : this.frames[step]?.[index];
    return delta && contact.clone().add(new Vector3(...delta));
  }

  /** Expose only distinct, draggable controls, never interpolated arc samples. */
  waypoints(index: number, contact: Vector3) {
    const controls: { point: Vector3; step: number }[] = [];
    const end = this.goal(index, contact) ?? contact;
    for (let step = 0; step < this.steps; step++) {
      const point = this.goal(index, contact, step);
      if (!point || point.equals(contact) || point.equals(end)) continue;
      if (!controls.some((p) => p.point.equals(point))) controls.push({ point, step });
    }
    return controls;
  }

  /** Change one recorded position without moving later targets or mutating a sent path. */
  moveWaypoint(index: number, step: number, delta: Delta) {
    const frame = this.frames[step];
    if (!frame?.[index]) return;
    const adjusted = frame.slice();
    adjusted[index] = delta;
    this.frames[step] = adjusted;
  }

  /** Number of captured intermediate steps. Move also sends the live target. */
  get steps() {
    return this.frames.length;
  }

  /** Move a finger's waypoint earlier or later in the shared motion.
   * The saved path needs no timing metadata or wall clock. */
  retime(index: number, direction: number) {
    const mid = this.frames[0]?.[index];
    if (!this.arc || this.steps !== 1 || !mid || !direction || !Number.isFinite(direction)) return;
    const end = this.offsets.get(index) ?? [0, 0, 0];
    if (Math.hypot(...mid) < 1e-7 || mid.every((v, i) => v === end[i])) return;
    const slot = Math.max(2, Math.min(10, (this.timing.get(index) ?? 6) + Math.sign(direction)));
    if (slot === 6) this.timing.delete(index);
    else this.timing.set(index, slot);
    return slot / 12;
  }

  private track(index: number, mid: Delta, end: Delta) {
    const steps = this.timing.size ? 12 : arcSteps;
    return through(mid, end, steps, this.timing.get(index) ?? steps / 2);
  }

  /** World path of this target, omitting stationary repeat coordinates. */
  trail(index: number, contact: Vector3) {
    const points = [contact];
    const append = (offset: Delta | undefined) => {
      const p = offset ? contact.clone().add(new Vector3(...offset)) : contact;
      if (!points.at(-1)?.equals(p)) points.push(p);
    };
    const mid = this.frames[0]?.[index];
    const end = this.offsets.get(index);
    if (this.arc && mid && this.steps === 1) {
      for (const offset of this.track(index, mid, end ?? [0, 0, 0])) append(offset);
    } else {
      for (const frame of this.frames) append(frame[index]);
      append(end);
    }
    return points;
  }

  /** Forget all targets before the reference mesh or tool changes. */
  clear() {
    const had = this.offsets.size > 0 || this.frames.length > 0 || !!this.pending;
    this.pending = undefined;
    this.alignedDraft = false;
    this.offsets.clear();
    this.timing.clear();
    this.frames.length = 0;
    return had;
  }

  private path(count: number) {
    if (!validCount(count) || this.frames.some((frame) => frame.length !== count)) return null;
    for (const index of this.offsets.keys()) if (index < 0 || index >= count) return null;
    const offsets = Array.from(
      { length: count },
      (_, i): Delta => this.offsets.get(i) ?? [0, 0, 0],
    );
    // A tap on the current target clears only that finger. After a captured
    // step this can represent a deliberate return to the starting position.
    if (travel(offsets, this.frames.at(-1)) < 1e-9) return [...this.frames];
    const mid = this.frames[0];
    if (this.arc && mid && this.steps === 1) {
      const tracks = mid.map((p, i) => this.track(i, p, offsets[i] ?? [0, 0, 0]));
      return Array.from({ length: tracks[0]?.length ?? 0 }, (_, i) =>
        tracks.map((track) => track[i] ?? ([0, 0, 0] as Delta)),
      );
    }
    return [...this.frames, offsets];
  }

  /** Explain why the current draft would violate the shared motion budget. */
  problem(count: number, adding = false) {
    if (this.arc && adding && this.steps) return 'Drag to the end of the arc.';
    if (this.arc && !adding && this.steps !== 1)
      return count === 1
        ? 'Set one waypoint for the arc or choose Steps.'
        : 'Set one waypoint for the arc or choose Targets.';
    if (adding && this.steps >= 23) return 'The last step is reserved for Move.';
    const path = this.path(count);
    if (this.arc && !adding && path?.length === 1) return 'Drag a target to finish the arc.';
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
  resume(path: Delta[][], count: number, aligned = false) {
    if (
      !validCount(count) ||
      !path.length ||
      path.length > 24 ||
      path.some((frame) => frame.length !== count)
    )
      return false;
    this.clear();
    this.arc = false;
    this.alignedDraft = aligned;
    for (const frame of path.slice(0, -1)) this.frames.push(frame.map(([x, y, z]) => [x, y, z]));
    for (const [index, [x, y, z]] of path.at(-1)?.entries() ?? []) this.set(index, [x, y, z]);
    return true;
  }

  /** Submit all simultaneous steps in one edit. A failed enqueue keeps the draft. */
  submit(
    count: number,
    send: (command: Command) => boolean,
    touch?: Touch,
    packet = false,
    stackGrip = false,
  ) {
    if (this.problem(count)) return false;
    const path = this.path(count);
    const support = count === 1 ? { steady: true, adaptive: true, narrow: true } : {};
    if (
      !path ||
      !send({
        type: 'commit',
        op: {
          op: 'move',
          path,
          swept: true,
          glide: true,
          forceOnly: true,
          ...support,
          ...((this.arc || this.alignedDraft) && count === 1 ? { alignSamples: true } : {}),
          ...(packet && count === 1 ? { packet: true } : {}),
          ...(stackGrip && count >= 2 ? { stackGrip: true } : {}),
          ...(touch ? { touch } : {}),
        },
      })
    )
      return false;
    // Keep the editable waypoint and live offsets separate from the sampled
    // wire path until the next mesh, cancellation, or a new target replaces it.
    this.pending = {
      count,
      arc: this.arc,
      alignedDraft: this.alignedDraft,
      timing: this.timing,
      frames: this.frames,
      offsets: this.offsets,
    };
    this.alignedDraft = false;
    this.frames = [];
    this.offsets = new Map();
    this.timing = new Map();
    return true;
  }

  /** Recover a rejected gesture on the same sheet without replaying or resending it. */
  restoreRejected(count: number) {
    const draft = this.pending;
    this.pending = undefined;
    if (!draft || draft.count !== count || draft.arc !== this.arc) return false;
    this.alignedDraft = draft.alignedDraft;
    this.timing = draft.timing;
    this.frames = draft.frames;
    this.offsets = draft.offsets;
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
export function heldPress(
  bench: Pick<Bench, 'grips' | 'anchors'>,
  touch?: Touch,
  supported = false,
): Op | null {
  if (!bench.grips?.length) return null;
  return {
    op: 'seat',
    touch: touch ?? 'firm',
    gap: 0.0016,
    verified: true,
    transmit: true,
    ...(supported ? { continueSolve: true } : {}),
    rework: true,
  };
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
