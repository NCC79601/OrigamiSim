import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { PaperCamera } from './camera';
import { nearestVertex } from './geometry';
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
    for (const stroke of Object.values(this.guides)) stroke.visible = false;
    for (const stroke of this.ridge) stroke.visible = false;
    this.marks.clear();
  }
  /** Return the spring's nearest simulation node, in world space. */
  point(mesh: Mesh, at: UV) {
    return new THREE.Vector3().fromArray(mesh.positions, 3 * nearestVertex(mesh.uvs, at));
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
  supports(mesh: Mesh, pins: readonly UV[], at: UV | null, target?: THREE.Vector3) {
    this.marks.show(true, pins, (uv) => this.path(mesh, uv, uv)[0] ?? this.point(mesh, uv));
    if (at && target) {
      this.show(this.target, target, 12);
      draw(this.guides.force, [this.point(mesh, at), target], this.camera.scaleAt(target));
    }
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
