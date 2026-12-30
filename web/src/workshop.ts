import { standard } from './handfold';
import type { Layout } from './protocol';

const el = (id: string) => document.getElementById(id) as HTMLElement;
const button = (id: string) => el(id) as HTMLButtonElement;
const slider = () => el('closure') as HTMLInputElement;

/** Reflect a solver frame in the closure control without interrupting a slider gesture. */
export function showClosure(progress: number) {
  const pct = Math.round(progress * 1000) / 10;
  if (!slider().matches(':active')) slider().value = String(pct);
  el('percent').textContent = `${pct}%`;
  el('tuckText').textContent =
    progress === 1
      ? 'Base complete. Orbit to inspect the layers.'
      : progress > 0.45
        ? 'Pull the top edge down to press the layers together.'
        : 'Push either side toward the centre.';
  button('openBase').disabled = progress === 0;
  button('finish').disabled = progress === 1;
}

/** The workshop is a view of the committed operation prefix, with no extra geometric state. */
export function workshop(
  p: Layout | null,
  mask: number | null,
  closing: boolean,
  editable: boolean,
) {
  const guided = mask !== null;
  el('guide').hidden = !guided;
  el('base').hidden = !closing;
  el('adjust').hidden = guided || closing;
  if (guided) {
    let next = true,
      n = 0;
    el('sequence')
      .querySelectorAll('li')
      .forEach((item, i) => {
        const done = !!(mask & (1 << i));
        item.classList.toggle('done', done);
        const mark = item.querySelector('span');
        if (mark) mark.textContent = done ? '✓' : ('ABC'[i] ?? '');
        item.setAttribute('aria-current', next && !done ? 'step' : 'false');
        if (done) n++;
        else next = false;
      });
    el('steps').textContent = `${n} / 3`;
    button('inspect').hidden = mask === 0;
  }
  const full = standard(p);
  button('squeeze').hidden = !full;
  button('squeeze').disabled = !editable || !!p?.angle;
  button('squeeze').title = p?.angle ? 'Unfold first' : 'Tuck both sides inward';
  button('resume').hidden = !p || (p.mask ?? 7) === 7;
  button('resume').disabled = !editable;
  slider().disabled = !editable;
  if (closing) showClosure(p?.closure ?? 0);
}

/** Interpolate the scalar control only. Every displayed pose comes from Julia. */
export class ClosureMotion {
  private request = 0;
  /** Stop a pending automatic close or reopen. */
  stop() {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }
  /** True while a cancellable preview is in progress. */
  get active() {
    return this.request !== 0;
  }
  /** Follow an eased trajectory, preserving a single final history edit. */
  play(start: number, end: number, send: (value: number, final: boolean) => void) {
    this.stop();
    if (start === end) {
      send(end, true);
      return;
    }
    const time = performance.now(),
      duration = 240 + 580 * Math.abs(end - start);
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - time) / duration));
      if (t === 1) {
        this.request = 0;
        send(end, true);
        return;
      }
      send(start + (end - start) * t * t * (3 - 2 * t), false);
      this.request = requestAnimationFrame(tick);
    };
    this.request = requestAnimationFrame(tick);
  }
}
