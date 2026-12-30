import * as THREE from 'three';
import { creaseVertices } from './geometry';
import type { Crease, Layout, Mesh } from './protocol';

import { fragmentShader, gridFragment, gridVertex, vertexShader } from './shaders';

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
  private readonly pattern = new THREE.Vector3();
  private readonly hasCrease = { value: false };
  private readonly grid: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly screenScale = { value: 1 };
  private readonly surfaceDepth: { value: THREE.Texture | null } = { value: null };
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
        depthWrite: true,
        depthTest: true,
      }),
    );
    this.material.uniforms = {
      axis: { value: this.axis },
      pattern: { value: this.pattern },
      bend: this.bend,
      hasCrease: this.hasCrease,
      surfaceDepth: this.surfaceDepth,
      screenScale: this.screenScale,
    };
    this.grid = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        vertexShader: gridVertex,
        fragmentShader: gridFragment,
        uniforms: { screenScale: this.screenScale },
        side: THREE.DoubleSide,
        transparent: true,
        forceSinglePass: true,
        depthTest: true,
        depthWrite: false,
        depthFunc: THREE.EqualDepth,
      }),
    );
    this.grid.frustumCulled = false;
    this.grid.visible = false;
    this.add(this.grid);
    this.visible = false;
  }

  /** Toggle a depth-tested overlay of the actual simulation triangles. */
  setWireframe(enabled: boolean) {
    this.grid.visible = enabled;
    if (enabled && this.visible) this.updateGrid();
  }

  /** Supply the matching opaque depth before drawing the current view. */
  setDepth(depth: THREE.Texture | null, pixelRatio: number) {
    this.screenScale.value = pixelRatio;
    this.surfaceDepth.value = depth;
  }

  // WebGL line rasterization can bleed through an overlapping triangle on
  // steep slopes. Draw barycentric edges at exactly the opaque triangle depth.
  private updateGrid() {
    const index = this.geometry.getIndex();
    if (!index) return;
    const pos = this.geometry.getAttribute('position');
    let corners = this.grid.geometry.getAttribute('position');
    if (!corners || corners.count !== index.count) {
      this.grid.geometry.dispose();
      this.grid.geometry = new THREE.BufferGeometry();
      corners = new THREE.BufferAttribute(new Float32Array(3 * index.count), 3).setUsage(
        THREE.DynamicDrawUsage,
      );
      this.grid.geometry.setAttribute('position', corners);
    }
    for (let i = 0; i < index.count; i++) {
      const j = index.getX(i);
      corners.setXYZ(i, pos.getX(j), pos.getY(j), pos.getZ(j));
    }
    corners.needsUpdate = true;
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
  update(mesh: Mesh, crease: Crease | null, layout: Layout | null = null) {
    // Resolved coordinates come from Julia, including an unlinked C coincident with P.
    if (layout) this.pattern.set(layout.right, layout.height, { A: 1, B: 2, C: 3 }[layout.line]);
    else this.pattern.set(0, 0, 0);
    if (!this.matches(mesh, crease)) {
      this.seam = crease ? creaseVertices(mesh.uvs, crease) : [];
      this.path.length = 0;
      for (const _ of this.seam) this.path.push(new THREE.Vector3());
      this.geometry.dispose();
      this.geometry = splitPanel(mesh, this.seam, crease);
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
    if (this.grid.visible) this.updateGrid();
    this.visible = true;
    this.hasCrease.value = !!crease;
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

  /** Release the surface and optional grid buffers and materials. */
  dispose() {
    this.geometry.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.material.dispose();
  }
}

/** Build a transparent, pixel-sized marker with either a snap dot or a drag affordance. */
export function markerMaterial(
  grip: boolean | 'endpoint',
  color = '#255de5',
): THREE.SpriteMaterial {
  const icon = document.createElement('canvas');
  icon.width = icon.height = 96;
  const ctx = icon.getContext('2d');
  if (!ctx) throw new Error('Missing 2D canvas support');
  ctx.translate(48, 48);
  ctx.beginPath();
  if (grip === 'endpoint') ctx.roundRect(-33, -40, 66, 80, 16);
  else ctx.arc(0, 0, 40, 0, Math.PI * 2);
  ctx.fillStyle = color;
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
