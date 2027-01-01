import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { PaperCamera } from './camera';
import { nearestVertex } from './geometry';
import { MAX_FINGERS, type PinchPlan } from './hand-plan';
import { LayerPick } from './layer-pick';
import { markerMaterial } from './paper';
import type { Bench, Mesh, UV } from './protocol';
import { SupportMarks } from './supports';

/** Visual distinction between the gripped side and the destination. */
export type Role = 'grip' | 'target';

function line(role: Role | 'force') {
  const material = new LineMaterial({
    color: role === 'target' ? 0x255de5 : 0x087b69,
    linewidth: role === 'force' ? 1.5 : 3.5,
    dashed: role === 'target',
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const stroke = new Line2(new LineGeometry(), material);
  stroke.name = role;
  stroke.renderOrder = role === 'target' ? 5 : 4;
  stroke.visible = false;
  stroke.frustumCulled = false;
  return stroke;
}

// Reuse GPU buffers while edge samples move. A different subdivision or
// a world-space segment can change the number of segments.
function draw(stroke: Line2, points: THREE.Vector3[], scale: number) {
  const count = points.length - 1;
  stroke.visible = count > 0 && !(count === 1 && points[1] && points[0]?.equals(points[1]));
  if (!stroke.visible) return;
  if (stroke.geometry.getAttribute('instanceStart')?.count !== count) {
    stroke.geometry.dispose();
    stroke.geometry = new LineGeometry();
    stroke.geometry.setPositions(points.flatMap((p) => p.toArray()));
    stroke.computeLineDistances();
  }
  const attrs = stroke.geometry.attributes;
  let distance = 0;
  for (let i = 0; i < count; i++) {
    const a = points[i],
      b = points[i + 1];
    if (!a || !b) continue;
    attrs.instanceStart?.setXYZ(i, a.x, a.y, a.z);
    attrs.instanceEnd?.setXYZ(i, b.x, b.y, b.z);
    attrs.instanceDistanceStart?.setX(i, distance);
    distance += a.distanceTo(b);
    attrs.instanceDistanceEnd?.setX(i, distance);
  }
  if (attrs.instanceStart) attrs.instanceStart.needsUpdate = true;
  if (attrs.instanceDistanceStart) attrs.instanceDistanceStart.needsUpdate = true;
  stroke.material.dashSize = 10 / scale;
  stroke.material.gapSize = 6 / scale;
}

// The material sheet always starts at (0,0). Recover the measured extents
// to sub-micrometre precision rather than passing Float32 overshoot to Julia.
function extent(mesh: Mesh): UV {
  let width = 0,
    height = 0;
  for (let i = 0; i < mesh.uvs.length; i += 2) {
    width = Math.max(width, mesh.uvs[i] ?? 0);
    height = Math.max(height, mesh.uvs[i + 1] ?? 0);
  }
  return [Math.round(width * 1e7) / 1e7, Math.round(height * 1e7) / 1e7];
}

/** Paper manipulation cues and persistent, depth-aware restraint markers. */
export class PaperHandles {
  private readonly marks: SupportMarks;
  private readonly target = new THREE.Sprite(markerMaterial(false, '#0e9775'));
  private readonly goals = new Map<number, { dot: THREE.Sprite; spring: Line2 }>();
  private readonly waypoints: THREE.Sprite[] = [];
  private shownWaypoints = 0;
  private readonly ridge: Line2[] = [];
  private readonly guides = { grip: line('grip'), target: line('target'), force: line('force') };
  private readonly material = markerMaterial(false, '#137968');
  private readonly grabs: { sprite: THREE.Sprite; at: UV }[] = [];
  private sampling: { mesh: Mesh; pick: LayerPick } | null = null;

  /** Attach the handles to a scene containing the opaque sheet. */
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: PaperCamera,
    private readonly sheet: THREE.Mesh,
  ) {
    this.marks = new SupportMarks(scene, camera, sheet);
    this.target.renderOrder = 7;
    this.target.visible = false;
    scene.add(this.target, ...Object.values(this.guides));
  }
  private show(s: THREE.Sprite, p: THREE.Vector3, size: number) {
    s.visible = true;
    s.position.copy(p);
    s.scale.setScalar(size / this.camera.scaleAt(p));
  }
  /** Hide the overlays at the start of each redraw. */
  clear() {
    for (const g of this.grabs) g.sprite.visible = false;
    this.target.visible = false;
    for (const { dot, spring } of this.goals.values()) dot.visible = spring.visible = false;
    for (const dot of this.waypoints) dot.visible = false;
    this.shownWaypoints = 0;
    for (const stroke of Object.values(this.guides)) stroke.visible = false;
    for (const stroke of this.ridge) stroke.visible = false;
    this.marks.clear();
  }
  /** Return the spring's nearest simulation node, in world space. */
  point(mesh: Mesh, at: UV) {
    return new THREE.Vector3().fromArray(mesh.positions, 3 * nearestVertex(mesh.uvs, at));
  }

  /** Locate a new fingertip on the actual hit triangle before the server
   * has inserted or reused a material node. */
  surfacePoint(mesh: Mesh, at: UV) {
    return this.path(mesh, at, at)[0] ?? this.point(mesh, at);
  }

  // Grip edges and panel-clamp locations are material samples, not nodes.
  private path(mesh: Mesh, a: UV, b: UV) {
    if (this.sampling?.mesh !== mesh && this.sampling?.pick.refit(mesh)) {
      this.sampling.mesh = mesh;
    }
    if (this.sampling?.mesh !== mesh) {
      const [w, h] = extent(mesh);
      this.sampling = {
        mesh,
        pick: new LayerPick(mesh, [
          [
            [0, 0],
            [w, 0],
            [w, h],
            [0, h],
          ],
        ]),
      };
    }
    return this.sampling.pick.path(0, a, b);
  }
  /** Show every constrained node, with hollow symbols below other layers. */
  showFixed(mesh: Mesh, fixed: readonly UV[], selected?: UV) {
    this.marks.highlight(selected);
    this.marks.show(false, fixed, (uv) => this.point(mesh, uv));
  }
  /** Place the larger anchor icons and optional grip spring on the moving sheet. */
  supports(
    mesh: Mesh,
    pins: readonly UV[],
    at: UV | null,
    target?: THREE.Vector3,
    contact?: THREE.Vector3,
  ) {
    this.marks.show(true, pins, (uv) => this.path(mesh, uv, uv)[0] ?? this.point(mesh, uv));
    if (at && target) {
      this.show(this.target, target, 12);
      draw(
        this.guides.force,
        [contact ?? this.point(mesh, at), target],
        this.camera.scaleAt(target),
      );
    }
  }
  /** Show a proposed joint displacement without moving the actual grip.
   * These sprites share the live spring marker's texture. */
  goal(index: number, contact: THREE.Vector3, target: THREE.Vector3, path?: THREE.Vector3[]) {
    let cue = this.goals.get(index);
    if (!cue) {
      const dot = new THREE.Sprite(this.target.material),
        spring = line('force');
      dot.renderOrder = 7;
      this.scene.add(dot, spring);
      cue = { dot, spring };
      this.goals.set(index, cue);
    }
    this.show(cue.dot, target, 13);
    draw(cue.spring, path ?? [contact, target], this.camera.scaleAt(target));
  }
  /** Reuse smaller markers for editable positions along the target path. */
  waypoint(point: THREE.Vector3) {
    let dot = this.waypoints[this.shownWaypoints++];
    if (!dot) {
      dot = new THREE.Sprite(this.target.material);
      dot.renderOrder = 6;
      this.scene.add(dot);
      this.waypoints.push(dot);
    }
    this.show(dot, point, 9);
  }
  /** Return the closest eligible simulation vertex in a seven-pixel disc.
   * A lock allows an explicitly chosen layer through the nearer surface. */
  snapVertex(mesh: Mesh, ray: THREE.Ray, allowed: (at: UV) => boolean, locked: boolean) {
    const p = new THREE.Vector3(),
      scratch = new THREE.Vector3();
    let best = 7,
      depth = Infinity,
      at: UV | null = null;
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      p.fromArray(mesh.positions, 3 * i);
      const d = this.camera.screenDistance(ray, p, scratch);
      if (d > best + 1e-6) continue;
      const z = p.distanceToSquared(ray.origin);
      if (Math.abs(d - best) <= 1e-6 && z >= depth) continue;
      const uv: UV = [mesh.uvs[2 * i] ?? 0, mesh.uvs[2 * i + 1] ?? 0];
      if (!allowed(uv) || (!locked && !this.camera.sees(p, this.sheet))) continue;
      at = uv;
      best = d;
      depth = z;
    }
    return at;
  }
  /** Pick a visible anchor in CSS pixels. Use the inner disc for release and the halo for hints. */
  pinAt(ray: THREE.Ray, radius = 13) {
    return this.marks.pinAt(ray, radius);
  }
  /** Hit an editable marker, including a hollow one, without picking a hidden paper face. */
  releaseAt(ray: THREE.Ray) {
    return this.marks.pinAt(ray, 7, true);
  }
  /** Dashes identify missing pressure. Reuse the same strokes across previews. */
  showRidge(mesh: Mesh, segments: NonNullable<Bench['ridge']>) {
    for (const [i, s] of segments.entries()) {
      let stroke = this.ridge[i];
      if (!stroke) {
        stroke = line('target');
        stroke.material.depthTest = true;
        stroke.material.polygonOffset = true;
        stroke.material.polygonOffsetUnits = -1;
        this.ridge.push(stroke);
        this.scene.add(stroke);
      }
      stroke.material.dashed = !s.pressed;
      stroke.material.color.setHex(s.pressed ? 0x087b69 : 0x255de5);
      const a = this.point(mesh, s.a),
        b = this.point(mesh, s.b);
      draw(stroke, [a, b], this.camera.scaleAt(a));
    }
  }
  /** Show a held edge or a dashed destination between world-space endpoints. */
  segment(role: Role, a: THREE.Vector3, b: THREE.Vector3) {
    draw(this.guides[role], [a, b], this.camera.scaleAt(a));
  }
  /** Project two sampling spans across layers, with the first pin as their common endpoint. */
  fan(centre: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
    draw(this.guides.target, [a, centre, b], this.camera.scaleAt(centre));
  }
  /** Follow a material edge through every bend of the deformed surface. */
  edge(mesh: Mesh, role: Role, a: UV, b: UV) {
    const path = this.path(mesh, a, b);
    draw(
      this.guides[role],
      path,
      path[0] ? this.camera.scaleAt(path[0]) : this.camera.pixelsPerMeter,
    );
  }

  /** Highlight unrestrained boundary and crease landmarks. An optional
   * hover ray restricts the hints to nearby points, null hides all hints.
   */
  boundaryGrips(
    mesh: Mesh,
    scores: readonly { a: UV; b: UV }[],
    fixed: readonly UV[],
    hover?: THREE.Ray | null,
  ) {
    for (const g of this.grabs) g.sprite.visible = false;
    if (hover === null) return;
    const [w, h] = extent(mesh);
    const anchors: UV[] = [
      ...scores.flatMap((s) => [s.a, s.b]),
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
      [w / 2, h],
      [w / 2, 0],
      [0, h / 2],
      [w, h / 2],
    ];
    const used = new Set<number>();
    let count = 0;
    for (const at of anchors) {
      const v = nearestVertex(mesh.uvs, at);
      if (used.has(v)) continue;
      used.add(v);
      const uv: UV = [mesh.uvs[2 * v] ?? 0, mesh.uvs[2 * v + 1] ?? 0];
      if (fixed.some((a) => Math.hypot(uv[0] - a[0], uv[1] - a[1]) < 5e-8)) continue;
      const p = new THREE.Vector3().fromArray(mesh.positions, 3 * v);
      if (hover && hover.distanceToPoint(p) * this.camera.scaleAt(p) > 28) continue;
      if (!this.camera.sees(p, this.sheet)) continue;
      let g = this.grabs[count++];
      if (!g) {
        g = { sprite: new THREE.Sprite(this.material), at };
        g.sprite.renderOrder = 5;
        this.grabs.push(g);
        this.scene.add(g.sprite);
      }
      // When no node lies exactly at the midpoint, send the node we drew.
      // A server-side tie break on the ideal point can choose its neighbour.
      g.at = [
        Math.abs(uv[0] - at[0]) < 5e-8 ? at[0] : Math.min(w, uv[0]),
        Math.abs(uv[1] - at[1]) < 5e-8 ? at[1] : Math.min(h, uv[1]),
      ];
      this.show(g.sprite, p, 12);
    }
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
  /** Release all per-overlay resources. */
  dispose() {
    this.marks.dispose();
    this.target.removeFromParent();
    for (const { dot, spring } of this.goals.values()) {
      dot.removeFromParent();
      spring.removeFromParent();
      spring.geometry.dispose();
      spring.material.dispose();
    }
    this.goals.clear();
    for (const dot of this.waypoints) dot.removeFromParent();
    for (const g of this.grabs) g.sprite.removeFromParent();
    for (const m of [this.target.material, this.material]) {
      m.map?.dispose();
      m.dispose();
    }
    for (const stroke of Object.values(this.guides)) {
      stroke.removeFromParent();
      stroke.geometry.dispose();
      stroke.material.dispose();
    }
  }
}

/** Fingertip label and contact centres in canvas CSS pixels. */
export interface HandLabel {
  index: number;
  x: number;
  y: number;
  contactX: number;
  contactY: number;
  hidden: boolean;
}

/** Keep the front contact under its badge. Place obscured or overlapping
 * badges on short leaders so every hand remains independently reachable. */
export function handLabels(
  points: readonly THREE.Vector3[],
  camera: PaperCamera,
  width: number,
  height: number,
  visible: (point: THREE.Vector3) => boolean,
): HandLabel[] {
  const labels: HandLabel[] = [];
  const projected = points.map((point, index) => ({
    hidden: !visible(point),
    index,
    p: point.clone().project(camera.active),
  }));
  // Reserve space at visible contacts before placing any displaced badge.
  projected.sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.p.z - b.p.z);
  for (const { hidden, index, p } of projected) {
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || Math.abs(p.z) > 1) continue;
    const contactX = ((1 + p.x) * width) / 2,
      contactY = ((1 - p.y) * height) / 2;
    let x = THREE.MathUtils.clamp(contactX, 11, width - 11),
      y = THREE.MathUtils.clamp(contactY, 11, height - 11);
    const available = (cx: number, cy: number) =>
      cx >= 11 &&
      cy >= 11 &&
      cx <= width - 11 &&
      cy <= height - 11 &&
      labels.every((l) => Math.hypot(l.x - cx, l.y - cy) >= 27);
    if (hidden || !available(x, y)) {
      for (let i = 0; i < 80; i++) {
        const a = (Math.PI * (i % 16)) / 8,
          r = 38 + 31 * Math.floor(i / 16);
        const cx = contactX + r * Math.cos(a),
          cy = contactY + r * Math.sin(a);
        if (!available(cx, cy)) continue;
        x = cx;
        y = cy;
        break;
      }
    }
    labels.push({ index, x, y, contactX, contactY, hidden });
  }
  return labels;
}

