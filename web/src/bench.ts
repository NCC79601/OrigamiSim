import type { Bench, Op, UV } from './protocol';
import type { PaperScene } from './scene';

const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
const tools = ['valley', 'mountain', 'clamp', 'point', 'pull'] as const;
type Tool = (typeof tools)[number];

const tip: Record<Tool, string> = {
  valley: 'Draw a valley between two edges',
  mountain: 'Draw a mountain between two edges',
  clamp: 'Click inside the panel you want to keep still',
  point: 'Click the paper to pin a point',
  pull: 'Drag the paper · scroll while held to lift',
};
const instructions: Record<Tool, string> = {
  valley: 'Drag from one paper edge to another. Blue creases fold toward you.',
  mountain: 'Drag across the sheet. Red creases fold away from you.',
  clamp: 'Pick a region between creases. Click its gold marker to release it.',
  point: 'Fix a single node. The paper can still turn around it.',
  pull: 'Pull any free area or green dot. Let go, then grab a different spot.',
};

/** A tool remembers the intended kind of the next stroke, never the shape of the fold. */
export class FreeTools {
  private tool: Tool = 'valley';
  private state: Bench | null = null;
  private online = false;
  private lift = document.getElementById('liftGrip') as HTMLInputElement;

  /** Bind the generic scoring, clamping and pressure tools once. */
  constructor(
    private scene: PaperScene,
    private commit: (op: Op) => void,
  ) {
    this.lift.onchange = () => this.sync(this.state, this.online);
    for (const tool of tools) el(`free-${tool}`).onclick = () => this.choose(tool);
    el('applyPressure').onclick = () => this.commit({ op: 'press' });
    el('settlePaper').onclick = () => this.commit({ op: 'settle' });
  }
  /** Switch to a material tool without changing the camera orientation. */
  choose(tool: Tool) {
    if (!this.state || el(`free-${tool}`).disabled) return;
    this.scene.leavePan();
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
    this.scene.freeFold(state?.scores ?? null, state?.anchors ?? [], this.lift.checked);
    if (!state) return;
    const start = !state.moved && !state.anchors.length;
    if (!old || (!state.scores.length && old.scores.length) || (!old?.moved && state.moved))
      this.tool = start ? 'valley' : 'pull';
    if (state.anchors.length !== old?.anchors.length && state.anchors.length) this.tool = 'pull';
    if (!start && (this.tool === 'mountain' || this.tool === 'valley')) this.tool = 'pull';
    if (start && old && (old.moved || old.anchors.length)) this.tool = 'valley';
    for (const tool of tools) {
      const btn = el(`free-${tool}`);
      btn.disabled =
        !online ||
        ((tool === 'valley' || tool === 'mountain') && (!start || state.scores.length >= 6)) ||
        (tool === 'clamp' && !state.scores.length);
      btn.setAttribute('aria-pressed', String(this.tool === tool));
    }
    const drawing = this.tool === 'valley' || this.tool === 'mountain';
    this.scene.setDrawMode(drawing);
    this.scene.setBendMode(!drawing);
    this.scene.tools(
      state.anchors.map((a) => a.at),
      this.tool === 'clamp' || this.tool === 'point',
      null,
      false,
    );
    el('tip').textContent = online ? tip[this.tool] : 'Reconnecting to Julia…';
    el('guideText').textContent = instructions[this.tool];
    el('adjust').hidden = true;
    el('scoreCount').textContent =
      `${state.scores.length} crease${state.scores.length === 1 ? '' : 's'}`;
    el('applyPressure').disabled = el('settlePaper').disabled = !online || !state.moved;
    this.report(state);
  }
}
