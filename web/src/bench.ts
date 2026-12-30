import type { Bench, Op, UV } from './protocol';
import type { PaperScene } from './scene';

const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
const tools = ['valley', 'mountain', 'clamp', 'point', 'pull', 'layer'] as const;
type Tool = (typeof tools)[number];

const guides = ['sheet', 'through', 'align'] as const;
type Guide = (typeof guides)[number];
const tip: Record<Tool, string> = {
  layer: 'Click a stack to select its front layer',
  valley: 'Draw a valley between two edges',
  mountain: 'Draw a mountain between two edges',
  clamp: 'Click inside the panel you want to keep still',
  point: 'Click the paper to pin a point',
  pull: 'Drag the paper · scroll while held to lift',
};
const instructions: Record<Tool, string> = {
  layer: 'Click a stack. Use Next to reach an inner layer, or × to release the selection.',
  valley: 'Drag from one paper edge to another. Blue creases fold toward you.',
  mountain: 'Drag across the sheet. Red creases fold away from you.',
  clamp: 'Pick a region between creases. Click its gold marker to release it.',
  point: 'Fix a single node. The paper can still turn around it.',
  pull: 'Pull any free area or green dot. Let go, then grab a different spot.',
};

/** A tool remembers the intended kind of the next stroke, never the shape of the fold. */
export class FreeTools {
  private guide: Guide = 'sheet';
  private tool: Tool = 'valley';
  private state: Bench | null = null;
  private online = false;
  private lift = document.getElementById('liftGrip') as HTMLInputElement;