/** Only the displayed badge owns a hit. Hidden contacts never intercept a
 * tap on visible paper, and a lock excludes hands on other layers. */
export function handAt(
  labels: readonly HandLabel[],
  x: number,
  y: number,
  allowed: (i: number) => boolean,
) {
  let best = 12,
    index = -1;
  for (const label of labels) {
    const distance = Math.hypot(label.x - x, label.y - y);
    if (distance < best && allowed(label.index)) {
      best = distance;
      index = label.index;
    }
  }
  return index;
}

/** Shared marker layout for viewing and picking the current held points. */
export class FingerMarks {
  private readonly markers = Array.from({ length: MAX_FINGERS }, (_, i) => {
    const n = i + 1;
    const badge = document.createElement('span');
    badge.hidden = true;
    badge.textContent = String(n);
    badge.dataset.hand = String(n);
    badge.className =
      'badge border shadow-sm rounded-pill position-absolute translate-middle pe-none';
    const leader = document.createElement('span');
    leader.hidden = true;
    leader.className = 'position-absolute pe-none';
    leader.style.transformOrigin = 'left center';
    return { badge, leader };
  });
  private readonly pairLines = Array.from({ length: MAX_FINGERS / 2 }, (_, i) => {
    const link = document.createElement('span');
    link.className = 'position-absolute pe-none';
    link.dataset.pair = String(i + 1);
    link.hidden = true;
    link.style.transformOrigin = 'left center';
    return link;
  });
  private readonly height = document.createElement('span');
  private showing = false;

