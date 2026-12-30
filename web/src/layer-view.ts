import * as THREE from 'three';
import type { LayerPick } from './layer-pick';
import { markerMaterial } from './paper';
import type { UV } from './protocol';
import { vertexShader } from './shaders';

function stroke(color: number, hidden = false) {
  const options = { color, transparent: true, depthTest: true, depthWrite: false };
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    hidden
      ? new THREE.LineDashedMaterial({
          ...options,
          dashSize: 0.003,
          gapSize: 0.002,
          depthFunc: THREE.GreaterDepth,
          opacity: 0.65,
        })
      : new THREE.LineBasicMaterial({ ...options, depthTest: false }),
  );
  line.frustumCulled = false;
  line.renderOrder = hidden ? 1 : 4;
  return line;
}

function path(line: THREE.Line, points: THREE.Vector3[]) {
  line.geometry.dispose();
  line.geometry = new THREE.BufferGeometry().setFromPoints(points);
  if (line.material instanceof THREE.LineDashedMaterial) line.computeLineDistances();
  line.visible = points.length > 1;
}

// On unscored overlaps one cell can span both the front and the back.
// Localize the wash in material space to distinguish the chosen layer.
const coverage = `
  varying vec2 materialUV;
  uniform vec3 focus;
  float coverage() {
    if (focus.z <= 0.) return 1.;
    return 1.-smoothstep(.6,1.,distance(materialUV,focus.xy)/focus.z);
  }
`;

/** Material selection overlay. Only the explicit construction guides can
 * show through an occluder. The hidden perimeter is drawn dashed. */
export class LayerView {
  private readonly focus = { value: new THREE.Vector3() };
  private readonly wash = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.ShaderMaterial({
      vertexShader,
      uniforms: { focus: this.focus },
      fragmentShader: `${coverage} void main(){gl_FragColor=vec4(.0,.75,.68,.28*coverage());}`,
      transparent: true,
      depthWrite: false,
      depthFunc: THREE.EqualDepth,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    }),
  );
  // Diagonal hatching identifies occluded parts without exposing the
  // colour or shading of the hidden sheet.
  private readonly hidden = new THREE.Mesh(
    this.wash.geometry,
    new THREE.ShaderMaterial({
      vertexShader,
      uniforms: { focus: this.focus },
      fragmentShader: `${coverage} void main(){
      if (mod(gl_FragCoord.x + gl_FragCoord.y, 11.)>1.7) discard;
      gl_FragColor=vec4(.0,.43,.39,.55*coverage());
    }`,
      transparent: true,
      depthWrite: false,
      depthFunc: THREE.GreaterDepth,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    }),
  );
  private readonly border = stroke(0x008477);
  private readonly occluded = stroke(0x008477, true);
  private readonly first = stroke(0xef9710);
  private readonly second = stroke(0xef9710);
  private readonly guide = stroke(0x194aff);
  private readonly lines = [this.border, this.occluded, this.first, this.second, this.guide];
  private readonly material = markerMaterial(false, '#008477');
  private readonly active = markerMaterial(false, '#e8930f');
  private readonly dots: THREE.Sprite[] = [];
  private count = 0;
  private visiblePanel = -1;
  private pick: LayerPick | null = null;

  /** Attach an independent overlay to the scene. */
  constructor(private world: THREE.Scene) {
    this.border.material.depthTest = true;
    this.border.material.depthFunc = THREE.LessEqualDepth;
    this.hidden.frustumCulled = this.wash.frustumCulled = false;
    world.add(this.hidden, this.wash, ...this.lines);
    this.clear();
  }
  /** Clear transient cues before the next redraw. */
  clear() {
    this.count = 0;
    this.hidden.visible = this.wash.visible = false;
    for (const object of [...this.dots, ...this.lines]) object.visible = false;
  }
  /** Follow all intermediate vertices of the creased perimeter. */
  panel(pick: LayerPick, i: number, poly: UV[], focus?: UV, radius = 0) {
    this.focus.value.set(focus?.[0] ?? 0, focus?.[1] ?? 0, focus ? radius : 0);
    if (this.pick !== pick || this.visiblePanel !== i) {
      this.pick = pick;
      this.visiblePanel = i;
      this.wash.geometry.dispose();
      this.hidden.geometry = this.wash.geometry = new THREE.BufferGeometry();
      this.wash.geometry.setAttribute('position', new THREE.BufferAttribute(pick.faces(i), 3));
      this.wash.geometry.setAttribute('uv', new THREE.BufferAttribute(pick.materialUVs(i), 2));
      const points = poly.flatMap((p, j) => pick.path(i, p, poly[(j + 1) % poly.length] ?? p));
      path(this.border, points);
      path(this.occluded, points);
    }
    this.border.visible = this.occluded.visible = this.hidden.visible = this.wash.visible = true;
  }
  /** Point or edge midpoint with an optional active handle. */
  dot(p: THREE.Vector3 | undefined, radius: number, active = false) {
    if (!p) return;
    let dot = this.dots[this.count++];
    if (!dot) {
      dot = new THREE.Sprite(this.material);
      dot.renderOrder = 6;
      this.dots.push(dot);
      this.world.add(dot);
    }
    dot.material = active ? this.active : this.material;
    dot.position.copy(p);
    dot.scale.setScalar(radius);
    dot.visible = true;
  }
  /** Show an edge or a score preview sampled on the actual surface. */
  draw(role: 'first' | 'second' | 'guide', points: THREE.Vector3[], mountain = false) {
    if (role === 'guide') this.guide.material.color.set(mountain ? 0xea294e : 0x1847ee);
    path(this[role], points);
  }
  /** Release GPU resources. */
  dispose() {
    this.world.remove(this.hidden, this.wash, ...this.lines, ...this.dots);
    this.hidden.material.dispose();
    for (const m of [this.material, this.active]) {
      m.map?.dispose();
      m.dispose();
    }
    for (const object of [this.wash, ...this.lines]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}
