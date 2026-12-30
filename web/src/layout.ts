import type { Layout, Waterbomb } from './protocol';

/** Material-space preset for the square at the top of A4. */
export const waterbomb: Waterbomb = {
  op: 'waterbomb',
  right: 0.087,
  horizontal: null,
  line: 'A',
  angle: 0,
};

/** Change the right endpoint in metres, select a line or toggle the horizontal link. */
export type Change = { right: number } | { line: Waterbomb['line'] } | { toggle: true };
/** Store only editable parameters. The computed intersection is never a persistent point. */
export function editLayout(base: Layout, change: Change): Waterbomb {
  const { right, horizontal, line, angle } = base;
  const op: Waterbomb = { op: 'waterbomb', right, horizontal, line, angle };
  if ('right' in change) op.right = change.right;
  else if ('toggle' in change) op.horizontal = horizontal === null ? base.height : null;
  else if (line !== change.line) {
    op.line = change.line;
    op.angle = 0;
  }
  return op;
}

/** Bind the precrease panel to authoritative Julia layout responses. */
export function layoutPanel(root: HTMLElement, onEdit: (change: Change) => void) {
  const buttons = root.querySelectorAll<HTMLButtonElement>('button[data-line]');
  const toggle = root.querySelector<HTMLButtonElement>('#link');
  const caption = root.querySelector<HTMLElement>('#linkLabel');
  const endpoint = root.querySelector<HTMLInputElement>('#endpoint');
  const height = root.querySelector<HTMLElement>('#cHeight');
  if (!toggle || !endpoint || !height || !caption) throw new Error('Missing precrease controls');
  let value = '';
  for (const button of buttons) {
    button.onclick = () => onEdit({ line: button.dataset.line as Waterbomb['line'] });
  }
  toggle.onclick = () => onEdit({ toggle: true });
  endpoint.onfocus = () => endpoint.select();
  endpoint.onkeydown = (e) => {
    if (e.key === 'Escape') endpoint.value = value;
    if (e.key === 'Escape' || e.key === 'Enter') endpoint.blur();
  };
  endpoint.onblur = () => {
    if (endpoint.value && endpoint.validity.valid && endpoint.valueAsNumber !== Number(value)) {
      onEdit({ right: endpoint.valueAsNumber / 1000 });
    } else endpoint.value = value;
  };
  return (p: Layout | null, enabled: boolean) => {
    root.hidden = !p;
    if (!p) return;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(p.line === button.dataset.line));
      button.disabled =
        !enabled || !((p.mask ?? 7) & (1 << 'ABC'.indexOf(button.dataset.line ?? '')));
    }
    const linked = p.horizontal === null;
    toggle.setAttribute('aria-pressed', String(linked));
    caption.textContent = linked ? 'Linked' : 'Fixed';
    toggle.title = linked
      ? 'Unlink C at its current height'
      : 'Link C to the intersection of A and B';
    toggle.disabled = !enabled || (p.mask ?? 7) !== 7;
    value = String(Math.round(p.right * 1e6) / 1000);
    if (document.activeElement !== endpoint) endpoint.value = value;
    endpoint.disabled = toggle.disabled;
    height.textContent = String(Math.round(p.height * 1e6) / 1000);
  };
}
