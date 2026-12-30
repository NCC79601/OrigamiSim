import * as THREE from 'three';
import type { PaperCamera } from './camera';
import type { UV } from './protocol';

// Markers are annotations. A hollow mark means the node is still fixed,
// but cannot be picked through an intervening paper layer.
const vertexShader = `
  uniform bool primary;
  uniform float density;
  uniform vec2 selected;
  attribute vec3 state;
  varying float front;
  varying float focus;
  void main() {
    front=state.z;
    focus=distance(state.xy,selected)<5.e-8 ? 1. : 0.;
    float size=primary ? 24.+6.*focus : 9.-front;
    gl_PointSize=size*density;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }
`;

const fragmentShader = `
  uniform bool primary;
  varying float front;
  varying float focus;
  void main(){
    vec2 p=gl_PointCoord-.5;
    float r=length(p);
    float aa=max(.001,.5*fwidth(r));
    float opacity=1.-smoothstep(.47-aa,.47+aa,r);
    vec3 amber=vec3(1.,.405,.022);
    vec3 ink=vec3(.145,.049,.002);
    vec3 color=mix(ink,vec3(1.),smoothstep(.382-aa,.382+aa,r));
    float fill=primary?.342:.286;
    color=mix(amber,color,smoothstep(fill-aa,fill+aa,r));
    if(front<.5){
      // Keep a contrasting inner rim on both blue and white paper.
      float inner=primary?.228:.155;
      color=mix(ink,color,smoothstep(inner-aa,inner+aa,r));
      opacity*=smoothstep(inner-.045-aa,inner-.045+aa,r);
    }else if(primary){
      // The lock glyph is centred on the actual material anchor.
      float body=max(abs(p.x)-.18,abs(p.y-.085)-.115);
      float shackle=abs(length(vec2(p.x,min(p.y+.067,0.)))-.112)-.035;
      float glyph=min(body,max(shackle,p.y-.02));
      color=mix(ink,color,smoothstep(-aa,aa,glyph));
    }
    if(primary && focus>.5 && r>.4) color=ink;
    gl_FragColor=vec4(color,opacity);
    #include <colorspace_fragment>
  }
`;

function makeBatch(primary: boolean, selected: THREE.Vector2) {
  const density = { value: 1 };
  const points = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.ShaderMaterial({
      uniforms: { primary: { value: primary }, density, selected: { value: selected } },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  points.onBeforeRender = (renderer) => {
    density.value = renderer.getPixelRatio();
  };
  points.frustumCulled = false;
  points.renderOrder = primary ? 9 : 8;
  points.visible = false;
  points.name = primary ? 'Anchors' : 'Fixed nodes';
  return points;
}

// Grow the two buffers only when necessary. A clamped panel can contain
// hundreds of nodes, but costs a single draw irrespective of its area.
function reserve(batch: ReturnType<typeof makeBatch>, count: number) {
  if ((batch.geometry.getAttribute('position')?.count ?? 0) < count) {
    batch.geometry.dispose();
    batch.geometry = new THREE.BufferGeometry();
    const capacity = Math.max(8, 2 ** Math.ceil(Math.log2(count)));
    for (const name of ['position', 'state']) {
      batch.geometry.setAttribute(
        name,
        new THREE.BufferAttribute(new Float32Array(3 * capacity), 3).setUsage(
          THREE.DynamicDrawUsage,
        ),
      );
    }
  }
  batch.geometry.setDrawRange(0, count);
  batch.visible = count > 0;
}

/** Pixel-sized overlays for all fixed nodes and their editable anchors. */
export class SupportMarks {
  private readonly selected = new THREE.Vector2(-1, -1);
  private readonly nodes = makeBatch(false, this.selected);
  private readonly anchors = makeBatch(true, this.selected);

  /** Attach both marker batches to the paper scene. */
  constructor(
    scene: THREE.Scene,
    private readonly camera: PaperCamera,
    private readonly sheet: THREE.Mesh,
  ) {
    scene.add(this.nodes, this.anchors);
  }

  /** Hide both batches and discard the old hover selection before each redraw. */
  clear() {
    this.nodes.visible = this.anchors.visible = false;
    this.selected.set(-1, -1);
  }

  /** Highlight the anchor corresponding to a restraint in the sidebar. */
  highlight(at?: UV) {
    this.selected.set(at?.[0] ?? -1, at?.[1] ?? -1);
  }

  /** Project the supplied UV samples with their current deformed positions. */
  show(primary: boolean, samples: readonly UV[], locate: (uv: UV) => THREE.Vector3) {
    const markers = primary ? this.anchors : this.nodes;
    reserve(markers, samples.length);
    if (!samples.length) return;
    const positions = markers.geometry.getAttribute('position');
    const state = markers.geometry.getAttribute('state');
    samples.forEach((uv, i) => {
      const p = locate(uv);
      positions.setXYZ(i, p.x, p.y, p.z);
      state.setXYZ(i, uv[0], uv[1], this.camera.sees(p, this.sheet) ? 1 : 0);
    });
    positions.needsUpdate = state.needsUpdate = true;
  }

  /** Find a lock in CSS pixels. Hollow markers are a fallback for explicit release only. */
  pinAt(ray: THREE.Ray, radius = 13, hollow = false) {
    if (!this.anchors.visible) return -1;
    const geometry = this.anchors.geometry;
    const p = new THREE.Vector3();
    let hit = -1,
      covered = -1,
      best = radius,
      back = radius;
    for (let i = 0; i < geometry.drawRange.count; i++) {
      p.fromBufferAttribute(geometry.getAttribute('position'), i);
      const distance = ray.distanceToPoint(p) * this.camera.scaleAt(p);
      if (geometry.getAttribute('state').getZ(i) === 0) {
        if (hollow && distance < back) {
          covered = i;
          back = distance;
        }
      } else if (distance < best) {
        hit = i;
        best = distance;
      }
    }
    return hit < 0 ? covered : hit;
  }

  /** Release both display-only marker batches. */
  dispose() {
    for (const markers of [this.nodes, this.anchors]) {
      markers.removeFromParent();
      markers.geometry.dispose();
      markers.material.dispose();
    }
  }
}
