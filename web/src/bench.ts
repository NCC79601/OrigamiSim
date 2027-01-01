import { clearance, MAX_FINGERS, type PinchPlan, touchSetting } from './hand-plan';
import { stepName } from './history';
import { type HeldPress, pressMode } from './pressure';
import type { Bench, FoldDocument, UV } from './protocol';
import type { Tool } from './scene';
import { type ToolSelection, toolAllowed, toolState } from './tool-state';

/** Resolve a required studio control at startup. */
export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing studio element ${id}`);
  return item as T;
}
/** Read the mutually exclusive pressure tools for an active hand. */
export function pressureChoice(): HeldPress {
  if (element<HTMLInputElement>('squeeze').checked) return 'squeeze';
  return element<HTMLInputElement>('pressStack').checked ? 'stack' : 'held';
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

/** Show measured clearance separately from the next target height. */
export function showClearance(positions: Float32Array, b: Bench) {
  const mm = clearance(positions);
  const free = !b.grips?.length && !b.anchors.length && !b.held && !b.hand;
  element('heightMenuButton').textContent = mm > 0 ? `Height · ${mm} mm` : 'Height · Table';
  element('currentHeight').textContent = `Now ${mm} mm`;
  element('heightHint').textContent = free
    ? 'Set the distance from the lowest point to the table.'
    : 'Release pins and grips before moving the sheet.';
  const input = element<HTMLInputElement>('carryHeight');
  input.disabled = !free;
  if (mm > 0 && mm <= 200) input.value = String(mm);
  element<HTMLButtonElement>('carryTable').disabled = !free || mm === 0;
  element<HTMLButtonElement>('carryApply').disabled = !free;
}

/** Use the visible grip numbers to make click order and completion explicit. */
export function showPairs(plan: PinchPlan) {
  const action = element<HTMLButtonElement>('pinch');
  action.disabled = !plan.ready;
  if (action.hidden) return;
  const labels = plan.pairs.map(([a, b]) => `${a + 1} ↔ ${b + 1}`);
  if (plan.pending !== undefined) labels.push(`${plan.pending + 1} ↔ ?`);
  element('hint').textContent = labels.length
    ? `${labels.join(' · ')} · ${plan.ready ? 'Pinch releases all fingers' : 'Choose a partner'}`
    : 'Click two fingers per pair · Pinch releases all fingers';
}

// Keep the same keyboard and pointer controls for one or many fingers.
// Remove Pinch from the native menu until there is an actual pair.
function describePlan(tool: Tool, grips: number) {
  const available = tool === 'hold' && grips > 0;
  const single = grips === 1;
  const action = element<HTMLSelectElement>('handAction');
  const pinch = action.querySelector('option[value="pinch"]');
  if (grips < 2) pinch?.remove();
  else if (!pinch) action.add(new Option('Pinch', 'pinch'));
  element('planLabel').textContent = single ? 'Path' : 'Together';
  element('planSteps').textContent = single ? 'Steps' : 'Targets';
  action.setAttribute('aria-label', single ? 'Path type' : 'Together action');
  const staging = available && element<HTMLInputElement>('together').checked;
  const pinching = staging && action.value === 'pinch';
  element('togetherRow').hidden = !available;
  action.hidden = !staging;
  element('pinchOptions').hidden = !pinching;
  element('pinch').hidden = !pinching;
  element('addStep').hidden = !staging || pinching;
  element('moveTogether').hidden = !staging || pinching;
  if (staging) {
    const hint = element('hint');
    if (pinching) hint.textContent = 'Click two fingers per pair · Pinch releases all fingers';
    else if (action.value === 'arc')
      hint.textContent = 'Drag to a waypoint · Scroll for depth · Set waypoint · Drag to finish';
    else
      hint.textContent = single
        ? 'Drag the finger · Scroll for depth · Enter to move'
        : 'Drag each target · Scroll for depth · Enter to move';
  }
  return { staging, pinching };
}

/** Render only actions that apply to the current material focus or selection. */
export function describeTool(tool: Tool, b: Bench, layers: ToolSelection, canLift = false) {
  const state = toolState(tool, b, layers, canLift);
  const { held, pinning, guiding, context: contextual } = state;
  element('hint').textContent = state.hint;
  element('lock').hidden = !state.locked;
  element('unlock').hidden = !state.locked;
  if (state.locked) describeSelection(layers);
  const release = state.spot?.op === 'split' ? layers.release : undefined;
  const label = element('layer');
  label.hidden = state.spot?.op === 'split' && !(release && release.total > 1);
  if (release && release.total > 1)
    label.textContent = `Join ${release.index + 1} / ${release.total}`;
  const gap = element<HTMLSelectElement>('joinGap');
  gap.hidden = !release || release.count <= 2;
  if (release && !gap.hidden) {
    if (gap.options.length !== release.count)
      gap.replaceChildren(
        ...Array.from(
          { length: release.count },
          (_, i) =>
            new Option(i ? `Between ${i} and ${i + 1}` : `All ${release.count} layers`, String(i)),
        ),
      );
    gap.value = String(release.gap);
  }
  const toggle = element<HTMLButtonElement>('toggleFace');
  toggle.hidden = !state.toggle;
  toggle.disabled = !state.canToggle;
  element('foldOnly').hidden =
    tool !== 'fold' || !layers.active || (layers.isSelected && layers.selected.length === 1);
  element('foldOptions').hidden = tool !== 'fold';
  element('foldApply').hidden = tool !== 'fold';
  const spot = element<HTMLButtonElement>('spot');
  spot.hidden = !state.spot;
  if (state.spot) {
    const join = state.spot.op === 'merge';
    spot.textContent = join ? `Merge here · ${state.spot.points.length}` : 'Split here';
    spot.title = join
      ? 'Join touching layers at the picked point only'
      : 'Release just this connection, keeping all other joins';
    spot.classList.toggle('btn-primary', !state.merge);
    spot.classList.toggle('btn-light', state.merge);
  }
  const merge = element<HTMLButtonElement>('merge');
  merge.hidden = !state.merge;
  merge.disabled = !state.canMerge;
  merge.classList.toggle('btn-light', !state.canMerge);
  merge.classList.toggle('btn-primary', state.canMerge);
  element('split').hidden = !state.split;
  element('splitStack').hidden = !state.split || state.split.count < 3;
  element('splitStack').title = `Split all ${state.split?.count ?? 0} faces in the stack`;
  const mode =
    tool === 'brush'
      ? pressMode(
          b,
          !!layers.active,
          element('localPress').getAttribute('aria-pressed') === 'true',
          pressureChoice(),
        )
      : null;
  const stack = mode === 'stack';
  const squeeze = mode === 'squeeze';
  const contact = stack || squeeze;
  element('stackRow').hidden = !contact && (mode !== 'held' || !!b.guided);
  const local = mode === 'held' || mode === 'point' || contact;
  element('localRow').hidden = mode !== 'point' && mode !== 'flap';
  const line = state.painting && element('refineLine').getAttribute('aria-pressed') === 'true';
  element('refineMode').hidden = !state.painting;
  element('radiusRow').hidden = (!state.painting || line) && !local;
  if (line) element('hint').textContent = 'Drag or pick two endpoints to refine without a crease';
  if (mode === 'point')
    element('hint').textContent = 'Tap or brush to push down · Flatten to finish';
  if (mode === 'flap' || mode === 'layer')
    element('hint').textContent = 'Click to lower the flap · Drag along a ridge to crease';
  if (mode === 'held')
    element('hint').textContent = 'Tap or brush a flap down · Other holds stay in place';
  if (squeeze) element('hint').textContent = 'Trace a bend · Alt + scroll to pick a layer';
  if (stack)
    element('hint').textContent = element<HTMLInputElement>('keep').checked
      ? 'Lower in passes · Only seated bends take a crease'
      : 'Press through layers · Releases fingers and keeps pins';
  const { staging, pinching } = describePlan(tool, state.grips);
  if (
    staging &&
    element<HTMLSelectElement>('handAction').value === 'arc' &&
    b.anchors.some((a) => !a.panel)
  )
    element('hint').textContent =
      'Drag to a pin to arc over · Shift to pass under · Alt to skip snapping';
  if (
    tool === 'hold' &&
    state.grips === 1 &&
    !staging &&
    !state.locked &&
    b.anchors.some((pin) => !pin.panel)
  )
    element('hint').textContent = 'Click a pin to aim · Drag or pick up another point';
  const touch = element<HTMLSelectElement>('touch');
  const soft = !!touchSetting(touch.value);
  touch.hidden =
    contact || !state.grips || pinching || (tool !== 'hold' && !(soft && tool === 'brush'));
  element('heightMenuButton').hidden = tool !== 'hold' || held;
  element('letGo').hidden = !state.grips || staging || stack || state.spot?.op === 'split';
  element('liftFlap').hidden = !state.lift;
  const spread = element<HTMLButtonElement>('spread');
  spread.hidden = !state.spread;
  spread.disabled = !state.canSpread;
  spread.classList.toggle('btn-primary', state.canSpread);
  spread.classList.toggle('btn-light', !state.canSpread);
  const refine = element<HTMLButtonElement>('refine');
  refine.disabled = held && !state.grips;
  refine.title =
    layers.active || layers.selected.length ? 'Refine selected faces' : 'Refine the whole sheet';
  const lower = element<HTMLButtonElement>('lower');
  lower.title = state.grips
    ? 'Press to the table and release the fingers'
    : 'Press the selection toward the table';
  lower.hidden = !state.lower || staging || contact;
  const pressOpen = state.grips >= 1 || (!!b.hand && !state.spread);
  lower.classList.toggle('btn-primary', pressOpen);
  lower.classList.toggle('btn-light', !pressOpen);
  element('press').hidden = !state.flatten;
  const press = element('press').querySelector('span');
  if (press) press.textContent = state.locked ? 'Flatten all' : 'Flatten';
  element('pins').hidden = !pinning;
  element('span').hidden =
    tool !== 'pin' || !!state.grips || b.anchors.filter((a) => !a.panel).length < 2;
  element('divide').hidden = element('span').hidden;
  element('fan').hidden =
    element('span').hidden ||
    b.anchors.length !== 3 ||
    b.anchors.some((a) => a.panel) ||
    !!b.bonds?.some((bond) => !bond.spot);
  if (element('divide').hidden) {
    element('fraction').hidden = true;
    element('divide').setAttribute('aria-expanded', 'false');
  }
  element('guides').hidden = !guiding;
  element('keepRow').hidden = tool !== 'brush' || (!b.held && !stack);
  element('liftRow').hidden =
    tool !== 'pull' && (tool !== 'hold' || staging || state.grips >= MAX_FINGERS);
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
  const fold = element<HTMLButtonElement>('fold');
  fold.disabled ||= !b.guided;
  fold.title = fold.disabled
    ? 'Start on a blank sheet or undo free edits to continue guided folds'
    : 'Guided fold · T';
  const clamp = element<HTMLButtonElement>('clamp');
  element<HTMLButtonElement>('angle').disabled = held || !b.creases?.length;
  clamp.disabled = (held && !state.grips) || b.panels.length < 2;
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
  const busy = !!b.held || !!b.hand;
  element('clearRaised').hidden = !raised || busy;
  element<HTMLButtonElement>('clearPins').disabled = busy;
  element('support').textContent = busy
    ? 'Let go before changing pins.'
    : b.grips?.length
      ? 'Release pins while keeping your grips.'
      : raised
        ? 'Raised pins can hold the paper up. Release one above or all raised pins below.'
        : 'Click a lock on the paper or a row here to release it.';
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
export function timeline(doc: FoldDocument, jump: (cursor: number | 'undo' | 'redo') => void) {
  const { ops, cursor } = doc;
  const range = element<HTMLInputElement>('historyPosition');
  const show = (i: number) => {
    element('count').textContent = `${i} / ${ops.length}`;
    range.setAttribute('aria-valuetext', `Step ${i} of ${ops.length}`);
  };
  range.hidden = ops.length <= 30;
  range.max = String(ops.length);
  range.valueAsNumber = cursor;
  show(cursor);
  range.oninput = () => show(range.valueAsNumber);
  range.onchange = () => jump(range.valueAsNumber);
  element<HTMLButtonElement>('undo').disabled = cursor === 0;
  element<HTMLButtonElement>('redo').disabled = cursor === ops.length;
  const previous = element<HTMLButtonElement>('previousStep');
  const next = element<HTMLButtonElement>('nextStep');
  const preview = element('previewFold');
  const op = ops[cursor];
  const move = op?.op === 'move' && !!op.path[0]?.length;
  preview.hidden = op?.op !== 'turn' && op?.op !== 'pinch' && !move;
  preview.textContent = move
    ? 'Adjust next move'
    : op?.op === 'pinch'
      ? 'Adjust next pinch'
      : 'Preview next fold';
  previous.disabled = cursor === 0;
  previous.onclick = () => jump('undo');
  next.disabled = cursor === ops.length;
  next.onclick = () => jump('redo');

  // Keep the current step and a few upcoming actions in view. Long histories
  // are paged locally without seeking or assembling thousands of DOM nodes.
  const list = element('history');
  function page(last: number) {
    const first = Math.max(0, last - 30);
    list.replaceChildren();
    const item = (label: string, click: () => void) => {
      const entry = document.createElement('li'),
        button = row(label);
      button.onclick = click;
      entry.append(button);
      list.append(entry);
      return button;
    };
    if (last < ops.length) item('Later steps ↑', () => page(Math.min(ops.length, last + 30)));
    for (let i = last; i >= first; i--) {
      const number = document.createElement('span');
      number.textContent = String(i).padStart(2, '0');
      const op = ops[i - 1];
      const button = item(op ? stepName(op) : 'Blank paper', () => jump(i));
      button.prepend(number);
      button.dataset.step = String(i);
      if (cursor === i) button.setAttribute('aria-current', 'step');
      if (i > cursor) button.classList.add('text-body-secondary');
    }
    if (first > 0) item('Earlier steps ↓', () => page(first));
    element('timeline').scrollTop = 0;
  }
  page(Math.min(ops.length, cursor + 4));
}
