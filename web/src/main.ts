import './style.css';
import './layout.css';
import './workshop.css';
import {
  Activity,
  ChevronUp,
  CircleHelp,
  createIcons,
  Download,
  Eraser,
  File,
  FolderOpen,
  Grid2x2,
  Hand,
  Layers,
  Link2,
  MoveVertical,
  Origami,
  PenLine,
  Pin,
  PinOff,
  Redo2,
  Scan,
  Undo2,
  Waves,
} from 'lucide';
import './bench.css';
import { FreeTools } from './bench';
import { Bending } from './bending';
import { StudioClient } from './client';
import { Diagnostics } from './diagnostics';
import { standard, strokeIndex } from './handfold';
import { degrees, diagonal, example, radians, renderHistory } from './history';
import { editLayout, layoutPanel, waterbomb } from './layout';
import type { Command, FoldDocument, FrameState, Mesh } from './protocol';
import { PaperScene } from './scene';
import { ClosureMotion, showClosure, workshop } from './workshop';

createIcons({
  icons: {
    Activity,
    ChevronUp,
    CircleHelp,
    Download,
    Eraser,
    File,
    FolderOpen,
    Hand,
    Layers,
    Link2,
    Waves,
    Pin,
    PinOff,
    Grid2x2,
    MoveVertical,
    Origami,
    PenLine,
    Redo2,
    Scan,
    Undo2,
  },
});

