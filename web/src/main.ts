import 'bootstrap/dist/css/bootstrap.min.css';
import './style.css';
import {
  Activity,
  ArrowUpDown,
  Brush,
  CircleHelp,
  createIcons,
  Download,
  DraftingCompass,
  File,
  FilePlus,
  Fingerprint,
  FlipHorizontal2,
  FolderOpen,
  FoldHorizontal,
  FoldVertical,
  Grab,
  Grid2x2,
  Hand,
  History,
  Layers,
  Lock,
  Move,
  PencilLine,
  Pin,
  PinOff,
  Redo2,
  Scan,
  Square,
  Undo2,
  UnfoldHorizontal,
} from 'lucide';
import {
  describeTool,
  element,
  pressureChoice,
  showClearance,
  showPairs,
  supports,
  timeline,
} from './bench';
import { Bending } from './bending';
import { type ReplayStatus, StudioClient } from './client';
import { Diagnostics } from './diagnostics';
import { stillRaised } from './geometry';
import { carry, heldPress, MAX_FINGERS, touchSetting } from './hand-plan';
import { standingSheet, supportedPickup, supportedPress } from './history';
import { inspectors } from './inspectors';
import type { Command, FoldDocument, FrameState, Mesh, Stock } from './protocol';
import { PaperScene, type Tool } from './scene';
import { toolAllowed } from './tool-state';

createIcons({
  icons: {
    History,
    PencilLine,
    PinOff,
    Activity,
    Grab,
    Brush,
    DraftingCompass,
    CircleHelp,
    Download,
    File,
    FilePlus,
    Fingerprint,
    FlipHorizontal2,
    ArrowUpDown,
    FoldHorizontal,
    FoldVertical,
    Move,
    UnfoldHorizontal,
    FolderOpen,
    Grid2x2,
    Hand,
    Layers,
    Lock,
    Pin,
    Redo2,
    Scan,
    Square,
    Undo2,
  },
});
const button = (id: string) => element<HTMLButtonElement>(id);
const input = (id: string) => element<HTMLInputElement>(id);
const action = element<HTMLSelectElement>('handAction');
const strength = element<HTMLSelectElement>('touch');
const stackGrip = input('stackGrip');
const diagnostics = new Diagnostics(element('readout'));
const closeInspector = inspectors();
let tool: Tool = 'grab',
  doc: FoldDocument | undefined,
  current: FrameState | undefined,
  geometry: Mesh | undefined;
