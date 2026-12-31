import { Vector3 } from 'three';
import type { Command, Delta } from './protocol';

/** Maximum number of simultaneous material grips in a bench snapshot. */
export const MAX_FINGERS = 5;

/** A local draft relative to one stationary mesh. Slots follow bench.grips,
 * so moving one target cannot reorder or release the other fingers. */
export class HandPlan {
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

  /** Forget all targets before the reference mesh or tool changes. */
  clear() {
    const had = this.offsets.size > 0;
    this.offsets.clear();
    return had;
  }

  /** Submit one simultaneous keyframe. A failed enqueue keeps the draft. */
  submit(count: number, send: (command: Command) => boolean) {
    if (count < 2 || count > MAX_FINGERS || !this.offsets.size) return false;
    for (const index of this.offsets.keys()) if (index < 0 || index >= count) return false;
    const offsets = Array.from(
      { length: count },
      (_, i): Delta => this.offsets.get(i) ?? [0, 0, 0],
    );
    if (!send({ type: 'commit', op: { op: 'move', path: [offsets] } })) return false;
    this.clear();
    return true;
  }
}
