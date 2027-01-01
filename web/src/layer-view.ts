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
  varying vec3 worldPoint;
  uniform vec3 halfPlane;
  uniform vec3 focus;
  uniform bool secondary;
  float coverage() {
    if (dot(halfPlane, vec3(worldPoint.xy, 1.)) < 0.) return 0.;
    if (focus.z <= 0.) return 1.;
    return 1.-smoothstep(.6,1.,distance(materialUV,focus.xy)/focus.z);
  }
`;

class PanelWash {
  private readonly plane = { value: new THREE.Vector3() };
  private readonly focus = { value: new THREE.Vector3() };
  private readonly wash = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.ShaderMaterial({
      vertexShader,
      uniforms: { focus: this.focus, halfPlane: this.plane },
      fragmentShader: `${coverage} void main(){
        vec3 color=secondary?vec3(.0,.58,.86):vec3(.0,.75,.68);
        gl_FragColor=vec4(color,.28*coverage());
      }`,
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
      uniforms: { focus: this.focus, halfPlane: this.plane },
      fragmentShader: `${coverage} void main(){
      float y=secondary ? -gl_FragCoord.y : gl_FragCoord.y;
      if (mod(gl_FragCoord.x + y, 18.)>1.5) discard;
      gl_FragColor=vec4(.0,.43,.39,(secondary?.34:.55)*coverage());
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
  private visiblePanel = -1;
  private outlined = false;
  private pick: LayerPick | null = null;
  private pose = -1;

  constructor(
    private world: THREE.Scene,
    secondary: boolean,
  ) {
    this.wash.material.uniforms.secondary = { value: secondary };
    this.hidden.material.uniforms.secondary = { value: secondary };
    this.border.material.depthTest = true;
    this.border.material.depthFunc = THREE.LessEqualDepth;
    this.hidden.frustumCulled = this.wash.frustumCulled = false;
    world.add(this.hidden, this.wash, this.border, this.occluded);
    this.clear();
  }
  clear() {
    this.hidden.visible = this.wash.visible = this.border.visible = this.occluded.visible = false;
  }
  clip(x: number, y: number, offset: number) {
    this.plane.value.set(x, y, offset);
  }
  /** Follow all intermediate vertices of the creased perimeter. */
  panel(pick: LayerPick, i: number, poly: UV[], focus?: UV, radius = 0) {
    this.plane.value.set(0, 0, 0);
    this.focus.value.set(focus?.[0] ?? 0, focus?.[1] ?? 0, focus ? radius : 0);
    if (this.pick !== pick || this.pose !== pick.pose || this.visiblePanel !== i) {
      this.pick = pick;
      this.pose = pick.pose;
      this.visiblePanel = i;
      this.outlined = false;
      const positions = pick.faces(i),
        uvs = pick.materialUVs(i);
      const pos = this.wash.geometry.getAttribute('position'),
        uv = this.wash.geometry.getAttribute('uv');
      if (pos && uv && pos.array.length === positions.length) {
        // A changing pose need not reallocate each layer's GPU resources.
        pos.array.set(positions);
        pos.needsUpdate = true;
        if (!uvs.every((x, k) => x === uv.array[k])) {
          uv.array.set(uvs);
          uv.needsUpdate = true;
        }
      } else {
        this.wash.geometry.dispose();
        this.hidden.geometry = this.wash.geometry = new THREE.BufferGeometry();
        this.wash.geometry.setAttribute(
          'position',
          new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage),
        );
        this.wash.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      }
    }
    if (!focus && !this.outlined) {
      const points = poly.flatMap((p, j) => pick.path(i, p, poly[(j + 1) % poly.length] ?? p));
      path(this.border, points);
      path(this.occluded, points);
      this.outlined = true;
    }
    // Repeated depths in one cell do not each own its whole perimeter.
    this.border.visible = this.occluded.visible = !focus;
    this.hidden.visible = this.wash.visible = true;
  }

  dispose() {
    this.world.remove(this.hidden, this.wash, this.border, this.occluded);
    this.hidden.material.dispose();
    for (const object of [this.wash, this.border, this.occluded]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}

// One depth-equal draw per connected stack keeps hidden faces hidden.
// Use the paper's vertex shader so both passes round clip positions identically.
class StackTint {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pick: LayerPick | null = null;
  private pose = -1;
  private group: ReadonlyMap<number, UV> | null = null;
  constructor(index: number) {
    // Golden-angle hue spacing keeps adjacent groups distinguishable.
    const color = new THREE.Color().setHSL(
      (0.435 + index * 0.382) % 1,
      0.38,
      0.51,
      THREE.SRGBColorSpace,
    );
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        vertexShader,
        uniforms: { tint: { value: color.convertLinearToSRGB() } },
        fragmentShader: 'uniform vec3 tint; void main(){gl_FragColor=vec4(tint,.32);}',
        side: THREE.DoubleSide,
        depthFunc: THREE.EqualDepth,
        depthWrite: false,
        transparent: true,
        forceSinglePass: true,
      }),
    );
    this.mesh.name = 'Merged stack';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }
  show(pick: LayerPick, group: ReadonlyMap<number, UV>) {
    const mesh = this.mesh;
    mesh.visible = true;
    if (pick === this.pick && this.pose === pick.pose && group === this.group) return;
    this.pick = pick;
    this.pose = pick.pose;
    this.group = group;
    const faces = Array.from(group.keys(), (i) => pick.faces(i));
    const size = faces.reduce((n, x) => n + x.length, 0);
    let pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.array.length !== size) {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry();
      pos = new THREE.BufferAttribute(new Float32Array(size), 3).setUsage(THREE.DynamicDrawUsage);
      mesh.geometry.setAttribute('position', pos);
    }
    let offset = 0;
    for (const face of faces) {
      pos.array.set(face, offset);
      offset += face.length;
    }
    pos.needsUpdate = true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Material selection overlay. Only the explicit construction guides can
 * show through an occluder. The hidden perimeter is drawn dashed. */