let delay = 0;
function hint(message: string) {
  const el = element('toast');
  el.hidden = !message;
  el.textContent = message;
  clearTimeout(delay);
  delay = window.setTimeout(() => {
    el.hidden = true;
  }, 4200);
}
function showStackGrip() {
  const available =
    tool === 'hold' &&
    scene.together &&
    !scene.pinching &&
    (current?.bench.grips?.length ?? 0) >= 2;
  element('stackGripRow').hidden = !available;
  if (!available) stackGrip.checked = false;
}
function directHold() {
  input('together').checked = false;
  action.value = 'targets';
  scene.coordinate(false);
}
function choose(next: Tool) {
  if (current && !toolAllowed(next, current.bench)) return;
  if (next === 'fold' && !current?.bench.guided) return;
  if (next !== 'hold' || !current?.bench.grips?.length) directHold();
  if (next !== 'hold' && !element('heightMenu').hidden) closeInspector();
  if (tool !== 'brush' && next === 'brush') setPointPress(true);
  if (next !== 'brush' || !current?.bench.grips?.length) input('pressPoint').checked = true;
  scene.heldPress = pressureChoice();
  tool = next;
  scene.configure(tool, input('mountain').checked);
  if (current) describeTool(tool, current.bench, scene.layers, !!scene.flapTip);
  showStackGrip();
  scene.fold.refresh();
}
function show(state: FrameState, mesh: Mesh, start: number) {
  diagnostics.accept(state, start);
  if (state.document && tool === 'fold') scene.fold.reset();
  const lastEdit = state.document?.ops[state.document.cursor - 1];
  const lastAction = lastEdit?.op;
  scene.show(
    mesh,
    state.bench,
    state.motion,
    state.preview,
    lastAction === 'palm' ||
      lastAction === 'reopen' ||
      lastAction === 'carry' ||
      lastAction === 'seat' ||
      lastAction === 'pinch' ||
      lastAction === 'lower' ||
      lastAction === 'dab' ||
      lastAction === 'iron' ||
      lastAction === 'squeeze' ||
      lastAction === 'press' ||
      lastAction === 'turn',
    state.document ? standingSheet(state.document) : undefined,
  );
  const b = state.bench;
  element('mesh').textContent =
    `${mesh.positions.length / 3} vertices · ${mesh.indices.length / 3} triangles`;
  element('memory').textContent = b.imprints.length ? `${b.imprints.length} pressed segments` : '';
  if (!state.document) return;
  // Temporary support belongs to one move. A rejection keeps its editable draft.
  stackGrip.checked = false;
  showClearance(mesh.positions, b);
  if (!element('heightMenu').hidden) closeInspector();
  const wasHeld = current?.bench.held || current?.bench.hand;
  const previous = geometry;
  const before = doc?.cursor;
  if (!element('fraction').hidden) showFraction(false);
  current = state;
  geometry = mesh;
  doc = state.document;
  const operation = doc.ops[doc.cursor - 1];
  if (
    operation?.op === 'lower' &&
    state.motion?.length &&
    previous &&
    stillRaised(previous, mesh, operation.points)
  ) {
    hint('The flap is still raised. Pull it farther over the base and press again.');
  }
  if (
    operation?.op === 'seat' &&
    !state.canReopen &&
    operation.verified &&
    state.motion?.length &&
    mesh.positions.some((value, i) => i % 3 === 2 && value > 0.012)
  ) {
    hint('The paper sprang back after release. Hold the bend and use Squeeze to sharpen it.');
  }
  if (operation?.op === 'angle' && state.document.cursor !== before) {
    const { a, b: target, angle } = operation;
    const run = b.creases?.find((c) =>
      [a, target].every((p) => [c.a, c.b].some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 5e-8)),
    );
    if (run && Math.abs(run.angle - angle) > Math.PI / 9) {
      hint('The sheet stopped short of the target. Check the table, pins and nearby layers.');
    }
  }
  const relaxing =
    operation?.op === 'settle' ||
    (operation?.op === 'sweep' && (operation.release || (operation.autoRelease && !b.held)));
  button('release').dataset.relaxed = String(!!relaxing);
  if (!b.anchors.length && !element('fixedMenu').hidden) closeInspector();
  const last = operation?.op;
  const clearSelection =
    !!b.hand ||
    last === 'bench' ||
    last === 'palm' ||
    last === 'reopen' ||
    last === 'flip' ||
    last === 'unfold' ||
    last === 'merge' ||
    last === 'split' ||
    last === 'carry' ||
    last === 'pinch' ||
    last === 'seat' ||
    last === 'hold' ||
    last === 'move' ||
    last === 'letgo' ||
    last === 'lower' ||
    last === 'press' ||
    last === 'iron' ||
    !doc.cursor;
  if (clearSelection) {
    scene.layers.clear();
    if (!element('selectionMenu').hidden) closeInspector();
  }
  // Keep the paper available for the next local join or release, even
  // while fingers hold it. A full-face merge still returns to Grab.
  if (tool === 'pick' && operation && 'spot' in operation && operation.spot) choose('pick');
  else if (tool === 'fold' && b.guided) choose('fold');
  else if (
    (last === 'dab' || last === 'squeeze' || (last === 'iron' && b.grips?.length)) &&
    tool === 'brush'
  )
    choose('brush');
  else if ((last === 'refine' || last === 'subdivide') && tool === 'refine') choose('refine');
  else if ((last === 'anchor' || last === 'unpin') && (tool === 'pin' || tool === 'clamp'))
    choose(tool === 'clamp' && b.panels.length === 1 ? 'pin' : tool);
  else if (b.grips?.length) {
    // A single path is a one-off gesture. On acceptance, undo or file load,
    // resume direct dragging and make Press down available on the held point.
    if (b.grips.length === 1) {
      directHold();
      if (operation?.op === 'move') strength.value = operation.touch ?? 'firm';
    }
    choose('hold');
  } else if (last === 'carry' && tool === 'hold') choose('hold');
  else if (b.hand) choose('grab');
  else if (b.held) choose('brush');
  else if (
    tool === 'fold' ||
    wasHeld ||
    clearSelection ||
    last === 'sweep' ||
    last === 'settle' ||
    last === 'anchor' ||
    last === 'unpin' ||
    last === 'mark'
  )
    choose('grab');
  else describeTool(tool, b, scene.layers, !!scene.flapTip);
  button('resume').hidden = !state.canResume;
  button('reopen').hidden = !state.canReopen;
  button('palm').hidden = b.spread || b.anchors.length > 0 || last === 'palm';
  if (last === 'palm') hint('Stack supported. Pin the target, then use Hold to lift a point.');
  const whole = button('fullBend');
  whole.hidden = !b.held || !scene.fullBend || !b.ridge?.some((s) => !s.pressed);
  element('fullBendLabel').textContent = b.ridge?.some((s) => s.pressed)
    ? 'Finish crease'
    : 'Press full bend';
  element('stockName').textContent = b.paper === 'square' ? 'Square' : 'A4';
  if (!b.held && b.anchors.length && b.fixed.length === mesh.positions.length / 3) {
    element('hint').textContent = 'The entire sheet is fixed. Release all pins to continue.';
  }
  button('unfold').hidden = b.spread;
  button('flip').hidden = false;
  for (const action of ['unfold', 'flip']) {
    button(action).disabled = !!b.anchors.length || !!b.bonds?.length;
    button(action).title = b.bonds?.length
      ? 'Split merged faces first'
      : b.anchors.length
        ? 'Release your pins first'
        : action === 'flip'
          ? 'Turn the sheet over · F'
          : 'Spread the sheet and keep its creases · U';
  }
  const label = button('release').querySelector('span');
  if (label) label.textContent = b.held || b.hand ? 'Let go' : 'Relax paper';
  element('size').textContent = b.paper === 'square' ? '200 × 200 mm' : '210 × 297 mm';
  for (const p of ['square', 'a4']) button(p).setAttribute('aria-pressed', String(b.paper === p));
  supports(
    b,
    (at) => scene.highlight(at),
    (i) => {
      const item = b.anchors[i];
      if (item)
        client.send({ type: 'commit', op: { at: item.at, panel: item.panel, op: 'anchor' } });
    },
  );
  timeline(doc, seek);
  button('save').disabled = false;
}
function seek(cursor: number | 'undo' | 'redo') {
  if (!doc) return;
  scene.angles.reset();
  scene.cancelGesture();
  scene.layers.clear();
  hint('');
  client.send(typeof cursor === 'number' ? { type: 'seek', cursor } : { type: cursor });
}
let replayClock = 0;
function replay(status: ReplayStatus | null, steps = 0) {
  const blocked = status !== null;
  const running = status === 'opening' || status === 'restoring';
  const box = element('replayStatus');
  box.hidden = !blocked;
  for (const item of document.querySelectorAll<HTMLElement>(
    '#stage,.toolbar,.navbar fieldset,#stock,#new',
  ))
    item.inert = blocked;
  // A failed restore leaves the last acknowledged file available for export.
  button('open').inert = blocked && status !== 'failed';
  button('save').inert = running;
  clearInterval(replayClock);
  if (!status) return;
  closeInspector();
  hint('');
  const messages = {
    opening: 'Opening',
    restoring: 'Restoring',
    failed: 'Could not restore the sheet. Save a copy or retry.',
    incompatible: 'The studio was updated. Save a copy and reload this page.',
    offline: 'Reconnecting to Julia…',
  };
  element('replayLabel').textContent = running
    ? `${messages[status]} ${steps} ${steps === 1 ? 'step' : 'steps'}…`
    : messages[status];
  button('retryReplay').hidden = status !== 'failed';
  element('replaySpinner').hidden = !running && status !== 'offline';
  const clock = element('replayTime');
  clock.textContent = '';
  if (running) {
    const start = performance.now();
    replayClock = window.setInterval(() => {
      clock.textContent = `${Math.floor((performance.now() - start) / 1000)} s`;
    }, 1000);
  }
}
const client = new StudioClient({
  replay,
  pressure(pending) {
    button('press').disabled = pending;
    element('hint').hidden = pending;
    element('pressStatus').hidden = !pending;
    element('stage').setAttribute('aria-busy', String(pending));
  },
  ready(on) {
    const el = element('connection');
    el.textContent = on ? 'Julia connected' : 'Reconnecting…';
    button('metrics').classList.toggle('online', on);
    if (!on) {
      scene.cancelGesture();
      scene.fold.rejected();
    }
  },
  frame: show,
  error(message, rejected) {
    if (rejected === 'move') {
      // Staged paths have no server preview to roll back.
      scene.rejectMove();
      hint(message);
      return;
    }
    scene.cancelGesture();
    scene.fold.rejected();
    if (current && geometry) scene.show(geometry, current.bench);
    if (message.includes('conflicting anchors') && element('showPins').dataset.raised === 'true') {
      if (element('fixedMenu').hidden) button('showPins').click();
      hint('Raised pins are holding the paper up. Release them and try again.');
    } else hint(message);
  },
});
button('retryReplay').onclick = () => client.retryRestore();
const pull = new Bending(client, () => {
  pull.end();
  hint('Pull saved. Grab again to continue.');
});
function send(command: Command) {
  return client.send(command);
}
const scene = new PaperScene(document.querySelector('canvas') as HTMLCanvasElement, {
  send,
  pull,
  hint,
  selected: () => choose(tool === 'fold' ? 'fold' : 'pick'),
  paired: showPairs,
  pinTarget: () => {
    input('together').checked = true;
    action.value = 'arc';
    refreshHand();
  },
  staged: (count) => {
    const step = button('addStep');
    if (action.value === 'arc') {
      step.textContent = count ? 'Waypoint set' : 'Set waypoint';
      step.disabled = count > 0;
      step.title = 'Keep this point on the arc';
      return;
    }
    step.title = 'Keep this step and continue dragging';
    step.textContent = count ? `Add step · ${count}` : 'Add step';
    step.disabled = count >= 23;
  },
  rendered: (id) => diagnostics.rendered(id),
});
for (const item of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
  item.onclick = () => {
    scene.angles.flush();
    scene.cancelGesture();
    hint('');
    const next = item.dataset.tool as Tool;
    if (next === 'refine' && item.hidden) button('wire').click();
    choose(
      next === 'refine' && tool === next ? (current?.bench.grips?.length ? 'hold' : 'grab') : next,
    );
  };
}
button('previewFold').onclick = () => {
  // Capture the acknowledged prefix. A seek may still have several replies queued.
  scene.angles.reset();
  scene.cancelGesture();
  client.afterEdits(() => {
    const base = doc;
    const next = base?.ops[base.cursor];
    if (next?.op === 'move' || next?.op === 'pinch') {
      const grips = current?.bench.grips;
      if (!grips?.length || (next.op === 'pinch' && grips.length < 2)) return;
      closeInspector();
      choose('hold');
      scene.coordinate(false);
      input('together').checked = true;
      action.value = next.op === 'move' ? 'targets' : 'pinch';
      if (next.op === 'move') strength.value = next.touch ?? 'firm';
      refreshHand();
      if (next.op === 'move') {
        stackGrip.checked = grips.length >= 2 && next.stackGrip === true;
        scene.resumeMove(next.path, next.alignSamples);
      } else {
        input('pinchGap').value = String(Number((next.gap * 1000).toFixed(6)));
        for (const [u, v] of next.pairs.flat())
          scene.pairFinger(grips.findIndex((p) => p[0] === u && p[1] === v));
      }
      hint(
        grips.length === 1
          ? 'Drag the last target. Applying edits replaces later steps.'
          : 'Adjust the targets or pairs. Applying edits replaces later steps.',
      );
      return;
    }
    if (!base || next?.op !== 'turn' || !current?.bench.guided) return;
    closeInspector();
    hint('');
    choose('fold');
    if (!scene.fold.preview(next, () => doc === base && client.send({ type: 'redo' })))
      hint('This fold cannot be located on the current sheet. Use Next step in History.');
  });
};
button('toggleFace').onclick = () => {
  scene.layers.toggle();
  choose(tool === 'fold' ? 'fold' : 'pick');
};
element('selectionList').onclick = (event) => {
  if (!(event.target instanceof Element)) return;
  const index = event.target.closest('button')?.dataset.index;
  if (index === undefined) return;
  scene.layers.remove(Number(index));
  if (!scene.layers.selected.length) closeInspector();
  choose(tool === 'fold' ? 'fold' : 'pick');
};
const joinGap = element<HTMLSelectElement>('joinGap');
joinGap.onchange = () => {
  scene.layers.selectGap(Number(joinGap.value));
};
button('spot').onclick = () => {
  const op = scene.layers.spot;
  if (!op || button('spot').hidden) return;
  scene.cancelGesture();
  hint('');
  send({ type: 'commit', op });
};
button('merge').onclick = () => {
  const points = scene.layers.selected;
  if (points.length < 2) return;
  scene.cancelGesture();
  hint('');
  send({ type: 'commit', op: { op: 'merge', points, stack: true } });
};
for (const id of ['split', 'splitStack']) {
  button(id).onclick = () => {
    const merged = scene.layers.merged;
    if (!merged || button(id).hidden) return;
    scene.cancelGesture();
    hint('');
    send({ type: 'commit', op: { op: 'split', points: [merged.at], group: id === 'splitStack' } });
  };
}
button('letGo').onclick = () => {
  scene.cancelGesture();
  hint('');
  send({ type: 'commit', op: { op: 'letgo' } });
};
for (const action of ['lift', 'spread'] as const) {
  button(action === 'lift' ? 'liftFlap' : 'spread').onclick = () => {
    const at = current?.bench.hand?.at ?? scene.flapTip;
    if (!at) return;
    scene.cancelGesture();
    hint('');
    send({ type: 'commit', op: { op: action, at, progress: 1 } });
  };
}
button('lower').onclick = () => {
  if (current?.bench.grips?.length) {
    const op = heldPress(
      current.bench,
      touchSetting(strength.value),
      supportedPress(current.document),
    );
    if (!op) return;
    scene.cancelGesture();
    hint('');
    send({ type: 'commit', op });
    return;
  }
  const hand = current?.bench.hand;
  const points = hand ? [hand.at] : scene.pressurePoints();
  if (!points.length) return;
  scene.cancelGesture();
  hint('');
  send({ type: 'commit', op: { op: 'lower', points, adaptive: true, dense: true, quality: true } });
};
button('next').onclick = () => {
  scene.layers.next();
  choose(tool);
};
button('unlock').onclick = () => {
  scene.layers.clear();
  choose(tool === 'fold' ? 'fold' : current?.bench.grips?.length ? 'hold' : 'grab');
};
function fractionLocation() {
  const at = scene.measurePin(input('numerator').valueAsNumber, input('denominator').valueAsNumber);
  button('placeFraction').disabled = !at;
  return at;
}
function showFraction(open: boolean) {
  element('fraction').hidden = !open;
  button('divide').setAttribute('aria-expanded', String(open));
  if (open) fractionLocation();
  else scene.measurePin(0, 0);
}
button('divide').onclick = () => showFraction(element('fraction').hidden);
element('fraction').oninput = fractionLocation;
element<HTMLFormElement>('fraction').onsubmit = (e) => {
  e.preventDefault();
  const at = fractionLocation();
  if (!at) return;
  showFraction(false);
  send({ type: 'commit', op: { op: 'anchor', at, panel: false, exact: true } });
};
const fan = button('fan');
fan.onpointerenter = fan.onfocus = () => scene.previewFan(true);
fan.onpointerleave = fan.onblur = () => scene.previewFan(false);
fan.onclick = () => {
  const [pivot, a, b] = current?.bench.anchors ?? [];
  if (!pivot || !a || !b) return;
  scene.cancelGesture();
  scene.previewFan(false);
  send({ type: 'commit', op: { op: 'fan', points: [pivot.at, a.at, b.at] } });
};
button('span').onclick = () => {
  const points = current?.bench.anchors
    .filter((a) => !a.panel)
    .slice(-2)
    .map((a) => a.at);
  if (points?.length !== 2) return;
  scene.cancelGesture();
  send({ type: 'commit', op: { op: 'span', points } });
};
button('done').onclick = () => choose('grab');
button('clearRaised').onclick = () => {
  scene.cancelGesture();
  hint('');
  closeInspector();
  send({ type: 'commit', op: { op: 'unpin', raised: true } });
};
button('clearPins').onclick = () => {
  scene.cancelGesture();
  closeInspector();
  send({ type: 'commit', op: { op: 'unpin' } });
};
for (const op of ['palm', 'reopen', 'unfold', 'flip', 'press', 'resume'] as const) {
  button(op).onclick = () => {
    if (
      current?.bench.held ||
      current?.bench.hand ||
      current?.bench.grips?.length ||
      (tool === 'fold' && element('handling').hidden) ||
      button(op).hidden
    )
      return;
    scene.cancelGesture();
    hint('');
    send({
      type: 'commit',
      op:
        op === 'press'
          ? {
              op,
              balanced: true,
              rework: true,
              refine: true,
              adaptive: true,
              dense: true,
              quality: true,
            }
          : op === 'unfold'
            ? { op, quality: true }
            : { op },
    });
  };
}
button('fullBend').onclick = () => {
  hint('');
  scene.pressBend();
};
button('release').onclick = () => {
  scene.cancelGesture();
  send({ type: 'commit', op: { op: 'settle' } });
};
function setHeight(mm: number) {
  if (!current || tool !== 'hold') return;
  const op = carry(current.bench, mm);
  if (!op) return;
  scene.cancelGesture();
  closeInspector();
  hint('');
  send({ type: 'commit', op });
}
element<HTMLFormElement>('heightMenu').onsubmit = (e) => {
  e.preventDefault();
  setHeight(input('carryHeight').valueAsNumber);
};
button('carryTable').onclick = () => setHeight(0);
function refreshHand() {
  const enabled = input('together').checked;
  if (!enabled) action.value = 'targets';
  if (current) describeTool(tool, current.bench, scene.layers);
  scene.coordinate(enabled, action.value === 'pinch', action.value === 'arc');
  showStackGrip();
}
input('together').onchange = refreshHand;
action.onchange = refreshHand;
strength.onchange = refreshHand;
button('addStep').onclick = () => scene.addStep();
button('moveTogether').onclick = () => {
  scene.moveTogether(
    touchSetting(strength.value),
    supportedPickup(current?.document),
    stackGrip.checked,
  );
};
button('pinch').onclick = () => {
  const spacing = input('pinchGap');
  if (spacing.reportValidity() && !scene.pinch(spacing.valueAsNumber))
    hint('Choose two fingers per pair.');
};
input('pinchGap').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    button('pinch').click();
  }
};
for (const id of ['pressPoint', 'squeeze', 'pressStack']) {
  input(id).onchange = () => {
    scene.cancelGesture();
    // A stack pass follows the visible surface across material seams.
    if (pressureChoice() === 'stack') scene.layers.clear();
    choose('brush');
  };
}
function setPointPress(point: boolean) {
  scene.localPress = point;
  button('localPress').setAttribute('aria-pressed', String(point));
  button('flapPress').setAttribute('aria-pressed', String(!point));
}
for (const id of ['localPress', 'flapPress'])
  button(id).onclick = () => {
    scene.cancelGesture();
    setPointPress(id === 'localPress');
    if (current) describeTool(tool, current.bench, scene.layers);
  };
