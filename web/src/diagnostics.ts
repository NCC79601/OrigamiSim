import type { FrameState } from './protocol';

/** Time from input to a completed renderer submission, distinct from Julia solve time. */
export class Diagnostics {
  private readonly data = { contacts: '—', solve: '—', residual: '—', submitted: '—', updates: 0 };
  private readonly timer: number;
  private readonly pending = new Map<number, number>();
  private times: number[] = [];
  /** Attach a collapsible local metrics display. */
  constructor(container: HTMLElement) {
    const table = document.createElement('table');
    table.className = 'table table-sm table-borderless mb-0';
    table.setAttribute('aria-label', 'Paper simulation');
    const body = table.createTBody();
    const rows = (
      [
        ['contacts', 'Self-contact pairs'],
        ['solve', 'Julia solve'],
        ['residual', 'Residual'],
        ['submitted', 'Input to draw'],
        ['updates', 'New frames/s'],
      ] as const
    ).map(([key, label]) => {
      const row = body.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.className = 'fw-normal text-body-secondary';
      heading.textContent = label;
      row.append(heading);
      const value = row.insertCell();
      value.className = 'text-end';
      return { key, value };
    });
    container.replaceChildren(table);
    this.timer = window.setInterval(() => {
      this.refresh();
      if (container.closest('[hidden]')) return;
      for (const { key, value } of rows) value.textContent = String(this.data[key]);
    }, 250);
  }
  /** Stop the local readout refresh when the workspace closes. */
  dispose() {
    window.clearInterval(this.timer);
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
