import { BufferGeometry, Line, LineBasicMaterial, type Ray, type Scene, Vector3 } from 'three';
import { element } from './bench';
import { creaseVertices } from './geometry';
import { contains } from './layer-pick';
import type { Command, CreaseRun, Mesh, UV } from './protocol';

const same = (a: CreaseRun, b: CreaseRun) =>
  a.a.every((v, i) => v === b.a[i]) && a.b.every((v, i) => v === b.b[i]);
const limit = (d: number) => Math.min(175, Math.max(-175, d));
const degrees = (x: number) => Math.round((x * 180) / Math.PI);

/** Rank material runs by pointer miss and depth. A layer lock limits both endpoints. */
export function creaseHits(
  mesh: Mesh,
  runs: CreaseRun[],
  ray: Ray,
  tolerance: number,
  panel?: UV[],
) {
  const hits: { run: CreaseRun; d: number; z: number }[] = [];
  const start = new Vector3(),
    end = new Vector3(),
    nearest = new Vector3();
  for (const run of runs) {
    if (panel && (!contains(panel, run.a) || !contains(panel, run.b))) continue;
    const ids = creaseVertices(mesh.uvs, run);
    let d = Infinity,
      z = Infinity;
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1],
        b = ids[i];
      if (a === undefined || b === undefined) continue;
      start.fromArray(mesh.positions, 3 * a);
      end.fromArray(mesh.positions, 3 * b);
      const dist = ray.distanceSqToSegment(start, end, undefined, nearest);
      if (dist < d) {
        d = dist;
        z = nearest.distanceTo(ray.origin);
      }
    }
    if (d <= tolerance * tolerance) hits.push({ run, d, z });
  }
  // Treat subpixel differences as a tie on stacked creases.
  return hits
    .sort(
      (a, b) =>
        Math.round((8 * Math.sqrt(a.d)) / tolerance) -
          Math.round((8 * Math.sqrt(b.d)) / tolerance) || a.z - b.z,
    )
    .map((h) => h.run);
}

