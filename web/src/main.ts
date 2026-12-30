import './style.css';
import {
  Activity,
  CircleHelp,
  createIcons,
  Download,
  File,
  FilePlus,
  Fingerprint,
  FlipHorizontal2,
  FolderOpen,
  FoldVertical,
  Grid2x2,
  Hand,
  Layers,
  Lock,
  Move,
  Pin,
  Redo2,
  Scan,
  Square,
  Undo2,
  UnfoldHorizontal,
} from 'lucide';
import { describeTool, element, supports, timeline } from './bench';
import { Bending } from './bending';
import { StudioClient } from './client';
import { Diagnostics } from './diagnostics';
import type { Command, FoldDocument, FrameState, Mesh, Stock } from './protocol';
import { PaperScene, type Tool } from './scene';

createIcons({
  icons: {
    Activity,
    CircleHelp,
    Download,
    File,
    FilePlus,
    Fingerprint,
    FlipHorizontal2,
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
const diagnostics = new Diagnostics(element('diagnostics'));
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
function choose(next: Tool) {
  if (current?.bench.held && next !== 'brush') return;
  tool = next;
  scene.configure(tool, input('mountain').checked);
  if (current) describeTool(tool, current.bench, scene.layers.selection);
}
function show(state: FrameState, mesh: Mesh, start: number) {
  diagnostics.accept(state, start);
  scene.show(mesh, state.bench, state.motion);
  const b = state.bench;
  element('mesh').textContent =
    `${mesh.positions.length / 3} vertices · ${mesh.indices.length / 3} triangles`;
  element('memory').textContent = b.imprints.length ? `${b.imprints.length} pressed segments` : '';
  if (!state.document) return;
  const wasHeld = current?.bench.held;
  current = state;
  geometry = mesh;
  doc = state.document;
  const last = doc.ops[doc.cursor - 1]?.op;
  if (last === 'bench' || last === 'flip' || last === 'unfold' || !doc.cursor) scene.layers.clear();
  if (b.held) choose('brush');
  else if (last === 'anchor' && b.imprints.length && b.anchors.some((a) => a.panel)) choose('pull');
  else if (
    wasHeld ||
    last === 'bench' ||
    last === 'sweep' ||
    last === 'settle' ||
    last === 'anchor' ||
    last === 'mark' ||
    last === 'unfold' ||
    last === 'flip' ||
    !doc.cursor
  )
    choose('grab');
  else describeTool(tool, b, scene.layers.selection);
  const operation = doc.ops[doc.cursor - 1];
  const relaxing = operation?.op === 'settle' || (operation?.op === 'sweep' && operation.release);
  button('release').hidden = !b.held && (b.spread || !!relaxing);
  element('handling').hidden = !!b.held;
  button('unfold').hidden = b.spread;
  button('flip').hidden = !b.spread;
  button('press').hidden = b.spread;
  for (const action of ['unfold', 'flip']) {
    button(action).disabled = !!b.anchors.length;
    button(action).title = b.anchors.length
      ? 'Release your pins first'
      : action === 'flip'
        ? 'Turn the sheet over · F'
        : 'Spread the sheet and keep its creases · U';
  }
  const label = button('release').lastChild;
  if (label) label.textContent = b.held ? 'Let go' : 'Relax paper';
  element('size').textContent = b.paper === 'square' ? '200 × 200 mm' : '210 × 297 mm';
  for (const p of ['square', 'a4']) button(p).setAttribute('aria-pressed', String(b.paper === p));
  supports(
    b,
    (at) => scene.highlight(at),
    (i) => {
      const item = b.anchors[i];
      if (item) client.send({ type: 'commit', op: { ...item, op: 'anchor' } });
    },
  );
  timeline(doc, seek);
  button('save').disabled = false;
}
function seek(cursor: number) {
  if (!doc) return;
  scene.cancelGesture();
  const delta = cursor - doc.cursor;
  for (let i = 0; i < Math.abs(delta); i++) client.send({ type: delta > 0 ? 'redo' : 'undo' });
}
const client = new StudioClient({
  ready(on) {
    const el = element('connection');
    el.textContent = on ? 'Julia connected' : 'Reconnecting…';
    el.classList.toggle('online', on);
    if (!on) scene.cancelGesture();
  },
  frame: show,
  error(message) {
    scene.cancelGesture();
    if (current && geometry) scene.show(geometry, current.bench);
    hint(message);
  },
});
const pull = new Bending(client, () => {
  pull.end();
  hint('Pull saved. Grab again to continue.');
});
function send(command: Command) {
  client.send(command);
}
const scene = new PaperScene(document.querySelector('canvas') as HTMLCanvasElement, {
  send,
  pull,
  hint,
  selected: () => choose('grab'),
  rendered: (id) => diagnostics.rendered(id),
});
for (const item of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
  item.onclick = () => {
    scene.cancelGesture();
    hint('');
    choose(item.dataset.tool as Tool);
  };
}
button('next').onclick = () => {
  scene.layers.next();
  choose(tool);
};
button('unlock').onclick = () => {
  scene.layers.clear();
  choose('grab');
};
for (const op of ['unfold', 'flip', 'press'] as const) {
  button(op).onclick = () => {
    if (current?.bench.held || button(op).hidden) return;
    scene.cancelGesture();
    hint('');
    send({ type: 'commit', op: { op } });
  };
}
button('release').onclick = () => {
  scene.cancelGesture();
  send({ type: 'commit', op: { op: 'settle' } });
};
input('lift').onchange = () => {
  scene.lift = input('lift').checked;
};
input('keep').onchange = () => {
  scene.keep = input('keep').checked;
};
input('mountain').onchange = () => choose(tool);
for (const type of ['undo', 'redo'] as const)
  button(type).onclick = () => {
    scene.cancelGesture();
    hint('');
    send({ type });
  };
function blank(paper: Stock) {
  scene.cancelGesture();
  scene.layers.clear();
  send({ type: 'commit', op: { op: 'bench', paper } });
}
button('new').onclick = () => blank(current?.bench.paper ?? 'square');
for (const p of ['square', 'a4'] as const)
  button(p).onclick = () => {
    if (p !== current?.bench.paper) blank(p);
  };
button('reset').onclick = () => scene.resetCamera();
button('wire').onclick = () => {
  const v = button('wire').getAttribute('aria-pressed') !== 'true';
  button('wire').setAttribute('aria-pressed', String(v));
  scene.setWireframe(v);
};
for (const [control, id] of [
  ['metrics', 'diagnostics'],
  ['help', 'instructions'],
] as const)
  button(control).onclick = () => {
    const panel = element(id);
    panel.hidden = !panel.hidden;
    button(control).setAttribute('aria-expanded', String(!panel.hidden));
  };
button('save').onclick = () =>
  client.afterEdits(() => {
    if (!doc) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type: 'application/json' }));
    a.download = 'paper.origami.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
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
    const document = JSON.parse(await file.text()) as FoldDocument;
    scene.cancelGesture();
    scene.layers.clear();
    send({ type: 'load', document });
  } catch {
    hint('Choose an OrigamiSim JSON document.');
  }
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    element('instructions').hidden = true;
    element('diagnostics').hidden = true;
    hint('');
    if (!scene.cancelGesture() && !current?.bench.held) {
      scene.layers.clear();
      choose('grab');
    }
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      button(e.shiftKey ? 'redo' : 'undo').click();
    }
    return;
  }
  if (e.altKey || e.repeat) return;
  const id = (
    {
      g: 'grab',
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
    scene.dispose();
    client.dispose();
  }
});
