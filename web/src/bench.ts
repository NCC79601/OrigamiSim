import { stepName } from './history';
import type { LayerEditor } from './layer-editor';
import type { Bench, FoldDocument, UV } from './protocol';
import type { Tool } from './scene';

/** Resolve a required studio control at startup. */
export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing studio element ${id}`);
  return item as T;
}
const hints: Record<Tool, string> = {
  grab: 'Drag a corner or edge to meet another',
  pull: 'Drag to lift · Scroll while dragging to change depth',
  brush: 'Click a flap to press down · Drag along a bend to crease',
  pin: 'Click to pin more points · Click a lock to release',
  clamp: 'Click inside a highlighted panel to hold it',
  pick: 'Click the stack to choose a layer',
  align: 'Select two edges on one panel',
  through: 'Click two points or drag a line',
};

/** Keep the primary tool active until explicitly changed. */
export function describeTool(
  tool: Tool,
  b: Bench,
  { selection, group }: Pick<LayerEditor, 'selection' | 'group'>,
) {
  const merged = group.size > 1;
  const pinning = tool === 'pin' || tool === 'clamp';
  const guiding = tool === 'through' || tool === 'align';
  const held = !!b.held;
  const contextual = pinning || guiding || !!selection.count;
  element('hint').textContent = merged
    ? 'Drag where the selected layers overlap · Split for one layer'
    : selection.count && tool === 'grab'
      ? b.spread
        ? 'Drag the selected layer to lift it'
        : 'Drag to lift · Press down toward the table'
      : tool === 'grab' && !b.spread
        ? 'Pull a layer or unfold to make a new fold'
        : tool === 'brush' && held
          ? 'Trace the bend to set a crease'
          : tool === 'brush' && b.spread
            ? 'Bend the sheet before pressing a crease'
            : hints[tool];
  element('lock').hidden = !selection.count || held;
  const actions = !!selection.count && !held && !pinning && !guiding;
  element('merge').hidden = !actions || !group.canMerge;
  element('split').hidden = !merged;
  element('lower').hidden = !actions || b.spread;
  element('press').hidden = held || pinning || guiding || b.spread;
  const press = element('press').querySelector('span');
  if (press) press.textContent = selection.count ? 'Flatten all' : 'Flatten';
  element('layer').textContent = merged
    ? `Layers ${group.first + 1}–${group.last + 1} / ${selection.count}`
    : `Layer ${selection.index + 1} / ${selection.count}`;
  element<HTMLButtonElement>('next').disabled = selection.count <= 1;
  element('pins').hidden = !pinning;
  element('guides').hidden = !guiding;
  element('keepRow').hidden = tool !== 'brush' || !held;
  element('liftRow').hidden = tool !== 'pull';
  element('handling').hidden = held || contextual;
  element('release').hidden =
    !held && (b.spread || contextual || element('release').dataset.relaxed === 'true');
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    const active =
      btn.id === 'pin' ? pinning : btn.id === 'guide' ? guiding : btn.dataset.tool === tool;
    btn.setAttribute('aria-pressed', String(active));
    btn.disabled =
      (held && btn.dataset.tool !== 'brush') ||
      (merged && !['grab', 'pull', 'pick'].includes(btn.id));
  }
  const clamp = element<HTMLButtonElement>('clamp');
  clamp.disabled = held || merged || b.panels.length < 2;
  clamp.title =
    b.panels.length < 2
      ? 'Complete a crease across the sheet before clamping a panel'
      : 'Hold the whole panel';
}
/** Render the exact material anchors independently of their visibility in the scene. */
export function supports(b: Bench, highlight: (at?: UV) => void, remove: (i: number) => void) {
  element('fixed').textContent = b.fixed.length + (b.fixed.length === 1 ? ' node' : ' nodes');
  element('restraints').hidden = !b.anchors.length;
  const raised = b.anchors.filter((a) => (a.height ?? 0) > 0.005).length;
  element('showPins').dataset.raised = String(!!raised);
  element('pinCount').textContent =
    b.anchors.length +
    (b.anchors.length === 1 ? ' pin' : ' pins') +
    (raised ? `\n${raised} raised` : '');
  element('clearRaised').hidden = !raised || !!b.held;
  element<HTMLButtonElement>('clearPins').disabled = !!b.held;
  element('support').textContent = b.held
    ? 'Let go before changing pins.'
    : raised
      ? 'Raised pins can hold the paper up. Release one above or all raised pins below.'
      : 'Hollow pins are behind the paper. Click a row to release.';
  const list = element('anchors');
  list.replaceChildren();
  for (const [i, a] of b.anchors.entries()) {
    const button = document.createElement('button');
    const high = (a.height ?? 0) > 0.005;
    button.dataset.raised = String(high);
    button.textContent =
      (a.panel ? 'Clamp' : 'Pin') +
      ' ' +
      (i + 1) +
      '  ·  ' +
      a.at.map((v) => Math.round(1000 * v)).join(', ') +
      ' mm' +
      (high ? ` · ↑ ${Math.round(1000 * (a.height ?? 0))} mm` : '');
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
