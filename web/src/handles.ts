import * as THREE from 'three';
import type { PaperCamera } from './camera';
import { HEIGHT, nearestVertex, WIDTH } from './geometry';
import { STROKES, screenAxis } from './handfold';
import { markerMaterial, type Sheet } from './paper';
import type { Anchor, Mesh, UV } from './protocol';
import type { Score } from './scoring';

function segment(color: number, dashed: boolean) {
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, dashSize: 0.005, gapSize: 0.003 })
    : new THREE.LineBasicMaterial({ color });
  material.depthTest = false;
  material.depthWrite = false;
  material.transparent = true;
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    material,
  );
  line.renderOrder = 3;
  return line;
}

function endpoints(line: THREE.Line, a: THREE.Vector3, b: THREE.Vector3) {
  const p = line.geometry.getAttribute('position');
  p.setXYZ(0, a.x, a.y, a.z);
  p.setXYZ(1, b.x, b.y, b.z);
  p.needsUpdate = true;
  line.frustumCulled = false;
  line.visible = true;
}

/** Additional material-space handles. Only visible handles participate in picking. */
export class PaperHandles {
  private pins = Array.from(
    { length: 8 },
    () => new THREE.Sprite(markerMaterial(false, '#d48113')),
  );
  private wings = [-1, 1, 0].map((side) => ({
    side,
    sprite: new THREE.Sprite(markerMaterial(true, '#2059dd')),
    axis: null as THREE.Vector2 | null,
  }));
  private ends = [new THREE.Sprite(markerMaterial(false)), new THREE.Sprite(markerMaterial(false))];
  private target = new THREE.Sprite(markerMaterial(false, '#0e9775'));
  private guide = segment(0x537bdc, true);
  private force = segment(0x0b9173, false);
  private grabs = Array.from({ length: 16 }, () => ({
    sprite: new THREE.Sprite(markerMaterial(false, '#137968')),
    at: [0, 0] as UV,
  }));
  private sprites = [
    ...this.pins,
    ...this.grabs.map((g) => g.sprite),
    ...this.ends,
    ...this.wings.map((w) => w.sprite),
    this.target,
  ];
  constructor(
    scene: THREE.Scene,
    private readonly camera: PaperCamera,
    private readonly sheet: Sheet,
  ) {
    for (const s of this.sprites) s.renderOrder = 5;
    scene.add(...this.sprites, this.guide, this.force);
  }
  private show(s: THREE.Sprite, p: THREE.Vector3, size: number) {
    s.visible = true;
    s.position.copy(p);
    s.scale.setScalar(size / this.camera.scaleAt(p));
  }
  /** Hide the overlays at the start of each redraw. */
  clear() {
    for (const s of this.sprites) s.visible = false;
    this.guide.visible = this.force.visible = false;
  }
  /** Highlight only the next suggested stroke. Other valid lines remain available. */
  suggest(mask: number) {
    const next = STROKES.find((_, i) => !(mask & (1 << i)));
    if (!next) return;
    const a = new THREE.Vector3(...next[0], 0),
      b = new THREE.Vector3(...next[1], 0);
    endpoints(this.guide, a, b);
    this.guide.computeLineDistances();
    this.ends.forEach((s, i) => {
      this.show(s, i === 0 ? a : b, 19);
    });
  }
  /** Return the world point attached to a material sample. */
  point(mesh: Mesh, at: UV) {
    return new THREE.Vector3().fromArray(mesh.positions, 3 * nearestVertex(mesh.uvs, at));
  }
  /** Render the real pinned vertices, plus an optional line to the spring target. */
  supports(mesh: Mesh, pins: UV[], at: UV | null, target?: THREE.Vector3) {
    pins.forEach((uv, i) => {
      const p = this.point(mesh, uv),
        s = this.pins[i];
      if (s && this.camera.sees(p, this.sheet)) this.show(s, p, 19);
    });
    if (at && target) {
      const p = this.point(mesh, at);
      this.show(this.target, target, 12);
      endpoints(this.force, p, target);
    }
  }
  /** Find a visible support marker near the pointer. */
  pinAt(ray: THREE.Ray) {
    return this.pins.findIndex(
      (s) => s.visible && ray.distanceToPoint(s.position) < 13 / this.camera.scaleAt(s.position),
    );
  }
  /** Snap pointer presses near visible edge landmarks to the same material
   * node on every mesh update. A grab still acts on a single node. */
  boundaryGrips(mesh: Mesh, scores: readonly Score[], fixed: readonly Anchor[]) {
    const anchors: UV[] = [
      ...scores.flatMap((s) => [s.a, s.b]),
      [WIDTH / 2, HEIGHT],
      [WIDTH / 2, 0],
      [0, HEIGHT / 2],
      [WIDTH, HEIGHT / 2],
    ];
    const used = new Set<number>();
    anchors.forEach((at, i) => {
      const g = this.grabs[i],
        v = nearestVertex(mesh.uvs, at);
      if (!g || used.has(v)) return;
      const uv: UV = [mesh.uvs[2 * v] ?? 0, mesh.uvs[2 * v + 1] ?? 0];
      const side = (p: UV, s: Score) =>
        (p[0] - s.a[0]) * (s.b[1] - s.a[1]) - (p[1] - s.a[1]) * (s.b[0] - s.a[0]);
      if (
        fixed.some((a) =>
          a.panel
            ? scores.every((s) => side(uv, s) * side(a.at, s) >= -1e-9)
            : nearestVertex(mesh.uvs, a.at) === v,
        )
      )
        return;
      used.add(v);
      const p = this.point(mesh, at);
      if (!this.camera.sees(p, this.sheet)) return;
      g.at = at;
      this.show(g.sprite, p, 12);
    });
  }
  /** Resolve an edge pick in the active lens. Occluded handles are hidden. */
  gripAt(ray: THREE.Ray) {
    let hit: UV | null = null,
      best = 12;
    for (const g of this.grabs) {
      if (!g.sprite.visible) continue;
      const p = g.sprite.position,
        d = ray.distanceToPoint(p) * this.camera.scaleAt(p);
      if (d < best) {
        best = d;
        hit = g.at;
      }
    }
    return hit;
  }
  /** Show the outer wing tips and midpoint of the top edge on the deformed mesh. */
  tuck(mesh: Mesh, width: number, height: number) {
    for (const w of this.wings) {
      const { side, sprite } = w;
      const uv: UV = side === 0 ? [0.105, 0.297] : [side === 1 ? 0.21 : 0, 0.192];
      const p = this.point(mesh, uv);
      const end =
        side === 0 ? new THREE.Vector3(0.105, 0.087, 0) : new THREE.Vector3(0.105, 0.192, 0);
      w.axis = screenAxis(new THREE.Vector3(...uv, 0), end, this.camera.active, width, height);
      if (!w.axis || !this.camera.sees(p, this.sheet)) continue;
      this.show(sprite, p, 32);
      sprite.material.rotation = Math.atan2(-w.axis.x, -w.axis.y);
    }
  }
  /** A point on a moving flap can drive the same mechanism as its outer handle. */
  panelAt(uv: UV, width: number, height: number) {
    const x = uv[0] - 0.105,
      y = uv[1] - 0.192;
    if (y <= -Math.abs(x)) return null;
    const wing = y < Math.abs(x);
    const distance = wing ? Math.sign(x) * (Math.abs(x) - Math.abs(y)) : 0;
    const end = wing
      ? new THREE.Vector3(uv[0] - distance, uv[1], 0)
      : new THREE.Vector3(uv[0], 0.192 - y, 0);
    const axis = screenAxis(new THREE.Vector3(...uv, 0), end, this.camera.active, width, height);
    return axis ? { axis, wing } : null;
  }
  /** Frozen screen axis for a squeeze gesture, shared by preview and commit. */
  tuckAt(ray: THREE.Ray) {
    const grip = this.wings.find(
      (w) =>
        w.sprite.visible &&
        w.axis &&
        ray.distanceToPoint(w.sprite.position) < 17 / this.camera.scaleAt(w.sprite.position),
    );
    return grip?.axis ? { axis: grip.axis.clone(), wing: grip.side !== 0 } : null;
  }
  /** Release all per-overlay resources. */
  dispose() {
    for (const s of this.sprites) {
      s.material.map?.dispose();
      s.material.dispose();
    }
    for (const line of [this.guide, this.force]) {
      line.geometry.dispose();
      line.material.dispose();
    }
  }
}
