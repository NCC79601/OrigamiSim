import { createElement, Eraser, File, FlipVertical2, Hand, PenLine, Waves } from 'lucide';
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
export function stepName(op?: Op): string {
  if (!op) return 'A4 sheet';
  if (op.op === 'bend') return 'Hold bend';
  if (op.op === 'release') return 'Release';
  if (op.op === 'clear') return 'Clear crease';
  if (op.op === 'crease') return 'Draw crease';
  return op.angle > 0 ? 'Valley fold' : op.angle < 0 ? 'Mountain fold' : 'Unfold';
}

/** Reuse earlier rows while appending steps or changing the cursor. */
export function renderHistory(container: HTMLElement, doc: FoldDocument) {
  const { cursor, ops } = doc;
  const rows = container.children;
  while (rows.length > ops.length + 1) container.lastElementChild?.remove();
  for (let i = 0; i <= ops.length; i++) {
    const op = ops[i - 1];
    let row = rows.item(i);
    const key = op && 'angle' in op ? op.op + op.angle : (op?.op ?? 'sheet');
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
      button.append(createElement(icon), stepName(op));
      if (op && 'angle' in op) {
        const value = document.createElement('span');
        value.textContent = `${degrees(op.angle)}°`;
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
