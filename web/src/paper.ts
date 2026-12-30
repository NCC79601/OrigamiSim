import * as THREE from 'three';
import { creaseVertices, HEIGHT, WIDTH } from './geometry';
import type { Crease, Mesh } from './protocol';

// Smooth vertex normals stop at the two distinct copies of the crease.
// The paper grain is anchored to the material so it follows the moving panel.
const vertexShader = `
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  void main() {
    materialUV = uv;
    surfaceNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const fragmentShader = `
  uniform vec3 axis;
  uniform float bend;
  uniform float lineWidth;
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  float grain(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  void main() {
    vec3 n = normalize(surfaceNormal) * (gl_FrontFacing ? 1. : -1.);
    vec3 base = gl_FrontFacing ? vec3(1.,.99,.96) : vec3(.55,.746,1.);
    float light = dot(n, normalize(vec3(.78,.7,.8)));
    float shade = clamp(.735 + .33 * light, .55, 1.);
    float d = dot(axis,vec3(materialUV,1.));
    float occlusion = abs(sin(bend*.5)) * exp(-abs(d) * 115.);
    float fibers = grain(floor(materialUV * 3900.)) - .5;
    float tone = (materialUV.y / ${HEIGHT} - materialUV.x / ${WIDTH}) * .035;
    vec3 color = base * (shade + tone + .032 * fibers - .16 * occlusion);
    color += vec3(-.068,-.019,.11) * (1. - shade) * 2.;
    // UV interpolation follows the actual subdivided hinge on each triangle.
    float pixels = abs(d) / max(length(vec2(dFdx(d),dFdy(d))), 1.e-8);
    if (lineWidth > 0.) {
      float line = smoothstep(lineWidth-.5,lineWidth+.5,pixels);
      color = mix(vec3(.0185,.1095,.7835),color,line);
    }
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`;

/** Simulated locations are shared. Only the renderer duplicates vertices so
 * that averaging incident normals does not smooth over a crease. */
function splitPanel(mesh: Mesh, seam: number[], crease: Crease | null) {
  const vertices = mesh.uvs.length / 2;
  const count = vertices + seam.length;
  const geometry = new THREE.BufferGeometry();
  const uv = new Float32Array(count * 2);
  uv.set(mesh.uvs);
  const index = mesh.indices.slice();
  if (crease) {
    const { a, b } = crease;
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const copy = new Map<number, number>();
    seam.forEach((v, i) => {
      copy.set(v, vertices + i);
      uv.set(mesh.uvs.subarray(v * 2, v * 2 + 2), (vertices + i) * 2);
    });
    for (let i = 0; i < index.length; i += 3) {
      let side = 0;
      for (let j = i; j < i + 3; j++) {
        const k = (index[j] ?? 0) * 2;
        side += dx * ((uv[k + 1] ?? 0) - a[1]) - dy * ((uv[k] ?? 0) - a[0]);
      }
      if (side > 0) {
        for (let j = i; j < i + 3; j++) {
          const v = index[j] ?? 0;
          index[j] = copy.get(v) ?? v;
        }
      }
    }
  }
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage),
  );
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/** Two-sided sheet with smooth panel shading and an optional simulation grid. */
export class Sheet extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  private readonly axis = new THREE.Vector3();
  private readonly bend = { value: 0 };
  private readonly lineWidth = { value: 0 };
  private readonly grid: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private topology: { uvs: Float32Array; indices: Uint32Array; crease: Crease | null } | null =
    null;
  private seam: number[] = [];
  /** Deformed positions ordered from the first crease endpoint to the last. */
  readonly path: THREE.Vector3[] = [];

  /** Create an empty sheet until the first server response. */
  constructor() {
    super(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: THREE.DoubleSide,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    this.material.uniforms = {
      axis: { value: this.axis },
      bend: this.bend,
      lineWidth: this.lineWidth,
    };
    this.grid = new THREE.Mesh(
      this.geometry,
      new THREE.MeshBasicMaterial({
        wireframe: true,
        transparent: true,
        opacity: 0.21,
        depthWrite: false,
        color: 0x214879,
      }),
    );
    this.grid.visible = false;
    this.add(this.grid);
    this.visible = false;
  }

  /** Toggle a depth-tested overlay of the actual simulation triangles. */
  setWireframe(enabled: boolean) {
    this.grid.visible = enabled;
    this.material.polygonOffset = enabled;
  }

  private matches(mesh: Mesh, crease: Crease | null) {
    const old = this.topology;
    return (
      old &&
      old.crease?.a[0] === crease?.a[0] &&
      old.crease?.a[1] === crease?.a[1] &&
      old.crease?.b[0] === crease?.b[0] &&
      old.crease?.b[1] === crease?.b[1] &&
      old.uvs.length === mesh.uvs.length &&
      old.indices.length === mesh.indices.length &&
      mesh.indices.every((v, i) => old.indices[i] === v) &&
      mesh.uvs.every((v, i) => old.uvs[i] === v)
    );
  }

  /** Update the deformed sheet while retaining buffers for unchanged topology. */
  update(mesh: Mesh, crease: Crease | null, pixelRatio = 1) {
    if (!this.matches(mesh, crease)) {
      this.seam = crease ? creaseVertices(mesh.uvs, crease) : [];
      this.path.length = 0;
      for (const _ of this.seam) this.path.push(new THREE.Vector3());
      this.geometry.dispose();
      this.geometry = splitPanel(mesh, this.seam, crease);
      this.grid.geometry = this.geometry;
      this.topology = { uvs: mesh.uvs, indices: mesh.indices, crease };
    }
    const pos = this.geometry.getAttribute('position');
    pos.array.set(mesh.positions);
    this.seam.forEach((v, i) => {
      const p = this.path[i];
      if (!p) return;
      p.fromArray(mesh.positions, 3 * v);
      pos.setXYZ(mesh.positions.length / 3 + i, p.x, p.y, p.z);
    });
    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
    this.visible = true;
    this.lineWidth.value = crease ? pixelRatio : 0;
    this.bend.value = crease?.angle ?? 0;
    if (crease) {
      const { a, b } = crease;
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      this.axis
        .set(-dy, dx, dy * a[0] - dx * a[1])
        .multiplyScalar(crease.side / Math.hypot(dx, dy));
    }
  }

  /** Release the single geometry shared with the wire overlay and both materials. */
  dispose() {
    this.geometry.dispose();
    this.grid.material.dispose();
    this.material.dispose();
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
