import { stepName } from './history';
import type { Bench, FoldDocument, UV } from './protocol';
import type { Tool } from './scene';
import { type ToolSelection, toolAllowed, toolState } from './tool-state';

/** Resolve a required studio control at startup. */
export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing studio element ${id}`);
  return item as T;
}
const millimetres = (uv: UV) => uv.map((x) => Math.round(x * 1000)).join(', ');

function row(label: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'list-group-item list-group-item-action';
  button.textContent = label;
  return button;
}

function describeSelection(layers: ToolSelection) {
  const { selection, selected } = layers;
  element('layer').textContent = selection.count
    ? `Layer ${selection.index + 1} / ${selection.count}`
    : 'Faces';
  element('layer').classList.toggle('single', selection.count === 1);
  element<HTMLButtonElement>('next').hidden = selection.count <= 1;
  const count = element('selectionCount');
  element('selectedNumber').textContent = String(selected.length);
  count.setAttribute('aria-label', `${selected.length} selected. Review faces`);
  count.hidden = !selected.length;
  const buttons = selected.map((at, index) => {
    const item = row(`Face ${index + 1} · ${millimetres(at)} mm`);
    item.dataset.index = String(index);
    item.setAttribute('aria-label', `Remove ${item.textContent}`);
    const x = document.createElement('span');
    x.textContent = '×';
    item.append(x);
    return item;
  });
  element('selectionList').replaceChildren(...buttons);
}

/** Render only actions that apply to the current material focus or selection. */
export function describeTool(tool: Tool, b: Bench, layers: ToolSelection, canLift = false) {
  const state = toolState(tool, b, layers, canLift);
  const { held, pinning, guiding, context: contextual } = state;
  element('hint').textContent = state.hint;
  element('lock').hidden = !state.locked;
  element('unlock').hidden = !state.locked;
  if (state.locked) describeSelection(layers);
  const toggle = element<HTMLButtonElement>('toggleFace');
  toggle.hidden = !state.toggle;
  toggle.disabled = !state.canToggle;
  const merge = element<HTMLButtonElement>('merge');
  merge.hidden = !state.merge;
  merge.disabled = !state.canMerge;
  merge.classList.toggle('btn-light', !state.canMerge);
  merge.classList.toggle('btn-primary', state.canMerge);
  element('split').hidden = !state.split;
  element('splitStack').hidden = !state.split || state.split.count < 3;
  element('splitStack').title = `Split all ${state.split?.count ?? 0} faces in the stack`;
  element('radiusRow').hidden = !state.painting;
  element('letGo').hidden = !state.grips;
  element('liftFlap').hidden = !state.lift;
  const spread = element<HTMLButtonElement>('spread');
  spread.hidden = !state.spread;
  spread.disabled = !state.canSpread;
  spread.classList.toggle('btn-primary', state.canSpread);
  spread.classList.toggle('btn-light', !state.canSpread);
  const refine = element<HTMLButtonElement>('refine');
  refine.disabled = held;
  refine.title =
    layers.active || layers.selected.length ? 'Refine selected faces' : 'Refine the whole sheet';
  const lower = element('lower');
  lower.hidden = !state.lower;
  const pressOpen = state.grips === 2 || (!!b.hand && !state.spread);
  lower.classList.toggle('btn-primary', pressOpen);
  lower.classList.toggle('btn-light', !pressOpen);
  element('press').hidden = !state.flatten;
  const press = element('press').querySelector('span');
  if (press) press.textContent = state.locked ? 'Flatten all' : 'Flatten';
  element('pins').hidden = !pinning;
  element('guides').hidden = !guiding;
  element('keepRow').hidden = tool !== 'brush' || !b.held;
  element('liftRow').hidden = tool !== 'pull';
  element('handling').hidden = held || contextual;
  element('release').hidden =
    !!state.grips ||
    (!held && (b.spread || contextual || element('release').dataset.relaxed === 'true'));
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    const active =
      btn.id === 'pin' ? pinning : btn.id === 'guide' ? guiding : btn.dataset.tool === tool;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('active', active);
    btn.disabled = !toolAllowed(btn.dataset.tool as Tool, b);
  }
  const clamp = element<HTMLButtonElement>('clamp');
  element<HTMLButtonElement>('angle').disabled = held || !b.creases?.length;
  clamp.disabled = held || b.panels.length < 2;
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
  const busy = !!b.held || !!b.hand || !!b.grips?.length;
  element('clearRaised').hidden = !raised || busy;
  element<HTMLButtonElement>('clearPins').disabled = busy;
  element('support').textContent = busy
    ? 'Let go before changing pins.'
    : raised
      ? 'Raised pins can hold the paper up. Release one above or all raised pins below.'
      : 'Hollow pins are behind the paper. Click a row to release.';
  const list = element('anchors');
  list.replaceChildren();
  for (const [i, a] of b.anchors.entries()) {
    const button = row('');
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
    button.disabled = busy;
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
      button = row(''),
      number = document.createElement('span');
    number.textContent = String(i).padStart(2, '0');
    const op = ops[i - 1];
    button.append(number, op ? stepName(op) : 'Blank paper');
    if (cursor === i) button.setAttribute('aria-current', 'step');
    if (i > cursor) button.classList.add('text-body-secondary');
    button.onclick = () => jump(i);
    entry.append(button);
    list.append(entry);
  }
}
