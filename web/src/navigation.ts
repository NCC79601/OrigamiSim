import './navigation.css';
import { Box, createElement, Move, Square } from 'lucide';
import { Quaternion, Vector3 } from 'three';
import type { AxisView, PaperCamera } from './camera';

const svgNS = 'http://www.w3.org/2000/svg';
const views: [AxisView, string, number, number][] = [
  ['front', '+Z', 2, 1],
  ['back', '−Z', 2, -1],
  ['right', '+X', 0, 1],
  ['left', '−X', 0, -1],
  ['top', '+Y', 1, 1],
  ['bottom', '−Y', 1, -1],
];

function button(id: string, label: string) {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.className = 'btn btn-light';
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

// Only the facing half of a convex cube is visible. A parallel projection
// keeps the compass independent of the scene's zoom and perspective.
function cubeFace(axis: number, sign: number, text: string) {
  const group = document.createElementNS(svgNS, 'g');
  const polygon = document.createElementNS(svgNS, 'polygon');
  const label = document.createElementNS(svgNS, 'text');
  label.textContent = text;
  group.append(polygon, label);
  group.setAttribute('class', `axis-${axis}`);
  const normal = new Vector3().setComponent(axis, sign);
  const corners = [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([x, y]) =>
    normal
      .clone()
      .setComponent((axis + 1) % 3, x ?? 0)
      .setComponent((axis + 2) % 3, y ?? 0),
  );
  const p = new Vector3();
  return {
    group,
    draw(inverse: Quaternion) {
      p.copy(normal).applyQuaternion(inverse);
      const z = p.z;
      group.style.display = z > 0 ? '' : 'none';
      if (z <= 0) return;
      label.setAttribute('x', String(15 * p.x));
      label.setAttribute('y', String(-15 * p.y));
      label.setAttribute('visibility', z > 0.54 ? 'visible' : 'hidden');
      polygon.setAttribute(
        'points',
        corners
          .map((c) => {
            p.copy(c).applyQuaternion(inverse);
            return `${15 * p.x},${-15 * p.y}`;
          })
          .join(' '),
      );
    },
  };
}

/** A compact world-axis compass and camera controls local to the paper stage. */
export class ViewNavigation {
  private readonly root: HTMLElement;
  private readonly compass = button('view-orientation', 'Choose view');
  private readonly faces = views.map(([, label, axis, sign]) => cubeFace(axis, sign, label));
  private readonly last = new Quaternion(0, 0, 0, 0);
  private readonly panel = document.createElement('div');
  private readonly projection = button('projection', 'Perspective projection');
  private readonly pan = button('pan', 'Pan view');
  private readonly events = new AbortController();
  private panEnabled = false;

  /** Mount a self-contained view toolbar. Call changed after each local action. */
  constructor(
    stage: HTMLElement,
    private readonly camera: PaperCamera,
    private readonly changed: () => void,
  ) {
    const nav = stage.querySelector<HTMLElement>('#view-navigation');
    if (!nav) throw Error('Missing view navigation');
    this.root = nav;
    const cube = document.createElementNS(svgNS, 'svg');
    cube.setAttribute('viewBox', '-26 -26 52 52');
    cube.setAttribute('aria-hidden', 'true');
    cube.append(...this.faces.map((face) => face.group));
    this.compass.append(cube);
    this.compass.setAttribute('aria-controls', 'view-presets');
    this.compass.onclick = () => this.open(this.panel.hidden);
    this.panel.id = 'view-presets';
    this.panel.className = 'card shadow p-1';
    this.panel.setAttribute('role', 'group');
    this.panel.setAttribute('aria-label', 'World views');
    this.open(false);
    for (const [view, label, axis] of views) {
      const name = view.charAt(0).toUpperCase() + view.slice(1);
      const b = button(`view-${view}`, `${name} view`);
      b.dataset.view = view;
      const badge = document.createElement('span');
      badge.className = `badge axis-${axis}`;
      badge.textContent = label;
      b.append(badge, name);
      b.onclick = () => {
        this.camera.align(view);
        this.setPan(false);
        this.open(false);
        this.compass.focus({ preventScroll: true });
        this.changed();
      };
      this.panel.append(b);
    }
    this.projection.onclick = () => {
      this.camera.setPerspective(!this.camera.perspective);
      this.open(false);
      this.changed();
    };
    this.pan.append(createElement(Move));
    this.pan.title = 'Pan view · Shift-drag anywhere on the canvas';
    this.setPan(false);
    this.pan.onclick = () => {
      this.setPan(!this.panning);
      this.open(false);
      this.changed();
    };
    this.root.prepend(this.compass, this.panel, this.projection, this.pan);
    const options = { signal: this.events.signal };
    const dismiss = (e: Event) => {
      if (e.target instanceof Node && !this.root.contains(e.target)) this.open(false);
    };
    document.addEventListener('pointerdown', dismiss, options);
    document.addEventListener('focusin', dismiss, options);
    this.root.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && !this.panel.hidden) {
          this.open(false);
          this.compass.focus({ preventScroll: true });
          e.stopPropagation();
        }
      },
      options,
    );
    this.update();
  }

  /** Whether primary drags should pan instead of manipulating the sheet. */
  get panning() {
    return this.panEnabled;
  }

  /** Switch the persistent pan tool, leaving modifier-key panning independent. */
  setPan(on: boolean) {
    this.panEnabled = on;
    this.pan.setAttribute('aria-pressed', String(on));
  }

  private open(on: boolean) {
    this.panel.hidden = !on;
    this.compass.setAttribute('aria-expanded', String(on));
  }

  /** Refresh the compass and lens label after any camera change. */
  update() {
    if (!this.camera.quaternion.equals(this.last)) {
      this.last.copy(this.camera.quaternion);
      const inverse = this.last.clone().invert();
      for (const face of this.faces) face.draw(inverse);
    }
    const mode = this.camera.perspective;
    if (this.projection.getAttribute('aria-pressed') === String(mode)) return;
    this.projection.setAttribute('aria-pressed', String(mode));
    const caption = document.createElement('span');
    caption.textContent = mode ? 'Perspective' : 'Parallel';
    this.projection.title = mode
      ? 'Switch to parallel projection'
      : 'Switch to perspective projection';
    this.projection.replaceChildren(createElement(mode ? Box : Square), caption);
  }

  /** Detach the controls and document-level dismissal listeners. */
  dispose() {
    this.events.abort();
    for (const node of [this.compass, this.panel, this.projection, this.pan]) node.remove();
  }
}
