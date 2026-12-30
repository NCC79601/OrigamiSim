import './style.css';
import {
  Activity,
  ChevronUp,
  CircleHelp,
  createIcons,
  Download,
  Eraser,
  File,
  FolderOpen,
  Hand,
  MoveVertical,
  Origami,
  PenLine,
  Redo2,
  Scan,
  Undo2,
} from 'lucide';
import { StudioClient } from './client';
import { Diagnostics } from './diagnostics';
import { degrees, diagonal, example, radians, renderHistory } from './history';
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
  const available = online && !!current?.crease && !drawing;
  slider.disabled = numeric.disabled = !available;
  for (const id of ['valley', 'mountain', 'flat', 'clear']) button(id).disabled = !available;
  button('undo').disabled = !online || doc.cursor === 0;
  button('redo').disabled = !online || doc.cursor >= doc.ops.length;
  button('draw').disabled = !online || !blank;
  button('fold').disabled = !online;
  button('open').disabled = button('example').disabled = !online;
  button('save').disabled = !current;
  button('fold').setAttribute('aria-pressed', String(!drawing));
  button('draw').setAttribute('aria-pressed', String(drawing));
  get('tip').textContent = !online
    ? 'Reconnecting to Julia…'
    : drawing
      ? 'Drag between two paper edges'
      : !current?.crease
        ? 'Choose Crease to draw a fold'
        : 'Drag the blue handle up or down to fold';
}
function restore() {
  if (committed && current) {
    scene.show(committed, current.crease);
    showAngle(current.crease?.angle ?? 0);
  }
}
function drawMode(on: boolean) {
  if (!blank || !online) return;
  drawing = on;
  scene.setDrawMode(on);
  if (on) {
    scene.resetCamera();
    scene.show(blank, null);
    showAngle(0);
  } else restore();
  updateTools();
}
function send(command: Command) {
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
  sliding = false;
  restore();
  if (online) send({ type: 'cancel' });
}
const scene = new PaperScene(canvas, {
  preview,
  commit,
  cancel,
  hint,
  rendered: (id) => stats.rendered(id),
  draw(a, b) {
    drawMode(false);
    send({ type: 'commit', op: { op: 'crease', a, b, angle: 0 } });
  },
});
const client = new StudioClient({
  ready(on) {
    online = on;
    get('connection').textContent = on ? 'Julia connected' : 'Reconnecting';
    get('connection').classList.toggle('online', on);
    if (!on) {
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
      doc = state.document;
      current = state;
      committed = mesh;
      renderHistory(get('history'), doc);
      get('count').textContent = `${doc.cursor} / ${doc.ops.length}`;
      updateTools();
    }
    if (!drawing) {
      stats.accept(state, start);
      scene.show(mesh, state.crease);
      if (!state.preview) showAngle(state.crease?.angle ?? 0);
    }
  },
  error(message) {
    hint(message);
    restore();
  },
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
button('fold').onclick = () => drawMode(false);
button('draw').onclick = () => drawMode(true);
button('clear').onclick = () => send({ type: 'commit', op: { op: 'clear' } });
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
  if (e.target === numeric || !online) return;
  const key = e.key.toLowerCase();
  if (key === 'escape') {
    get('instructions').hidden = get('stats').hidden = true;
    button('details').setAttribute('aria-expanded', 'false');
    if (sliding) cancel();
    if (drawing) drawMode(false);
  } else if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    navigate(e.shiftKey ? 'redo' : 'undo');
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (key === 'f' || key === 'c') drawMode(key === 'c');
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
    client.dispose();
    scene.dispose();
  });