export class LayerView {
  private readonly first = stroke(0xef9710);
  private readonly second = stroke(0xef9710);
  private readonly guide = stroke(0x194aff);
  private readonly lines = [this.first, this.second, this.guide];
  private readonly material = markerMaterial(false, '#008477');
  private readonly partner = markerMaterial(false, '#365de1');
  private readonly active = markerMaterial(false, '#e8930f');
  private readonly site = markerMaterial('site', '#006958');
  private readonly dots: THREE.Sprite[] = [];
  private count = 0;
  private readonly washes: PanelWash[] = [];
  private readonly tints: StackTint[] = [];
  private used = 0;

  /** Attach construction guides and lazy, reusable layer overlays. */
  constructor(private world: THREE.Scene) {
    world.add(...this.lines);
    this.clear();
  }

  /** Clear transient cues and release any stacks no longer in the document. */
  clear(stacks = 0) {
    while (this.tints.length > stacks) {
      const entry = this.tints.pop();
      if (!entry) break;
      entry.mesh.visible = false;
      entry.dispose();
    }
    this.used = this.count = 0;
    for (const entry of this.tints) entry.mesh.visible = false;
    for (const layer of this.washes) layer.clear();
    for (const object of [...this.dots, ...this.lines]) object.visible = false;
  }

  /** Add a selected panel, or a material neighbourhood on a folded panel.
   * Draw the primary hit first and hatch occluded members separately. */
  panel(pick: LayerPick, i: number, poly: UV[], focus?: UV, radius = 0) {
    const j = this.used++;
    let layer = this.washes[j];
    if (!layer) {
      layer = new PanelWash(this.world, j > 0);
      this.washes.push(layer);
    }
    layer.panel(pick, i, poly, focus, radius);
  }

  /** Limit selection colour to one side of a projected line, keeping the full perimeter. */
  clip(x: number, y: number, offset: number) {
    for (const wash of this.washes) wash.clip(x, y, offset);
  }
  /** Shade every visible member of a merged stack with the same tint. */
  tint(pick: LayerPick, group: ReadonlyMap<number, UV>, index: number) {
    let entry = this.tints[index];
    if (!entry) {
      entry = new StackTint(index);
      this.world.add(entry.mesh);
      this.tints[index] = entry;
    }
    entry.show(pick, group);
  }

  /** A guide, focused material point or an earlier member of the selection. */
  dot(
    p: THREE.Vector3 | undefined,
    radius: number,
    role: 'active' | 'member' | 'guide' | 'site' = 'guide',
  ) {
    this.marker(
      p,
      radius,
      role === 'guide' ? this.material : role === 'member' ? this.partner : this[role],
    );
  }

  private marker(p: THREE.Vector3 | undefined, radius: number, material: THREE.SpriteMaterial) {
    if (!p) return;
    let dot = this.dots[this.count++];
    if (!dot) {
      dot = new THREE.Sprite(this.material);
      dot.renderOrder = 6;
      this.dots.push(dot);
      this.world.add(dot);
    }
    dot.material = material;
    dot.name = material === this.site ? 'Local join' : '';
    dot.renderOrder = material === this.site ? 8 : material === this.partner ? 7 : 6;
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
    this.world.remove(...this.lines, ...this.dots);
    for (const layer of this.washes) layer.dispose();
    for (const entry of this.tints) entry.dispose();
    for (const m of [this.material, this.active, this.partner, this.site]) {
      m.map?.dispose();
      m.dispose();
    }
    for (const object of this.lines) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}
