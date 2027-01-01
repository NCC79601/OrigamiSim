import type { Ray } from 'three';
import type { UV } from './protocol';

/** Screen-space location measured in CSS pixels. */
export type ScreenPoint = Pick<PointerEvent, 'clientX' | 'clientY'>;
type Probe<T> = ScreenPoint & { stack: T[]; index: number; delta: number; time: number };

/** A one-shot Hold pick, independent of explicit Layer selection and history. */
export class HoldDepth<T extends { at: UV }> {
  private probe: Probe<T> | undefined;

  /** Read the distinct material hits once at the start of a wheel gesture. */
  constructor(
    private hits: (ray: Ray) => T[],
    private hint?: (label: string) => void,
  ) {}

  /** Current material hit, including any other UVs of the same folded panel. */
  get active() {
    return this.probe?.stack[this.probe.index];
  }

  /** Drop the next Hold target when the view, tool or paper changes. */
  clear() {
    if (!this.probe) return;
    this.probe = undefined;
    this.hint?.('');
  }

  /** Keep the sampled UV through key-up and small pointer jitter. */
  at({ clientX, clientY }: ScreenPoint): UV | null {
    const p = this.probe;
    if (!p) return null;
    if (Math.hypot(clientX - p.clientX, clientY - p.clientY) > 8) this.clear();
    const hit = this.active;
    return hit ? [...hit.at] : null;
  }

  /** Cycle once per wheel detent or touchpad swipe. Timing is strictly
   * view-local. The following gesture records only the resulting UV. */
  scroll(ray: Ray, cursor: ScreenPoint, delta: number, time: number) {
    if (!delta) return;
    this.at(cursor);
    let probe = this.probe;
    if (!probe) {
      const stack = this.hits(ray);
      if (!stack.length) return;
      const { clientX, clientY } = cursor;
      probe = this.probe = { clientX, clientY, stack, index: 0, delta, time };
    } else {
      // A touchpad swipe can deliver dozens of decaying samples. Count
      // repeated mouse detents and direction changes immediately.
      const tail =
        time - probe.time < 120 &&
        delta * probe.delta > 0 &&
        (Math.abs(delta) < 48 || delta !== probe.delta);
      probe.time = time;
      probe.delta = delta;
      if (tail) return;
    }
    const n = probe.stack.length;
    probe.index = (probe.index + Math.sign(delta) + n) % n;
    this.hint?.(
      n === 1
        ? 'Only one layer here'
        : `Layer ${probe.index + 1} / ${n} · Drag to move · Click to hold or release`,
    );
  }
}
