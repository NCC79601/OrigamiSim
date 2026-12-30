import { Pane } from 'tweakpane';
import type { FrameState } from './protocol';

/** Time from input to a completed renderer submission, distinct from Julia solve time. */
export class Diagnostics {
  private readonly data = { contacts: '—', solve: '—', residual: '—', submitted: '—', updates: 0 };
  private readonly pane: Pane;
  private readonly pending = new Map<number, number>();
  private times: number[] = [];
  /** Attach a collapsible local metrics display. */
  constructor(container: HTMLElement) {
    this.pane = new Pane({ container, title: 'Paper mesh' });
    for (const [key, label] of [
      ['contacts', 'Self-contact pairs'],
      ['solve', 'Julia solve'],
      ['residual', 'Residual'],
      ['submitted', 'Input to draw'],
      ['updates', 'New frames/s'],
    ] as const) {
      this.pane.addBinding(this.data, key, { label, readonly: true, interval: 250 });
    }
    window.setInterval(() => this.refresh(), 250);
  }
  private refresh() {
    const cutoff = performance.now() - 1000;
    this.times = this.times.filter((t) => t > cutoff);
    this.data.updates = this.times.length;
  }
  /** Track all inputs even when rendering multiple responses in one frame. */
  accept(state: FrameState, start: number) {
    this.pending.set(state.id, start);
    this.data.contacts = state.bench ? String(state.bench.contacts) : 'Off';
    this.data.solve = `${state.solveMs.toFixed(3)} ms`;
    this.data.residual = `${state.residual.toExponential(2)} N`;
  }
  /** Record when the newest paper geometry was submitted to WebGL. */
  rendered(id: number) {
    const now = performance.now();
    if (!this.pending.has(id)) return;
    this.times.push(now);
    for (const [key, start] of this.pending) {
      if (key > id) continue;
      const elapsed = now - start;
      this.data.submitted = `${elapsed.toFixed(1)} ms`;
      performance.measure('paper-response', { start, end: now });
      this.pending.delete(key);
    }
    if (performance.getEntriesByName('paper-response').length > 2000)
      performance.clearMeasures('paper-response');
  }
}
