import * as THREE from 'three';
import { HEIGHT, WIDTH } from './geometry';
import type { Crease, Mesh } from './protocol';

// Derivatives of the actual panel position keep shading sharp at a shared hinge.
// The paper grain is anchored to the material so it follows the moving panel.
const vertexShader = `
  varying vec2 materialUV;
  varying vec3 surface;
  void main() {
    materialUV = uv;
    surface = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const fragmentShader = `
  uniform vec3 axis;
  uniform float bend;
  varying vec2 materialUV;
  varying vec3 surface;
  float grain(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // On the stationary panel, trace a vertical ray back into the lifted flap's UVs.
  // Feather the projected footprint with height to approximate a broad area light.
  float shadow(float d) {
    float c = cos(bend);
    if (d >= 0. || c >= -.001 || (bend > 0.) != gl_FrontFacing) return 0.;
    float offset = d / c;
    vec2 p = materialUV + axis.xy * (offset - d);
    vec2 edge = min(p,vec2(${WIDTH},${HEIGHT}) - p);
    float blur = .0006 + abs(sin(bend)) * offset * .45;
    return smoothstep(-blur,blur,min(edge.x,edge.y));
  }
  void main() {
    vec3 n = normalize(cross(dFdx(surface), dFdy(surface)));
    vec3 base = gl_FrontFacing ? vec3(1.,.99,.96) : vec3(.55,.746,1.);
    float light = dot(n, normalize(vec3(.78,.7,.8)));
    float shade = clamp(.735 + .33 * light, .55, 1.);
    float d = dot(axis,vec3(materialUV,1.));
    float occlusion = abs(sin(bend*.5)) * exp(-abs(d) * 115.);
    float fibers = grain(floor(materialUV * 3900.)) - .5;
    float tone = (materialUV.y / ${HEIGHT} - materialUV.x / ${WIDTH}) * .035;
    vec3 color = base * (shade + tone + .032 * fibers - .16 * occlusion);
    color += vec3(-.068,-.019,.11) * (1. - shade) * 2.;
    color *= 1. - vec3(.205,.189,.155) * shadow(d);
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`;

/** A two-sided sheet using meter-space UVs and one flat normal per panel. */
export class Sheet extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  private readonly axis = new THREE.Vector3();
  private readonly bend = { value: 0 };

  /** Create an empty sheet until the first server response. */
  constructor() {
    super(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: THREE.DoubleSide,
      }),
    );
    this.material.uniforms = { axis: { value: this.axis }, bend: this.bend };
    this.visible = false;
  }

  /** Replace all attributes atomically after a topology change. */
  update(mesh: Mesh, crease: Crease | null) {
    const pos = this.geometry.getAttribute('position');
    const uv = this.geometry.getAttribute('uv');
    const index = this.geometry.getIndex();
    if (
      index &&
      pos.array.length === mesh.positions.length &&
      index.array.length === mesh.indices.length &&
      mesh.indices.every((v, i) => index.array[i] === v) &&
      mesh.uvs.every((v, i) => uv.array[i] === v)
    ) {
      pos.array.set(mesh.positions);
      pos.needsUpdate = true;
      // Raycasting and frustum culling both consult the bounding sphere.
      this.geometry.computeBoundingSphere();
    } else {
      this.geometry.dispose();
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(mesh.positions.slice(), 3).setUsage(THREE.DynamicDrawUsage),
      );
      this.geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
      this.geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    }
    this.visible = true;
    if (crease) {
      const { a, b, angle } = crease;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      this.axis
        .set(-dy, dx, dy * a[0] - dx * a[1])
        .multiplyScalar(crease.side / Math.hypot(dx, dy));
      this.bend.value = angle;
    } else {
      this.bend.value = 0;
    }
  }
}

/** Build a transparent, pixel-sized marker with either a snap dot or a drag affordance. */
export function markerMaterial(grip: boolean): THREE.SpriteMaterial {
  const icon = document.createElement('canvas');
  icon.width = icon.height = 96;
  const ctx = icon.getContext('2d');
  if (!ctx) throw new Error('Missing 2D canvas support');
  ctx.translate(48, 48);
  ctx.beginPath();
  ctx.arc(0, 0, 40, 0, Math.PI * 2);
  ctx.fillStyle = '#255de5';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = grip ? 6 : 12;
  ctx.stroke();
  if (grip) {
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-12, s * 9);
      ctx.lineTo(0, s * 20);
      ctx.lineTo(12, s * 9);
      ctx.stroke();
    }
  }
  const map = new THREE.CanvasTexture(icon);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false });
}