function get<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element ${id}`);
  return node as T;
}
const button = (id: string) => get<HTMLButtonElement>(id);
const slider = get<HTMLInputElement>('angle'),
  numeric = get<HTMLInputElement>('number');
const canvas = document.querySelector('canvas');
if (!canvas) throw new Error('No viewport');
const stats = new Diagnostics(get('stats'));
let timeout = 0;
function hint(text: string) {
  clearTimeout(timeout);
  const toast = get('toast');
  toast.textContent = text;
  toast.hidden = !text;
  if (!text) return;
  timeout = window.setTimeout(() => {
    toast.hidden = true;
  }, 3100);
}

let doc: FoldDocument = { version: 1, paper: 'a4', ops: [], cursor: 0 };
let current: FrameState | null = null;
let committed: Mesh | null = null;
let blank: Mesh | null = null;
let drawing = false;
let bendMode = true;
let keep = false;
let wireframe = false;
let pinMode = false;
let manual = false;
let closing = false;
const motion = new ClosureMotion();
const closure = get<HTMLInputElement>('closure');
function mask() {
  const p = current?.waterbomb;
  return p?.mask && p.mask !== 7 ? p.mask : 0;
}
function isTucking() {
  return closing && !drawing && !bendMode && standard(current?.waterbomb);
}
function heldPoint() {
  const op = doc.ops[doc.cursor - 1];
  return op?.op === 'bend' ? op.at : undefined;
}
let sliding = false;
let editing = false;
let online = false;
let angle = 0;

function showAngle(value: number) {
  angle = value;
  const deg = degrees(angle);
  if (!editing) {
    numeric.value = String(deg);
    numeric.style.setProperty('--digits', `${numeric.value.length + 0.2}ch`);
  }
  if (!sliding) slider.value = String(deg);
  const pct = 50 + (deg / 350) * 100;
  slider.style.setProperty('--start', `${Math.min(50, pct)}%`);
  slider.style.setProperty('--end', `${Math.max(50, pct)}%`);
  const mode = value < 0 ? 'Mountain' : value > 0 ? 'Valley' : 'Flat';
  get('kind').textContent = mode;
  for (const id of ['mountain', 'flat', 'valley'])
    button(id).setAttribute('aria-pressed', String(id === mode.toLowerCase()));
}
function updateTools() {
  const held = !!heldPoint();
  const tucking = isTucking(),
    guided = drawing && manual;
  const available = online && !!current?.crease && !drawing && !held;
  button('free').disabled = !online;
  button('make').disabled = !online || held;
  button('fix').hidden = button('unfix').hidden = !bendMode || held || drawing;
  button('unfix').hidden ||= !current?.pins.length;
  button('fix').disabled = !online || !!current?.bendIssue;
  button('fix').setAttribute('aria-pressed', String(pinMode));
  button('unfix').disabled = !online;
  scene.tools(current?.pins ?? [], pinMode, guided ? mask() : null, tucking);
  workshop(current?.waterbomb ?? null, guided ? mask() : null, tucking, available);
  button('bend').disabled = !online;
  button('bend').setAttribute('aria-pressed', String(bendMode && !drawing));
  button('hold').hidden = !bendMode || drawing || held;
  button('hold').disabled = !online || !!current?.bendIssue;
  button('hold').setAttribute('aria-pressed', String(keep));
  button('release').hidden = !held;
  button('release').disabled = !online || bending.releasing;
  slider.disabled = numeric.disabled = !available || tucking;
  for (const id of ['valley', 'mountain', 'flat', 'clear']) button(id).disabled = !available;
  button('undo').disabled = !online || doc.cursor === 0;
  button('redo').disabled = !online || doc.cursor >= doc.ops.length;
  button('draw').disabled = !online || !blank || held;
  button('fold').disabled = !online || held;
  button('open').disabled = !online;
  button('example').disabled = button('waterbomb').disabled = !online || held;
  panel(drawing || tucking ? null : (current?.waterbomb ?? null), available);
  button('save').disabled = !current || (held && bending.releasing);
  button('fold').setAttribute('aria-pressed', String(!drawing && !bendMode));
  button('draw').setAttribute('aria-pressed', String(drawing));
  get('tip').textContent = !online
    ? 'Reconnecting to Julia…'
    : tucking
      ? current?.waterbomb?.closure === 1
        ? 'Drag the background to inspect the base'
        : 'Push the sides in · pull the top down'
      : guided
        ? 'Join the highlighted dots'
        : drawing
          ? 'Drag between two paper edges'
          : held
            ? bending.releasing
              ? 'Releasing…'
              : 'Bend held · drag to orbit'
            : bendMode
              ? (current?.bendIssue ??
                (pinMode
                  ? 'Click the paper to fix a point'
                  : keep
                    ? 'Drag to bend and hold'
                    : 'Drag the paper · scroll while held to lift'))
              : !current?.crease
                ? 'Choose Crease to draw a fold'
                : mask()
                  ? 'Fold this line or draw the next crease'
                  : current.waterbomb && current.crease.angle === 0
                    ? 'Drag the square to move A · circle to fold'
                    : 'Drag the round handle up or down to fold';
  free.sync(current?.bench ?? null, online);
}
function restore() {
  if (committed && current) {
    scene.show(committed, current.crease, current.waterbomb, !current.bendIssue);
    if (!drawing && !isTucking()) panel(current.waterbomb, online && !heldPoint());
    if (isTucking()) showClosure(current.waterbomb?.closure ?? 0);
    showAngle(current.crease?.angle ?? 0);
  }
}
function drawMode(on: boolean) {
  if (!blank || !online || (on && heldPoint())) return;
  if (bending.releasing) cancel();
  pinMode = false;
  scene.leavePan();
  drawing = on;
  scene.setDrawMode(on);
  if (on) {
    scene.resetCamera();
    showDrawing();
    showAngle(0);
  } else restore();
  updateTools();
}
function showDrawing() {
  if (!blank) return;
  const p = current?.waterbomb;
  // Display the flat UV diagram while adding a stroke to a pre-folded subset.
  if (manual && p && mask() && current?.crease) {
    scene.show(
      current.crease.angle === 0 && committed ? committed : blank,
      { ...current.crease, angle: 0 },
      { ...p, angle: 0 },
    );
  } else if (
    !manual &&
    current?.crease &&
    !p &&
    strokeIndex(current.crease.a, current.crease.b) >= 0
  ) {
    scene.show(blank, { ...current.crease, angle: 0 });
  } else scene.show(blank, null);
}
function mode(bend: boolean) {
  if (current?.bench) return;
  if (!online || heldPoint()) return;
  if (bend && current?.waterbomb?.closure) {
    hint('Reopen the base before bending.');
    return;
  }
  drawMode(false);
  bendMode = bend;
  scene.setBendMode(bend);
  updateTools();
}
function send(command: Command) {
  if (command.type !== 'collapse') motion.stop();
  bending.stop();
  if (!client.send(command)) {
    hint('Connection interrupted. Changes were not saved.');
    restore();
  }
}
function preview(value: number) {
  if (!online) return;
  showAngle(value);
  send({ type: 'preview', angle: value });
}
function commit(value: number) {
  sliding = false;
  showAngle(value);
  send({ type: 'commit', op: { op: 'fold', angle: value } });
}
function cancel() {
  bending.stop();
  sliding = false;
  restore();
  if (online) send({ type: 'cancel' });
  updateTools();
}
function tuck(progress: number, final: boolean) {
  if (!online || !isTucking()) return;
  const value = progress > 0.995 ? 1 : progress < 0.005 ? 0 : progress;
  if (final) send({ type: 'commit', op: { op: 'collapse', progress: value } });
  else send({ type: 'collapse', progress: value });
}
const scene = new PaperScene(canvas, {
  tuck(p, final) {
    motion.stop();
    tuck(p, final);
  },
  pin(at, index) {
    if (current?.bench) return free.anchor(at, index);
    if (!current || !committed || heldPoint()) return;
    const points = current.pins.slice();
    if (index >= 0) points.splice(index, 1);
    else if (points.length === 8) {
      hint('Remove a pin before adding another.');
      return;
    } else points.push(at);
    pinMode = false;
    send({ type: 'commit', op: { op: 'pins', points } });
    updateTools();
  },
  preview,
  layoutPreview(right) {
    const p = current?.waterbomb;
    if (p) send({ type: 'layout', op: editLayout(p, { right }) });
  },
  layoutCommit(right) {
    const p = current?.waterbomb;
    if (p) send({ type: 'commit', op: editLayout(p, { right }) });
  },
  bendStart(at) {
    if (online) bending.start(at, !!current?.bench);
  },
  bendMove(delta) {
    bending.move(delta);
  },
  bendEnd() {
    bending.end(!!current?.bench || keep);
  },
  commit,
  cancel,
  hint,
  rendered: (id) => stats.rendered(id),
  mark: (op) => send({ type: 'commit', op }),
  selected: () => free.choose('pull'),
  draw(a, b) {
    if (current?.bench) return free.score(a, b);
    const index = strokeIndex(a, b);
    const prior =
      current?.crease && !current.waterbomb ? strokeIndex(current.crease.a, current.crease.b) : -1;
    if (manual || (index >= 0 && prior >= 0 && index !== prior)) {
      if (index < 0) {
        hint('Connect a marked pair. The dashed line shows one option.');
        return;
      }
      if (mask() & (1 << index)) {
        hint('Already drawn. Choose a different pair.');
        return;
      }
      send({ type: 'commit', op: { op: 'trace', a, b } });
      return;
    }
    drawMode(false);
    send({ type: 'commit', op: { op: 'crease', a, b, angle: 0 } });
  },
});
scene.setBendMode(true);
const free = new FreeTools(scene, (op) => send({ type: 'commit', op }));
const client = new StudioClient({
  ready(on) {
    online = on;
    get('connection').textContent = on ? 'Julia connected' : 'Reconnecting';
    get('connection').classList.toggle('online', on);
    if (!on) {
      motion.stop();
      bending.stop();
      scene.cancelGesture();
      sliding = false;
      drawing = false;
      scene.setDrawMode(false);
      restore();
    }
    updateTools();
  },
  frame(state, mesh, start) {
    if (state.id === 0) {
      blank = mesh;
      const first: FoldDocument = new URLSearchParams(location.search).has('free')
        ? { version: 1, paper: 'a4', ops: [{ op: 'bench' }], cursor: 1 }
        : example;
      send({ type: 'load', document: first });
      return;
    }
    if (state.document) {
      bending.settled();
      doc = state.document;
      if (state.bench || current?.bench) {
        drawing = manual = closing = keep = pinMode = false;
        bendMode = false;
        if (!state.bench) {
          scene.freeFold(null);
          scene.setDrawMode(false);
          scene.setBendMode(false);
        }
      }
      const at = heldPoint();
      if (at) {
        drawing = false;
        bendMode = true;
        scene.setDrawMode(false);
        scene.setBendMode(true);
      }
      const op = doc.ops[doc.cursor - 1],
        p = state.waterbomb;
      if (!p || (p.mask ?? 7) !== 7) closing = false;
      if (
        drawing &&
        manual &&
        op?.op === 'clear' &&
        doc.ops[doc.cursor]?.op !== 'trace' &&
        doc.cursor < doc.ops.length
      ) {
        drawing = false;
        manual = false;
        scene.setDrawMode(false);
      }
      if (op?.op === 'collapse' || (op?.op === 'trace' && p?.mask === 7) || p?.closure) {
        drawing = false;
        closing = true;
        manual = false;
        pinMode = false;
        bendMode = false;
        scene.setDrawMode(false);
        scene.setBendMode(false);
      } else if (op?.op === 'trace' && p?.mask !== 7) {
        manual = true;
        drawing = true;
        scene.setDrawMode(true);
      } else if (
        op?.op === 'waterbomb' ||
        op?.op === 'select' ||
        op?.op === 'fold' ||
        op?.op === 'crease'
      ) {
        closing = false;
        manual = false;
        drawing = false;
        scene.setDrawMode(false);
      }
      scene.setHeld(!!at, at);
      get('meshInfo').textContent =
        `${mesh.positions.length / 3} vertices · ${mesh.indices.length / 3} triangles`;
      current = state;
      committed = mesh;
      renderHistory(get('history'), doc);
      get('count').textContent = `${doc.cursor} / ${doc.ops.length}`;
      updateTools();
    }
    if (drawing && manual) {
      showDrawing();
    }
    if (!drawing) {
      stats.accept(state, start);
      if (state.bench) free.report(state.bench);
      scene.show(mesh, state.crease, state.waterbomb, !state.bendIssue);
      if (state.preview && state.waterbomb) {
        if (isTucking()) showClosure(state.waterbomb.closure ?? 0);
        else panel(state.waterbomb, online && !heldPoint());
      }
      if (!state.preview) showAngle(state.crease?.angle ?? 0);
    }
  },
  error(message) {
    motion.stop();
    bending.stop();
    scene.cancelGesture();
    updateTools();
    hint(message);
    if (drawing) showDrawing();
    else restore();
  },
});

const bending = new Bending(client, () => {
  bending.end(!!current?.bench || keep);
  hint('Reached 600 steps. Start a new drag to continue.');
});

const panel = layoutPanel(get('layout'), (change) => {
  client.afterEdits(() => {
    const p = current?.waterbomb;
    if (!p || heldPoint() || !online || drawing) return;
    if ('line' in change) {
      mode(false);
      if (change.line === p.line) return;
      if (mask()) {
        send({ type: 'commit', op: { op: 'select', line: change.line } });
        return;
      }
    }
    send({ type: 'commit', op: editLayout(p, change) });
  });
});

function navigate(type: 'undo' | 'redo') {
  if (scene.cancelGesture()) return;
  if (sliding || motion.active) {
    cancel();
    return;
  }
  if (drawing && !manual) {
    drawMode(false);
    return;
  }
  if (manual && drawing && !mask()) drawMode(false);
  send({ type });
}
button('undo').onclick = () => navigate('undo');
button('redo').onclick = () => navigate('redo');
button('camera').onclick = () => scene.resetCamera();
button('fold').onclick = () => mode(false);
button('bend').onclick = () => mode(true);
button('wire').onclick = () => {
  wireframe = !wireframe;
  scene.setWireframe(wireframe);
  button('wire').setAttribute('aria-pressed', String(wireframe));
};
button('hold').onclick = () => {
  keep = !keep;
  updateTools();
};
button('release').onclick = () => {
  keep = false;
  bending.release();
  updateTools();
};
function drawNext() {
  if (current?.bench) return;
  manual = !!mask();
  closing = false;
  drawMode(true);
}
button('draw').onclick = drawNext;
button('resume').onclick = drawNext;
button('inspect').onclick = () => mode(false);
button('fix').onclick = () => {
  pinMode = !pinMode;
  scene.leavePan();
  updateTools();
};
button('unfix').onclick = () => {
  pinMode = false;
  send({ type: 'commit', op: { op: 'pins', points: [] } });
};
button('free').onclick = () => {
  scene.layers.clear();
  scene.cancelGesture();
  scene.resetCamera();
  send({ type: 'commit', op: { op: 'bench' } });
};
button('make').onclick = () => {
  if (current?.bench) {
    scene.cancelGesture();
    scene.resetCamera();
    send({ type: 'commit', op: { op: 'clear' } });
    client.afterEdits(() => {
      manual = true;
      drawMode(true);
    });
    return;
  }
  if (!online || heldPoint()) return;
  scene.cancelGesture();
  closing = false;
  manual = true;
  bendMode = false;
  scene.setBendMode(false);
  drawMode(true);
  send({ type: 'commit', op: { op: 'clear' } });
};
button('squeeze').onclick = () => {
  mode(false);
  closing = true;
  updateTools();
};
button('finish').onclick = () => motion.play(current?.waterbomb?.closure ?? 0, 1, tuck);
button('openBase').onclick = () => motion.play(current?.waterbomb?.closure ?? 0, 0, tuck);
button('editLines').onclick = () => {
  motion.stop();
  if (current?.waterbomb?.closure) tuck(0, true);
  else cancel();
  client.afterEdits(() => {
    closing = false;
    mode(false);
  });
};
closure.oninput = () => {
  motion.stop();
  sliding = true;
  tuck(closure.valueAsNumber / 100, false);
};
closure.onchange = () => {
  if (!sliding) return;
  sliding = false;
  tuck(closure.valueAsNumber / 100, true);
};
closure.onpointercancel = () => {
  if (sliding) cancel();
};
button('clear').onclick = () => send({ type: 'commit', op: { op: 'clear' } });
button('waterbomb').onclick = () => {
  mode(false);
  scene.resetCamera();
  send({ type: 'commit', op: waterbomb });
};
button('example').onclick = () => {
  drawMode(false);
  scene.resetCamera();
  send({ type: 'commit', op: diagonal });
};
button('flat').onclick = () => commit(0);
button('mountain').onclick = () => commit(-Math.abs(angle || Math.PI / 2));
button('valley').onclick = () => commit(Math.abs(angle || Math.PI / 2));
slider.addEventListener('input', () => {
  sliding = true;
  preview(radians(slider.valueAsNumber));
});
slider.addEventListener('change', () => {
  if (sliding) commit(radians(slider.valueAsNumber));
});
slider.addEventListener('pointercancel', () => {
  if (sliding) cancel();
});
window.addEventListener('blur', () => {
  if (sliding) cancel();
});
numeric.onfocus = () => {
  editing = true;
  numeric.select();
};
numeric.onblur = () => {
  editing = false;
  if (!numeric.value || !numeric.validity.valid) {
    showAngle(angle);
    return;
  }
  if (numeric.valueAsNumber !== degrees(angle)) commit(radians(numeric.valueAsNumber));
  else showAngle(angle);
};
numeric.onkeydown = (e) => {
  if (e.key === 'Escape') numeric.value = String(degrees(angle));
  if (e.key === 'Enter' || e.key === 'Escape') numeric.blur();
};
get('history').onclick = (e) => {
  const row = (e.target as Element).closest('button');
  if (!row) return;
  drawMode(false);
  const cursor = Number(row.dataset.index);
  client.afterEdits(() => {
    if (doc.cursor !== cursor && cursor <= doc.ops.length)
      send({ type: 'load', document: { ...doc, cursor } });
  });
};
button('help').onclick = () => {
  const el = get('instructions');
  el.hidden = !el.hidden;
};
button('details').onclick = () => {
  const el = get('stats');
  el.hidden = !el.hidden;
  button('details').setAttribute('aria-expanded', String(!el.hidden));
};
button('save').onclick = () =>
  client.afterEdits(() => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'a4.origami.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  });
const file = get<HTMLInputElement>('file');
button('open').onclick = () => file.click();
file.onchange = async () => {
  const source = file.files?.[0];
  file.value = '';
  if (!source) return;
  if (source.size > 2_000_000) {
    hint('Choose a document under 2 MB.');
    return;
  }
  try {
    const parsed = JSON.parse(await source.text());
    scene.layers.clear();
    drawMode(false);
    send({ type: 'load', document: parsed });
  } catch {
    hint('Choose a valid JSON document.');
  }
};
window.addEventListener('keydown', (e) => {
  if ((e.target instanceof HTMLInputElement && e.target.type === 'number') || !online) return;
  const key = e.key.toLowerCase();
  if (key === 'escape') {
    get('instructions').hidden = get('stats').hidden = true;
    button('details').setAttribute('aria-expanded', 'false');
    if (sliding || bending.releasing || motion.active) cancel();
    if (pinMode) {
      pinMode = false;
      updateTools();
    }
    if (drawing) drawMode(false);
  } else if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    navigate(e.shiftKey ? 'redo' : 'undo');
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (current?.bench) {
      if (key === 'l') free.choose('layer');
      if (key === 'p') free.choose('point');
      if (key === 'b' || key === 'f') free.choose('pull');
      if (key === 'c') free.choose('valley');
      if (key === 'm') button('wire').click();
      if (key === 'r') scene.resetCamera();
      return;
    }
    if (key === 'f' || key === 'b') mode(key === 'b');
    if (key === 'c') drawNext();
    if (key === 'p' && !heldPoint()) {
      if (scene.grabbing) {
        keep = true;
        updateTools();
        hint('Bend will be held when you let go.');
        return;
      }
      if (!bendMode || drawing) mode(true);
      if (bendMode) button('fix').click();
    }
    if (key === 'm') button('wire').click();
    if (key === 'r') scene.resetCamera();
  }
});
updateTools();
new ResizeObserver(() => {
  get('history')
    .querySelector('[aria-current="step"]')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}).observe(get('history'));
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    bending.stop();
    client.dispose();
    scene.dispose();
  });