input('lift').onchange = () => {
  scene.lift = input('lift').checked;
};
input('keep').onchange = () => {
  scene.keep = input('keep').checked;
  if (current && scene.heldPress === 'stack') describeTool(tool, current.bench, scene.layers);
};
input('mountain').onchange = () => choose(tool);
for (const type of ['undo', 'redo'] as const)
  button(type).onclick = () => {
    if (scene.angles.reset() && type === 'undo') return;
    scene.cancelGesture();
    hint('');
    scene.layers.clear();
    send({ type });
  };
function blank(paper: Stock) {
  closeInspector();
  scene.angles.reset();
  scene.cancelGesture();
  scene.layers.clear();
  send({ type: 'commit', op: { op: 'bench', paper } });
}
button('new').onclick = () => blank(current?.bench.paper ?? 'square');
for (const p of ['square', 'a4'] as const)
  button(p).onclick = () => {
    closeInspector();
    if (p !== current?.bench.paper) blank(p);
  };
button('reset').onclick = () => scene.resetCamera();
button('wire').onclick = () => {
  const v = button('wire').getAttribute('aria-pressed') !== 'true';
  button('wire').setAttribute('aria-pressed', String(v));
  scene.setWireframe(v);
  button('refine').hidden = !v;
  button('meshBrush').hidden = !v;
  if (!v && tool === 'refine') {
    scene.cancelGesture();
    choose(current?.bench.grips?.length ? 'hold' : 'grab');
  }
};
for (const id of ['refineBrush', 'refineLine'] as const)
  button(id).onclick = () => {
    scene.cancelGesture();
    scene.refineLine = id === 'refineLine';
    button('refineBrush').setAttribute('aria-pressed', String(!scene.refineLine));
    button('refineLine').setAttribute('aria-pressed', String(scene.refineLine));
    choose('refine');
  };