  /** Bind the generic scoring, clamping and pressure tools once. */
  constructor(
    private scene: PaperScene,
    private commit: (op: Op) => void,
  ) {
    const layers = scene.layers;
    for (const guide of guides)
      el(`guide-${guide}`).onclick = () => {
        layers.reset();
        this.guide = guide;
        this.sync(this.state, this.online);
      };
    el('nextLayer').onclick = () => {
      layers.next();
      this.sync(this.state, this.online);
    };
    el('clearLayer').onclick = () => {
      layers.clear();
      this.sync(this.state, this.online);
    };
    el('unanchor').onclick = () => {
      const a = this.state?.anchors.at(-1);
      if (a) this.commit({ op: 'anchor', at: a.at, panel: a.panel });
    };
    this.lift.onchange = () => this.sync(this.state, this.online);
    for (const tool of tools) el(`free-${tool}`).onclick = () => this.choose(tool);
    el('applyPressure').onclick = () => this.commit({ op: 'press' });
    el('settlePaper').onclick = () => this.commit({ op: 'settle' });
  }
  /** Switch to a material tool without changing the camera orientation. */
  choose(tool: Tool) {
    if (!this.state || el(`free-${tool}`).disabled) return;
    this.scene.leavePan();
    this.scene.layers.reset();
    this.tool = tool;
    this.sync(this.state, this.online);
  }
  /** Clicking an existing marker toggles the original restraint even after switching tools. */
  anchor(at: UV, index: number) {
    const old = this.state?.anchors[index];
    this.commit({ op: 'anchor', at, panel: old?.panel ?? this.tool === 'clamp' });
  }
  /** Record only the two snapped material positions and their polarity. */
  score(a: UV, b: UV) {
    if (this.tool === 'valley' || this.tool === 'mountain')
      this.commit({ op: 'score', a, b, kind: this.tool });
  }
  /** Update the pressure readout for frames that do not change history. */
  report(state: Bench) {
    el('contactCount').textContent = state.contacts ? `${state.contacts} pairs` : 'No contact';
    el('contactCount').classList.toggle('touching', state.contacts > 0);
  }
  /** Restore the tool state from the most recent committed prefix. */
  sync(state: Bench | null, online: boolean) {
    const old = this.state;
    this.state = state;
    this.online = online;
    document.body.classList.toggle('on-bench', !!state);
    el('bench').hidden = !state;
    el('freeTitle').textContent = state ? 'New sheet' : 'Free fold';
    this.scene.freeFold(state?.scores ?? null, state?.fixed ?? [], this.lift.checked);
    const layers = this.scene.layers;
    el('free-layer').hidden = !state;
    el('nextLayer').hidden = el('clearLayer').hidden = true;
    if (!state) {
      layers.configurePanels(null);
      layers.configure(null, false);
      return;
    }
    el('unanchor').hidden = !state.anchors.length;
    el('unanchor').textContent = state.anchors.at(-1)?.panel ? 'Unclamp' : 'Unpin';
    el('unanchor').disabled = !online;
    const changed = old !== state;
    const start = !state.local && !state.moved && !state.anchors.length && state.scores.length < 6;
    if (!old || (!state.scores.length && old.scores.length) || (!old.moved && state.moved)) {
      this.tool = start ? 'valley' : 'pull';
      this.guide = 'sheet';
    }
    if (changed && state.anchors.length !== old?.anchors.length && state.anchors.length)
      this.tool = 'pull';
    if (changed && start && old && (old.moved || old.anchors.length || old.local))
      this.tool = 'valley';
    if (changed && state.local && state.scores.length !== old?.scores.length) this.tool = 'pull';
    if (changed && state.scores.length >= 16) this.tool = 'pull';
    for (const tool of tools) {
      const btn = el(`free-${tool}`);
      btn.disabled =
        !online ||
        ((tool === 'valley' || tool === 'mountain') && state.scores.length >= 16) ||
        (tool === 'clamp' && !state.scores.length);
      btn.setAttribute('aria-pressed', String(this.tool === tool));
    }
    const drawing = this.tool === 'valley' || this.tool === 'mountain';
    const choosing = this.tool === 'layer';
    layers.configurePanels(state);
    const whole = start && layers.locked === undefined;
    const guide = this.guide === 'sheet' && !whole ? 'through' : this.guide;
    layers.configure(
      choosing ? 'pick' : drawing && guide !== 'sheet' ? guide : null,
      this.tool === 'mountain',
    );
    const { count, index } = layers.selection;
    el('nextLayer').hidden = el('clearLayer').hidden = count === 0;
    el('nextLayer').textContent = `${(count > 1 ? 'Next ' : 'Layer ') + (index + 1)} / ${count}`;
    el('nextLayer').disabled = count < 2;
    el('guides').hidden = !drawing;
    el('guide-sheet').hidden = !whole;
    for (const id of guides) el(`guide-${id}`).setAttribute('aria-pressed', String(id === guide));
    this.scene.setDrawMode(drawing);
    this.scene.setBendMode(!drawing && !choosing);
    this.scene.tools(
      state.anchors.map((a) => a.at),
      this.tool === 'clamp' || this.tool === 'point',
      null,
      false,
      this.tool === 'clamp',
    );
    let title = tip[this.tool],
      help = instructions[this.tool];
    if (drawing && guide === 'through') {
      title = 'Drag through two points on one layer';
      help =
        'Start anywhere. Snap to a corner or midpoint. The crease stops at this panel’s edges.';
    } else if (drawing && guide === 'align') {
      title = 'Choose two edges on one layer';
      help = 'Click two sides. The crease aligns them in a flat fold. Pull the paper to fold it.';
    } else if (count && this.tool === 'pull') {
      title = 'Drag this layer · scroll while held to lift';
      help =
        'Only the highlighted layer can be grabbed. Choose Valley or Mountain to add a crease.';
    } else if (state.moved && this.tool === 'pull') {
      help = 'Use Pick layer to lift one flap. Choose Valley or Mountain to draw on it.';
    }
    el('tip').textContent = online ? title : 'Reconnecting to Julia…';
    el('guideText').textContent = help;
    el('adjust').hidden = true;
    el('scoreCount').textContent =
      `${state.scores.length} crease${state.scores.length === 1 ? '' : 's'}`;
    el('applyPressure').disabled = el('settlePaper').disabled = !online || !state.moved;
    this.report(state);
  }
}