/** A burst of wheel samples previews one material operation, then commits once. */
export class AngleControl {
  private enabled = false;
  private selected: CreaseRun | null = null;
  private choices: CreaseRun[] = [];
  private goal = 0;
  private timer: number | undefined;
  private mesh: Mesh | null = null;
  private runs: CreaseRun[] = [];
  private line = new Line(
    new BufferGeometry(),
    new LineBasicMaterial({
      color: 0x00a487,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    }),
  );
  private box = element('turn');
  private input = element<HTMLInputElement>('degrees');
  private actual = element('actual');
  private cycle = element<HTMLButtonElement>('cycle');
  /** Connect the contextual angle controls to the current canvas. */
  constructor(
    world: Scene,
    private send: (command: Command) => void,
    private redraw: () => void,
  ) {
    this.line.visible = false;
    this.line.renderOrder = 500;
    world.add(this.line);
    this.cycle.onclick = () => {
      const i = this.choices.findIndex((c) => this.selected && same(c, this.selected));
      this.flush();
      const next = this.choices[(i + 1) % this.choices.length];
      this.select(next ? (this.runs.find((c) => same(c, next)) ?? null) : null);
    };
    this.input.onchange = () => this.set(this.input.valueAsNumber);
    this.input.onkeydown = (event) => {
      if (event.key === 'Enter') this.input.blur();
    };
    this.input.onwheel = (e) => {
      e.preventDefault();
      this.scroll(e.deltaY, e.shiftKey);
      this.input.value = String(Math.round(this.goal));
    };
    element('reverse').onclick = () => this.set(-this.goal);
    element('zero').onclick = () => this.set(0);
    element('endTurn').onclick = () => {
      this.flush();
      this.select(null);
    };
  }
  /** Keep the same UV run selected when positions change. */
  update(mesh: Mesh, runs: CreaseRun[], preview: boolean) {
    this.mesh = mesh;
    this.runs = runs;
    if (!this.enabled || !this.selected) return;
    const old = this.selected;
    this.selected = runs.find((c) => same(c, old)) ?? null;
    if (!this.selected) {
      this.reset();
      return;
    }
    if (!preview && this.timer === undefined) this.goal = limit(degrees(this.selected.rest));
    this.paint(this.selected);
    this.describe();
  }
  /** Preserve ordinary canvas zoom whenever no crease is selected. */
  enable(on: boolean) {
    if (!on) this.reset();
    this.enabled = on;
  }
  private paint(run: CreaseRun | null) {
    this.line.visible = !!run;
    if (run && this.mesh) {
      const mesh = this.mesh;
      const pts = creaseVertices(mesh.uvs, run).map((i) =>
        new Vector3().fromArray(mesh.positions, 3 * i),
      );
      if (this.line.geometry.getAttribute('position')?.count !== pts.length) {
        this.line.geometry.dispose();
        this.line.geometry = new BufferGeometry();
      }
      this.line.geometry.setFromPoints(pts);
      this.line.geometry.computeBoundingSphere();
    }
    this.redraw();
  }
  private describe() {
    const c = this.selected;
    this.box.hidden = !c;
    if (!c) return;
    this.cycle.hidden = this.choices.length < 2;
    if (document.activeElement !== this.input) this.input.value = String(Math.round(this.goal));
    const measured = degrees(c.angle);
    this.actual.textContent = `${measured < 0 ? 'Mountain' : measured > 0 ? 'Valley' : 'Flat'} · ${measured}°`;
    this.actual.title = 'Measured angle on the sheet. The input sets the target.';
  }
  private select(c: CreaseRun | null) {
    this.selected = c;
    if (c) this.goal = limit(degrees(c.rest));
    this.paint(c);
    this.describe();
  }
  /** Pick a run or leave the background free for orbiting. */
  pick(ray: Ray, tol: number, panel?: UV[]) {
    if (!this.mesh) return false;
    this.flush();
    this.choices = creaseHits(this.mesh, this.runs, ray, tol, panel);
    this.select(this.choices[0] ?? null);
    return !!this.selected;
  }
  /** Highlight a candidate until the pointer commits a selection. */
  hover(ray: Ray, tol: number, panel?: UV[]) {
    if (!this.selected && this.mesh)
      this.paint(creaseHits(this.mesh, this.runs, ray, tol, panel)[0] ?? null);
  }
  private set(value: number) {
    if (!this.selected || !Number.isFinite(value)) {
      this.input.value = String(Math.round(this.goal));
      return;
    }
    this.goal = limit(value);
    this.input.value = String(Math.round(this.goal));
    this.describe();
    this.transmit(false);
  }
  private transmit(preview: boolean) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.selected) return;
    const { a, b } = this.selected;
    const op = { op: 'angle' as const, stack: true, a, b, angle: (this.goal * Math.PI) / 180 };
    this.send(preview ? { type: 'preview', op } : { type: 'commit', op });
    if (preview) this.timer = window.setTimeout(() => this.flush(), 190);
  }
  /** Use Shift for finer control. Keep trackpad deltas until the end of a burst. */
  scroll(delta: number, fine: boolean) {
    if (!this.selected) return false;
    const next = limit(this.goal - delta * (fine ? 0.01 : 0.1));
    if (next === this.goal) return true;
    this.goal = next;
    this.describe();
    this.transmit(true);
    return true;
  }
  /** Save the final target before a document read. */
  flush() {
    if (this.timer !== undefined) this.transmit(false);
  }
  /** Discard any pending preview and report whether it consumed an undo. */
  reset() {
    const pending = this.timer !== undefined;
    if (pending) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.send({ type: 'cancel' });
    }
    this.choices = [];
    this.select(null);
    return pending;
  }
  /** Detach renderer resources and pending wheel callbacks. */
  dispose() {
    clearTimeout(this.timer);
    this.line.removeFromParent();
    this.line.geometry.dispose();
    this.line.material.dispose();
  }
}