  /** Add noninteractive annotation nodes to the canvas container. */
  constructor(stage: HTMLElement) {
    stage.append(...this.pairLines);
    for (const { leader } of this.markers) stage.append(leader);
    for (const { badge } of this.markers) stage.append(badge);
    this.height.hidden = true;
    this.height.className = 'badge text-bg-dark position-absolute translate-middle pe-none';
    stage.append(this.height);
  }
  /** Show measured height during a drag, independent of the spring target. */
  show(
    labels: HandLabel[],
    active: number | undefined,
    measured: number | undefined,
    planned: ReadonlyMap<number, number>,
    selection: PinchPlan,
  ) {
    // Most frames have no hand at all. Avoid mutating the DOM on those frames.
    if (!this.showing && !labels.length) return;
    this.showing = labels.length > 0;
    for (const { badge, leader } of this.markers) badge.hidden = leader.hidden = true;
    this.height.hidden = true;
    // Link the offset badges rather than the contacts. Vertically aligned
    // fingertips often have identical projections in the overhead view.
    for (const [slot, link] of this.pairLines.entries()) {
      const pair = selection.pairs[slot];
      const a = labels.find((l) => l.index === pair?.[0]),
        b = labels.find((l) => l.index === pair?.[1]);
      link.hidden = !a || !b;
      if (!a || !b) continue;
      link.style.left = `${a.x}px`;
      link.style.top = `${a.y}px`;
      link.style.width = `${Math.hypot(b.x - a.x, b.y - a.y)}px`;
      link.style.borderTop =
        slot % 2 ? '2px dashed var(--pair-color)' : '2px solid var(--pair-color)';
      link.style.transform = `rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`;
    }
    for (const { index, x, y, contactX, contactY, hidden } of labels) {
      const marker = this.markers[index];
      if (!marker) continue;
      const { badge, leader } = marker;
      const pair = selection.pairs.findIndex((p) => p.includes(index));
      if (pair >= 0) badge.dataset.pair = String(pair + 1);
      else if (selection.pending === index) badge.dataset.pair = 'pending';
      else delete badge.dataset.pair;
      const goal = planned.get(index);
      badge.hidden = false;
      badge.classList.toggle('border-success', goal !== undefined);
      badge.classList.toggle('border-2', goal !== undefined);
      badge.classList.toggle('text-bg-success', goal !== undefined && !hidden);
      badge.style.left = `${x}px`;
      badge.style.top = `${y}px`;
      badge.classList.toggle('text-bg-primary', !hidden && goal === undefined);
      badge.classList.toggle('text-bg-light', hidden);
      badge.classList.toggle('border-primary', hidden && goal === undefined);
      badge.classList.toggle('border-white', !hidden && goal === undefined);
      if (x !== contactX || y !== contactY) {
        leader.hidden = false;
        leader.style.left = `${contactX}px`;
        leader.style.top = `${contactY}px`;
        leader.style.width = `${Math.hypot(x - contactX, y - contactY)}px`;
        leader.style.borderTop = `1px ${hidden ? 'dashed' : 'solid'} var(--bs-primary)`;
        leader.style.transform = `rotate(${Math.atan2(y - contactY, x - contactX)}rad)`;
      }
      const z = goal ?? measured;
      if (index === active && z !== undefined) {
        this.height.hidden = false;
        this.height.textContent = `${goal !== undefined ? 'Target ' : ''}${(1000 * z).toFixed(1)} mm`;
        const top = [-25, 25, -50, 50, -75, 75]
          .map((d) => y + d)
          .find(
            (v) => v >= 11 && labels.every((l) => Math.abs(l.x - x) > 69 || Math.abs(l.y - v) > 22),
          );
        this.height.style.left = `${Math.max(58, x)}px`;
        this.height.style.top = `${top ?? y + 25}px`;
      }
    }
  }
  /** Remove only these hand annotations. */
  dispose() {
    this.height.remove();
    for (const link of this.pairLines) link.remove();
    for (const { badge, leader } of this.markers) {
      badge.remove();
      leader.remove();
    }
  }
}
