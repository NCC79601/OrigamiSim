import * as THREE from 'three';
import type { Mesh } from './protocol';
import { splitPanels } from './score-render';
import type { Score } from './scoring';
import { fragmentShader, gridFragment, gridVertex, vertexShader } from './shaders';

function sameScores(previous: readonly Score[], current: readonly Score[]) {
  return (
    previous.length === current.length &&
    current.every(({ a, b, kind, pressed }, i) => {
      const old = previous[i];
      return (
        old?.kind === kind &&
        old.pressed === pressed &&
        old.a[0] === a[0] &&
        old.a[1] === a[1] &&
        old.b[0] === b[0] &&
        old.b[1] === b[1]
      );
    })
  );
}

/** Two-sided sheet with smooth panel shading and an optional simulation grid. */
export class Sheet extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  private readonly extent = new THREE.Vector2();
  private readonly showGrid = { value: false };
  private marks: Int8Array | null = null;
  private readonly grid: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly screenScale = { value: 1 };
  private readonly surfaceDepth: { value: THREE.Texture | null } = { value: null };
  private topology: {
    uvs: Float32Array;
    indices: Uint32Array;
    scores: readonly Score[];
  } | null = null;
  private copies: number[] = [];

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
      sheetSize: { value: this.extent },
      surfaceDepth: this.surfaceDepth,
      screenScale: this.screenScale,
    };
    this.grid = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        vertexShader: gridVertex,
        fragmentShader: gridFragment,
        uniforms: { screenScale: this.screenScale, showGrid: this.showGrid },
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
    this.showGrid.value = enabled;
    if (enabled && !this.grid.visible && this.visible) this.updateGrid();
    this.grid.visible = enabled || !!this.marks;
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
    if (!corners) {
      this.grid.geometry.setAttribute(
        'scoreEdges',
        new THREE.BufferAttribute(this.marks ?? new Int8Array(3 * index.count), 3),
      );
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

  private matches(mesh: Mesh, scores: readonly Score[]) {
    const old = this.topology;
    return (
      old &&
      sameScores(old.scores, scores) &&
      old.uvs.length === mesh.uvs.length &&
      old.indices.length === mesh.indices.length &&
      mesh.indices.every((v, i) => old.indices[i] === v) &&
      mesh.uvs.every((v, i) => old.uvs[i] === v)
    );
  }

  private rebuild(mesh: Mesh, scores: readonly Score[]) {
    const split = splitPanels(mesh, scores);
    this.geometry.dispose();
    this.grid.geometry.dispose();
    this.grid.geometry = new THREE.BufferGeometry();
    this.marks = split.marks;
    this.grid.visible = this.showGrid.value || !!this.marks;
    this.geometry = split.geometry;
    this.copies = split.copies;
    // The front and back share the same material boundary, even after folding.
    this.extent.set(0, 0);
    for (let i = 0; i < mesh.uvs.length; i += 2) {
      this.extent.x = Math.max(this.extent.x, mesh.uvs[i] ?? 0);
      this.extent.y = Math.max(this.extent.y, mesh.uvs[i + 1] ?? 0);
    }
    this.topology = {
      uvs: mesh.uvs.slice(),
      indices: mesh.indices.slice(),
      scores: scores.map((s) => ({ ...s, a: [...s.a], b: [...s.b] })),
    };
  }

  /** Draw the current sheet with finite scores and pressure imprints.
   * Position-only updates reuse the normal splits and overlay buffers.
   */
  update(mesh: Mesh, scores: readonly Score[] = []) {
    if (!this.matches(mesh, scores)) this.rebuild(mesh, scores);
    const pos = this.geometry.getAttribute('position');
    pos.array.set(mesh.positions);
    this.copies.forEach((v, i) => {
      pos.setXYZ(mesh.positions.length / 3 + i, pos.getX(v), pos.getY(v), pos.getZ(v));
    });
    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
    if (this.grid.visible) this.updateGrid();
    this.visible = true;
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
export function markerMaterial(grip: boolean, color = '#255de5'): THREE.SpriteMaterial {
  const icon = document.createElement('canvas');
  icon.width = icon.height = 96;
  const ctx = icon.getContext('2d');
  if (!ctx) throw new Error('Missing 2D canvas support');
  ctx.translate(48, 48);
  ctx.beginPath();
  ctx.arc(0, 0, 40, 0, Math.PI * 2);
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