input('brushRadius').oninput = () => {
  const radius = input('brushRadius').valueAsNumber;
  scene.brushRadius = radius / 1000;
  element('radiusLabel').textContent = `${radius} mm`;
};
button('refine').onclick = () => {
  scene.cancelGesture();
  send({
    type: 'commit',
    op: {
      op: 'refine',
      isotropic: true,
      balanced: true,
      points: scene.layers.points(),
      quality: true,
      relax: true,
    },
  });
};
button('save').onclick = () => {
  scene.angles.flush();
  client.afterEdits(() => {
    if (!doc) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ ...doc, view: scene.savedView() })], { type: 'application/json' }),
    );
    a.download = 'paper.origami.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
};
button('open').onclick = () => input('file').click();
input('file').onchange = async () => {
  const file = input('file').files?.[0];
  input('file').value = '';
  if (!file) return;
  if (file.size > 2_000_000) {
    hint('Choose a file under 2 MB.');
    return;
  }
  try {
    const { view, ...document } = JSON.parse(await file.text()) as FoldDocument & {
      view?: unknown;
    };
    scene.angles.reset();
    scene.cancelGesture();
    scene.layers.clear();
    if (send({ type: 'load', document }) && view) client.afterEdits(() => scene.restoreView(view));
  } catch {
    hint('Choose an OrigamiSim JSON document.');
  }
};
window.addEventListener('keydown', (e) => {
  if (!element('replayStatus').hidden) return;
  if (e.key === 'Escape') {
    if (closeInspector()) return;
    hint('');
    const cancelled = scene.cancelGesture();
    stackGrip.checked = false;
    if (scene.together && current?.bench.grips?.length === 1) {
      directHold();
      choose('hold');
    } else if (!cancelled && !scene.cancelLine() && !current?.bench.held) {
      scene.layers.clear();
      choose(current?.bench.grips?.length ? 'hold' : 'grab');
    }
    return;
  }
  // Keep number shortcuts usable immediately after choosing Pinch.
  // The gap editor still owns its digits and the selectors keep typeahead.
  if (
    scene.pinching &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.repeat &&
    (e.target === action ||
      !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) &&
    /^[1-9]$/.test(e.key) &&
    Number(e.key) <= MAX_FINGERS
  ) {
    e.preventDefault();
    scene.pairFinger(Number(e.key) - 1);
    return;
  }
  if (
    e.target instanceof HTMLSelectElement ||
    (e.target instanceof HTMLInputElement && e.target.type === 'number')
  )
    return;
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      button(e.shiftKey ? 'redo' : 'undo').click();
    }
    return;
  }
  if (e.altKey || e.repeat) return;
  if (
    e.key === 'Enter' &&
    scene.together &&
    (e.target === stackGrip || !(e.target instanceof HTMLInputElement))
  ) {
    e.preventDefault();
    button(scene.pinching ? 'pinch' : 'moveTogether').click();
    return;
  }
  const id = (
    {
      g: 'grab',
      t: 'fold',
      h: 'hold',
      m: 'meshBrush',
      a: 'angle',
      c: 'guide',
      d: 'pull',
      u: 'unfold',
      f: 'flip',
      b: 'brush',
      p: 'pin',
      l: 'pick',
      r: 'reset',
    } as Record<string, string>
  )[e.key.toLowerCase()];
  if (id) button(id).click();
});
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) {
    diagnostics.dispose();
    scene.dispose();
    clearInterval(replayClock);
    client.dispose();
  }
});
