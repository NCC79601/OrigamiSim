import { createElement, Eraser, File, FlipVertical2, Hand, PenLine, Waves } from 'lucide';
import { strokeIndex } from './handfold';
import type { FoldDocument, Op } from './protocol';

/** Signed display degrees, rounded independently of the stored rest angle. */
export const degrees = (angle: number) => Math.round((angle * 1800) / Math.PI) / 10;
/** Translate signed degrees to the bounded interactive range. */
export const radians = (deg: number) => Math.max(-175, Math.min(175, deg)) * (Math.PI / 180);
/** Reference diagonal of the top square of a portrait sheet. */
export const diagonal: Op = { op: 'crease', a: [0, 0.297], b: [0.21, 0.087], angle: 0 };
/** Initial sample, keeping the unfolded state accessible by undo. */
export const example: FoldDocument = {
  version: 1,
  paper: 'a4',
  ops: [diagonal, { op: 'fold', angle: radians(35) }],
  cursor: 2,
};

/** History entries are indexed by the number of operations already applied. */
export function stepName(op?: Op, previous?: Op): string {
  if (!op) return 'A4 sheet';
  if (op.op === 'bench') return 'Free fold';
  if (op.op === 'score') return op.kind === 'mountain' ? 'Score mountain' : 'Score valley';
  if (op.op === 'mark') return op.guide === 'align' ? 'Align edges' : 'Through points';
  if (op.op === 'anchor') return op.panel ? 'Toggle clamp' : 'Toggle pin';
  if (op.op === 'pull') return 'Pull paper';
  if (op.op === 'press') return 'Press layers';
  if (op.op === 'settle') return 'Relax paper';
  if (op.op === 'bend') return 'Hold bend';
  if (op.op === 'pins') return op.points.length ? 'Fix paper' : 'Remove pins';
  if (op.op === 'trace') return `Draw ${'ABC'[strokeIndex(op.a, op.b)]}`;
  if (op.op === 'select') return `Pre-fold ${op.line}`;
  if (op.op === 'collapse')
    return op.progress === 1 ? 'Waterbomb base' : op.progress ? 'Tuck sides' : 'Open base';
  if (op.op === 'release') return 'Release';
  if (op.op === 'clear') return 'Clear crease';
  if (op.op === 'crease') return 'Draw crease';
  if (op.op === 'waterbomb') {
    if (previous?.op !== 'waterbomb') return `Waterbomb · ${op.line}`;
    if (op.horizontal !== previous.horizontal) return op.horizontal === null ? 'Link C' : 'Fix C';
    if (op.right !== previous.right) return 'Move A';
    return `Pre-fold ${op.line}`;
  }
  if (!('angle' in op)) return 'Edit';
  return op.angle > 0 ? 'Valley fold' : op.angle < 0 ? 'Mountain fold' : 'Unfold';
}

/** Reuse earlier rows while appending steps or changing the cursor. */
export function renderHistory(container: HTMLElement, doc: FoldDocument) {
  const { cursor, ops } = doc;
  const rows = container.children;
  while (rows.length > ops.length + 1) container.lastElementChild?.remove();
  let previous: Op | undefined;
  for (let i = 0; i <= ops.length; i++) {
    const op = ops[i - 1];
    let row = rows.item(i);
    const label = stepName(op, previous);
    let display = op && 'angle' in op ? `${degrees(op.angle)}°` : '';
    if (op?.op === 'waterbomb') {
      if (previous?.op !== 'waterbomb' || previous.right !== op.right)
        display = `${Math.round(op.right * 1e6) / 1000} mm`;
      else if (previous.horizontal !== op.horizontal)
        display = op.horizontal === null ? 'A × B' : `${Math.round(op.horizontal * 1e6) / 1000} mm`;
    }
    if (op?.op === 'collapse') display = `${Math.round(100 * op.progress)}%`;
    if (op?.op === 'pull')
      display = `${Math.round(Math.hypot(...(op.path.at(-1) ?? [0, 0, 0])) * 1000)} mm`;
    if (op?.op === 'mark') display = op.kind === 'valley' ? 'Valley' : 'Mountain';
    if (op?.op === 'pins' && op.points.length) display = `${op.points.length} fixed`;
    const key = label + display;
    if (op && (op.op === 'waterbomb' || op.op === 'crease' || op.op === 'clear')) previous = op;
    if (!row || row.getAttribute('data-key') !== key) {
      const button = document.createElement('button');
      button.dataset.index = String(i);
      button.dataset.key = key;
      const icon = !op
        ? File
        : op.op === 'bend'
          ? Waves
          : op.op === 'release'
            ? Hand
            : op.op === 'crease'
              ? PenLine
              : op.op === 'clear'
                ? Eraser
                : FlipVertical2;
      button.append(createElement(icon), label);
      if (display) {
        const value = document.createElement('span');
        value.textContent = display;
        button.append(value);
      }
      if (row) row.replaceWith(button);
      else container.append(button);
      row = button;
    }
    if (i === cursor) row.setAttribute('aria-current', 'step');
    else row.removeAttribute('aria-current');
    row.classList.toggle('future', i > cursor);
  }
  rows.item(cursor)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
