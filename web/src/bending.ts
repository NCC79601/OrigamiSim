import type { StudioClient } from './client';
import type { Delta, UV } from './protocol';

/** Drive one grip at a time and record only solver samples acknowledged by Julia. */
export class Bending {
  private generation = 0;
  private frame = 0;
  private at: UV | null = null;
  private delta: Delta = [0, 0, 0];
  private physical = false;
  private samples = 0;
  private idle = 0;
  private waiting = false;
  private relaxing = false;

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
    this.waiting = this.relaxing = false;
  }

  /** Begin a fresh material pick. A click without displacement makes no change. */
  start(at: UV, physical = false) {
    this.physical = physical;
    this.stop();
    this.at = at;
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
      if (this.relaxing) {
        this.client.send({ type: 'relax' });
      } else if (this.at && this.samples === 599) {
        this.onLimit();
        return;
      } else if (this.at && this.idle < (this.physical ? 2 : 20)) {
        this.sample(false);
        this.idle++;
      } else return;
      this.waitNext();
    });
  }

  private waitNext() {
    this.waiting = true;
    const generation = this.generation;
    this.client.afterEdits(() => {
      if (generation !== this.generation) return;
      this.waiting = false;
      this.schedule();
    });
  }

  private sample(hold: boolean) {
    if (!this.at) return;
    this.client.send({
      ...(this.physical
        ? { type: 'pull' as const, finish: hold }
        : { type: 'bend' as const, hold }),
      ...(this.samples === 0 ? { at: this.at } : {}),
      delta: this.delta,
    });
    this.samples++;
  }

  /** Submit the final pointer location before saving or removing the load. */
  end(hold: boolean) {
    if (!this.at) return;
    this.sample(hold);
    if (hold) this.stop();
    else this.release();
  }

  /** Step the unloaded shell until the server returns a committed frame. */
  release() {
    this.stop();
    this.relaxing = true;
    this.waitNext();
  }

  /** An unloaded document confirms the last step of the release sequence. */
  settled() {
    if (this.relaxing) this.stop();
  }

  /** Whether a release animation can still be cancelled. */
  get releasing() {
    return this.relaxing;
  }
}
