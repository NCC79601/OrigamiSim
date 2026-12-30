import { stepName } from './history';
import type { Bench, FoldDocument, UV } from './protocol';
import type { Tool } from './scene';

/** Resolve a required studio control at startup. */
export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing studio element ${id}`);
  return item as T;
}
const messages: Record<Tool, [string, string, string]> = {
  grab: [
    'Grab paper',
    'Drag the middle of an edge to the opposite side. Grab a corner or the interior to lift one point.',
    'Drag an edge toward the dashed line',
  ],
  brush: [
    'Press a bend',
    'Sweep along the curved rim. Only the compressed part of a bend will hold a crease.',
    'Brush the bend, then release',
  ],
  pin: [
    'Pin a point',
    'Click the paper to fix a point. Click a gold lock to release it.',
    'Click a point to pin or unpin',
  ],
  clamp: [
    'Clamp a panel',
    'Click inside a panel to hold all its nodes in place. On an undivided sheet this fixes the whole page.',
    'Click a panel to clamp it',
  ],
  pick: [
    'Select a layer',
    'Click where layers overlap. Use Next to reach the layer underneath.',
    'Click a stack to choose a layer',
  ],
  align: ['Align edges', 'Choose two panel edges to mark their fold line.', 'Select two edges'],
  through: [
    'Through points',
    'Select two points to place a straight crease across one panel.',
    'Click two points or drag a line',
  ],
};
/** Update tool instructions and selection state without modifying the document. */
export function describeTool(tool: Tool, b: Bench, selection: { index: number; count: number }) {
  const held = b.held;
  const [title, tip, hint] = messages[tool];
  element('action').textContent = title;
  element('tip').textContent =
    selection.count > 0 && tool === 'grab'
      ? 'Drag the selected layer. Unlock it to grab a whole edge again.'
      : held
        ? 'Sweep along the curved rim opposite the green edge. Release the mouse to let the paper spring back.'
        : tip;
  element('hint').textContent =
    selection.count && tool === 'grab' ? 'Pull the selected layer' : hint;
  element('lock').hidden = !selection.count;
  element('layer').textContent = `Layer ${selection.index + 1} / ${selection.count}`;
  element<HTMLButtonElement>('next').disabled = selection.count <= 1;
  element('status').textContent = held
    ? held.progress === 1
      ? 'Edges aligned'
      : 'Edge held'
    : selection.count
      ? 'Layer locked'
      : b.anchors.length
        ? 'Pinned'
        : 'Free';
  element('keepRow').hidden = tool !== 'brush';
  element('liftRow').hidden = tool !== 'grab';
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
    btn.disabled = !!held && btn.dataset.tool !== 'brush';
  }
}
/** Render the exact material anchors independently of their visibility in the scene. */
export function supports(b: Bench, highlight: (at?: UV) => void, remove: (i: number) => void) {
  element('fixed').textContent = b.fixed.length + (b.fixed.length === 1 ? ' node' : ' nodes');
  element('support').textContent = b.held
    ? 'Small gold dots include temporary supports. Let go to release them.'
    : b.anchors.length
      ? 'Hollow marks are behind the paper. Click a row to release it.'
      : 'Pin a point to hold it while you pull.';
  const list = element('anchors');
  list.replaceChildren();
  for (const [i, a] of b.anchors.entries()) {
    const button = document.createElement('button');
    button.textContent =
      (a.panel ? 'Clamp' : 'Pin') +
      ' ' +
      (i + 1) +
      '  ·  ' +
      a.at.map((v) => Math.round(1000 * v)).join(', ') +
      ' mm';
    const x = document.createElement('span');
    x.textContent = '×';
    button.append(x);
    button.disabled = !!b.held;
    button.title = `Release ${button.textContent}`;
    button.onmouseenter = button.onfocus = () => highlight(a.at);
    button.onmouseleave = button.onblur = () => highlight();
    button.onclick = () => {
      highlight();
      remove(i);
    };
    list.append(button);
  }
}
/** Seek the cached prefix by clicking a timeline entry. */
export function timeline(doc: FoldDocument, jump: (cursor: number) => void) {
  const { ops, cursor } = doc;
  element('count').textContent = `${cursor} / ${ops.length}`;
  element<HTMLButtonElement>('undo').disabled = cursor === 0;
  element<HTMLButtonElement>('redo').disabled = cursor === ops.length;
  const list = element('history');
  list.replaceChildren();
  const last = Math.min(ops.length, cursor + 4);
  for (let i = last; i >= Math.max(0, last - 30); i--) {
    const entry = document.createElement('li'),
      button = document.createElement('button'),
      number = document.createElement('span');
    number.textContent = String(i).padStart(2, '0');
    const op = ops[i - 1];
    button.append(number, op ? stepName(op) : 'Blank paper');
    if (cursor === i) button.setAttribute('aria-current', 'step');
    if (i > cursor) button.className = 'future';
    button.onclick = () => jump(i);
    entry.append(button);
    list.append(entry);
  }
}
