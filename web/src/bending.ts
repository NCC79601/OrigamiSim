import type { StudioClient } from './client';
import type { Delta, UV } from './protocol';

// Distance from a corner to the proposed shortcut. Clamp to the segment
// so even a straight out-and-back drag retains its reversal.
function deviation(a: Delta, p: Delta, b: Delta) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2];
  const u = p[0] - a[0],
    v = p[1] - a[1],
    w = p[2] - a[2];
  const d = x * x + y * y + z * z;
  const t = d ? Math.min(1, Math.max(0, (u * x + v * y + w * z) / d)) : 0;
  return Math.hypot(u - t * x, v - t * y, w - t * z);
}

// Keep a small tail of the actual finger stroke between solver replies.
// Only pending points can be simplified. Reserve the last sample for release.
function retain(path: Delta[], start: Delta, limit: number) {
  while (path.length > 1) {
    // Protect the outermost excursion in each axis. This keeps a shallow
    // rounded lift, or a sideways reach under a flap, through a long frame.
    const corners = new Set<number>();
    for (const k of [0, 1, 2] as const) {
      let hi = start[k],
        lo = hi,
        upper = -1,
        lower = -1;
      for (const [j, d] of path.entries()) {
        if (d[k] > hi) {
          hi = d[k];
          upper = j;
        }
        if (d[k] < lo) {
          lo = d[k];
          lower = j;
        }
      }
      const end = path.at(-1)?.[k] ?? start[k];
      if (hi - Math.max(end, start[k]) > 0.00005) corners.add(upper);
      if (Math.min(end, start[k]) - lo > 0.00005) corners.add(lower);
    }
    let cost = Infinity,
      index = -1;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i - 1] ?? start,
        p = path[i],
        b = path[i + 1];
      if (!p || !b) continue;
      const error = deviation(a, p, b) + (corners.has(i) ? 1 : 0);
      if (error < cost) {
        index = i;
        cost = error;
      }
    }
    if (index < 0 || (path.length <= limit && cost > 0.00015)) return;
    path.splice(index, 1);
  }
}

/** Drive one grip at a time and record only solver samples acknowledged by Julia. */
export class Bending {
  private generation = 0;
  private frame = 0;
  private at: UV | null = null;
  private others: UV[] = [];
  private hand = false;
  private delta: Delta = [0, 0, 0];
  private last: Delta = [0, 0, 0];
  private readonly tail: Delta[] = [];

  private samples = 0;
  private idle = 0;
  private waiting = false;

  /** Attach to the ordered transport shared with history commands. */
  constructor(
    private readonly client: Pick<StudioClient, 'send' | 'afterEdits'>,
    private readonly onLimit: () => void,
  ) {}

  /** Drop outstanding animation callbacks, including those waiting for a server frame. */
  stop() {
    this.generation++;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.at = null;
    this.waiting = false;
    this.tail.length = 0;
    this.last = [0, 0, 0];
  }

  /** Begin a fresh material pick. A click without displacement makes no change. */
  start(at: UV, others: UV[] = [], hand = false) {
    this.stop();
    this.at = at;
    this.others = others;
    this.hand = hand;
    this.samples = 0;
  }

  /** Coalesce pointer events, then let the spring catch up even after motion pauses. */
  move(delta: Delta) {
    if (!this.at) return;
    this.delta = delta;
    if (this.hand) {
      this.tail.push(delta);
      retain(this.tail, this.last, Math.min(9, 600 - this.samples));
    }
    this.idle = 0;
    if (!this.frame && !this.waiting) this.schedule();
  }

  private schedule() {
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.flush();
    });
  }

  private flush() {
    if (this.at && this.samples === 599) {
      this.onLimit();
      return;
    } else if (this.at && this.idle < 2) {
      this.sample(false);
      if (!this.tail.length) this.idle++;
    } else return;
    this.waitNext();
  }

  private waitNext() {
    this.waiting = true;
    const generation = this.generation;
    this.client.afterEdits(() => {
      if (generation !== this.generation) return;
      this.waiting = false;
      // If a newer input arrived during the solve, the display already
      // has a frame queued. Start the next solve in parallel with paint.
      if (!this.idle) this.flush();
      else this.schedule();
    });
  }

  private sample(finish: boolean) {
    if (!this.at) return;
    // A single final request is the history barrier. Sending queued samples
    // separately here could allow another tool or Save to overtake release.
    const via = finish ? this.tail.slice(0, -1) : [];
    const delta = finish ? this.delta : (this.tail.shift() ?? this.delta);
    this.client.send({
      type: 'pull',
      finish,
      ...(via.length ? { via } : {}),
      ...(this.samples === 0
        ? {
            at: this.at,
            interactive: true,
            ...(this.hand ? { hold: true } : { refine: true, quality: true }),
          }
        : {}),
      ...(this.samples === 0 && this.others.length ? { others: this.others } : {}),
      delta,
    });
    this.last = delta;
    this.samples++;
  }

  /** Submit the final pointer location before saving or removing the load. */
  end() {
    if (!this.at) return;
    this.sample(true);
    this.stop();
  }
}
