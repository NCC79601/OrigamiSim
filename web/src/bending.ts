import type { StudioClient } from './client';
import type { Delta, UV } from './protocol';

/** Drive one grip at a time and record only solver samples acknowledged by Julia. */
export class Bending {
  private generation = 0;
  private frame = 0;
  private at: UV | null = null;
  private others: UV[] = [];
  private hand = false;
  private delta: Delta = [0, 0, 0];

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
      this.idle++;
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

  private sample(hold: boolean) {
    if (!this.at) return;
    this.client.send({
      type: 'pull',
      finish: hold,
      ...(this.samples === 0
        ? {
            at: this.at,
            interactive: true,
            ...(this.hand ? { hold: true } : { refine: true, quality: true }),
          }
        : {}),
      ...(this.samples === 0 && this.others.length ? { others: this.others } : {}),
      delta: this.delta,
    });
    this.samples++;
  }

  /** Submit the final pointer location before saving or removing the load. */
  end() {
    if (!this.at) return;
    this.sample(true);
    this.stop();
  }
}
