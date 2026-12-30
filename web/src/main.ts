import './style.css';
import './layout.css';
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
import { Bending } from './bending';
import { StudioClient } from './client';
import { Diagnostics } from './diagnostics';
import { degrees, diagonal, example, radians, renderHistory } from './history';
import { editLayout, layoutPanel, waterbomb } from './layout';
import type { Command, FoldDocument, FrameState, Mesh } from './protocol';
import { PaperScene } from './scene';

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
  toast.hidden = false;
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
  const available = online && !!current?.crease && !drawing && !held;
  button('bend').disabled = !online;
  button('bend').setAttribute('aria-pressed', String(bendMode && !drawing));
  button('hold').hidden = !bendMode || drawing || held;
  button('hold').disabled = !online || !!current?.bendIssue;
  button('hold').setAttribute('aria-pressed', String(keep));
  button('release').hidden = !held;
  button('release').disabled = !online || bending.releasing;
  slider.disabled = numeric.disabled = !available;
  for (const id of ['valley', 'mountain', 'flat', 'clear']) button(id).disabled = !available;
  button('undo').disabled = !online || doc.cursor === 0;
  button('redo').disabled = !online || doc.cursor >= doc.ops.length;
  button('draw').disabled = !online || !blank || held;
  button('fold').disabled = !online || held;
  button('open').disabled = !online;
  button('example').disabled = button('waterbomb').disabled = !online || held;
  panel(drawing ? null : (current?.waterbomb ?? null), available);
  button('save').disabled = !current || (held && bending.releasing);
  button('fold').setAttribute('aria-pressed', String(!drawing && !bendMode));
  button('draw').setAttribute('aria-pressed', String(drawing));
  get('tip').textContent = !online
    ? 'Reconnecting to Julia…'
    : drawing
      ? 'Drag between two paper edges'
      : held
        ? bending.releasing
          ? 'Releasing…'
          : 'Bend held · drag to orbit'
        : bendMode
          ? (current?.bendIssue ??
            (keep ? 'Drag to bend and hold' : 'Drag the paper up or down to bend'))
          : !current?.crease
            ? 'Choose Crease to draw a fold'
            : current.waterbomb && current.crease.angle === 0
              ? 'Drag the square to move A · circle to fold'
              : 'Drag the round handle up or down to fold';
}
function restore() {
  if (committed && current) {
    scene.show(committed, current.crease, current.waterbomb, !current.bendIssue);
    if (!drawing) panel(current.waterbomb, online && !heldPoint());
    showAngle(current.crease?.angle ?? 0);
  }
}
function drawMode(on: boolean) {
  if (!blank || !online || (on && heldPoint())) return;
  if (bending.releasing) cancel();
  drawing = on;
  scene.setDrawMode(on);
  if (on) {
    scene.resetCamera();
    scene.show(blank, null);
    showAngle(0);
  } else restore();
  updateTools();
}
function mode(bend: boolean) {
  if (!online || heldPoint()) return;
  drawMode(false);
  bendMode = bend;
  scene.setBendMode(bend);
  updateTools();
}
function send(command: Command) {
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
const scene = new PaperScene(canvas, {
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
    if (online) bending.start(at);
  },
  bendMove(delta) {
    bending.move(delta);
  },
  bendEnd() {
    bending.end(keep);
  },
  commit,
  cancel,
  hint,
  rendered: (id) => stats.rendered(id),
  draw(a, b) {
    drawMode(false);
    send({ type: 'commit', op: { op: 'crease', a, b, angle: 0 } });
  },
});
scene.setBendMode(true);
const client = new StudioClient({
  ready(on) {
    online = on;
    get('connection').textContent = on ? 'Julia connected' : 'Reconnecting';
    get('connection').classList.toggle('online', on);
    if (!on) {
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
      send({ type: 'load', document: example });
      return;
    }
    if (state.document) {
      bending.settled();
      doc = state.document;
      const at = heldPoint();
      if (at) {
        drawing = false;
        bendMode = true;
        scene.setDrawMode(false);
        scene.setBendMode(true);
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
    if (!drawing) {
      stats.accept(state, start);
      scene.show(mesh, state.crease, state.waterbomb, !state.bendIssue);
      if (state.preview && state.waterbomb) panel(state.waterbomb, online && !heldPoint());
      if (!state.preview) showAngle(state.crease?.angle ?? 0);
    }
  },
  error(message) {
    bending.stop();
    scene.cancelGesture();
    updateTools();
    hint(message);
    restore();
  },
});

const bending = new Bending(client, () => {
  bending.end(keep);
  hint('Reached 600 steps. Start a new drag to continue.');
});

const panel = layoutPanel(get('layout'), (change) => {
  client.afterEdits(() => {
    const p = current?.waterbomb;
    if (!p || heldPoint() || !online || drawing) return;
    if ('line' in change) {
      mode(false);
      if (change.line === p.line) return;
    }
    send({ type: 'commit', op: editLayout(p, change) });
  });
});

function navigate(type: 'undo' | 'redo') {
  if (scene.cancelGesture()) return;
  if (sliding) {
    cancel();
    return;
  }
  if (drawing) {
    drawMode(false);
    return;
  }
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
button('draw').onclick = () => drawMode(true);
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
    if (sliding || bending.releasing) cancel();
    if (drawing) drawMode(false);
  } else if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    navigate(e.shiftKey ? 'redo' : 'undo');
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (key === 'f' || key === 'b') mode(key === 'b');
    if (key === 'c') drawMode(true);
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
