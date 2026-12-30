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
  angle: 'Click a crease · Scroll to turn · Shift for finer steps',
  pick: 'Click the stack to choose a layer',
  align: 'Select two edges on one panel',
  through: 'Click two points or drag a line',
};

/** Keep the primary tool active until explicitly changed. */
export function describeTool(
  tool: Tool,
  b: Bench,
  { selection, pairing, pair }: Pick<LayerEditor, 'selection' | 'pairing' | 'pair'>,
) {
  const pinning = tool === 'pin' || tool === 'clamp';
  const guiding = tool === 'through' || tool === 'align';
  const held = !!b.held;
  const turning = tool === 'angle';
  const contextual = turning || pinning || guiding || !!selection.count;
  element('hint').textContent = pairing
    ? pair
      ? 'Check both faces, then merge · Esc cancels'
      : 'Choose a second face or use Next to pick underneath'
    : selection.count && tool === 'grab'
      ? b.spread
        ? 'Drag the selected layer to lift it'
        : 'Drag to lift · Press down toward the table'
      : tool === 'grab' && !b.spread
        ? 'Pull a layer or unfold to make a new fold'
        : tool === 'brush' && held
          ? b.ridge?.length
            ? b.ridge.some((s) => !s.pressed)
              ? 'Brush near the dashed line · Lift and continue anywhere'
              : 'Crease complete · Let go to release'
            : 'Brush near the bend · Lift and continue anywhere'
          : tool === 'brush' && b.spread
            ? 'Bend the sheet before pressing a crease'
            : hints[tool];
  element('lock').hidden = turning || !selection.count || held;
  const actions = !turning && !!selection.count && !held && !pinning && !guiding;
  const merge = element<HTMLButtonElement>('merge');
  merge.hidden = !actions || b.spread;
  merge.textContent = pairing ? 'Merge pair' : 'Merge';
  merge.title = pairing
    ? 'Join the two chosen faces until split'
    : 'Choose a second face to join to this one';
  merge.dataset.pairing = String(pairing);
  merge.disabled = pairing && !pair;
  const unlock = element('unlock');
  unlock.title = pairing ? 'Cancel merge' : 'Release selection';
  unlock.setAttribute('aria-label', pairing ? 'Cancel merge' : 'Unlock');
  element('lower').hidden = !actions || b.spread || pairing;
  element('press').hidden = turning || held || pinning || guiding || b.spread || pairing;
  const press = element('press').querySelector('span');
  if (press) press.textContent = selection.count ? 'Flatten all' : 'Flatten';
  element('layer').textContent =
    `${pairing ? (pair ? 'B' : 'A') : 'Layer'} ${selection.index + 1} / ${selection.count}`;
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
    btn.disabled = held && btn.dataset.tool !== 'brush';
  }
  const clamp = element<HTMLButtonElement>('clamp');
  element<HTMLButtonElement>('angle').disabled = held || !b.creases?.length;
  clamp.disabled = held || b.panels.length < 2;
  clamp.title =
    b.panels.length < 2
      ? 'Complete a crease across the sheet before clamping a panel'
      : 'Hold the whole panel';
}
/** Keep Split available with no layer selected, including after reopening a file. */
export function bonds(b: Bench, highlight: (i?: number) => void, split: (i: number) => void) {
  const pairs = b.bonds ?? [];
  element('bonds').hidden = !pairs.length;
  const single = element<HTMLButtonElement>('split');
  const menu = element<HTMLButtonElement>('showBonds');
  single.hidden = pairs.length !== 1;
  menu.hidden = pairs.length < 2;
  menu.textContent = `Split · ${pairs.length}`;
  menu.disabled = !!b.held;
  const list = element('bondList');
  list.replaceChildren();
  for (const [i, pair] of pairs.entries()) {
    const btn = pairs.length === 1 ? single : document.createElement('button');
    btn.type = 'button';
    btn.disabled = !!b.held;
    btn.title = b.held ? 'Let go before splitting faces' : `Split pair ${i + 1}`;
    btn.onmouseenter = btn.onfocus = () => highlight(i);
    btn.onmouseleave = btn.onblur = () => highlight();
    btn.onclick = () => split(i);
    if (btn === single) continue;
    const mm = (uv: UV) => uv.map((x) => Math.round(x * 1000)).join(', ');
    btn.textContent = `Pair ${i + 1} · ${mm(pair.a)} ↔ ${mm(pair.b)} mm`;
    btn.setAttribute('aria-label', `Split ${btn.textContent}`);
    list.append(btn);
  }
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
