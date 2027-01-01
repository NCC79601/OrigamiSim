import * as THREE from 'three';
import { PaperNormals } from './paper-normals';
import type { Mesh, UV } from './protocol';
import { clampMasks, splitPanels } from './score-render';
import type { Score } from './scoring';
import { fragmentShader, gridFragment, gridVertex, vertexShader } from './shaders';

function sameRegion(a?: UV[], b?: UV[]) {
  return (
    a === b ||
    (a && b && a.length === b.length && a.every(([x, y], i) => x === b[i]?.[0] && y === b[i]?.[1]))
  );
}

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
  private readonly normals = new PaperNormals();
  private readonly extent = new THREE.Vector2();
  private readonly flatSheet = { value: false };
  private readonly showGrid = { value: false };
  private clamps: readonly UV[][] = [];
  private hover: UV[] | undefined;
  private tintDirty = true;
  private marks: Int8Array | null = null;
  private readonly grid: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly screenScale = { value: 1 };
  private readonly surfaceDepth: { value: THREE.Texture | null } = { value: null };
  private topology: {
    uvs: Float32Array;
    indices: Uint32Array;
    scores: readonly Score[];
    sharpEdges: readonly number[];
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
      flatSheet: this.flatSheet,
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
    this.grid.raycast = () => {};
    this.grid.frustumCulled = false;
    this.grid.visible = false;
    this.add(this.grid);
    this.visible = false;
  }

  /** Toggle a depth-tested overlay of the actual simulation triangles. */
  setWireframe(enabled: boolean) {
    this.showGrid.value = enabled;
    this.syncOverlay();
  }

  /** Tint the visible part of each clamped material panel. Regions are
   * immutable convex CCW polygons in metres. The pending panel is darker. */
  setClamps(regions: readonly UV[][], hover?: UV[]) {
    if (
      sameRegion(hover, this.hover) &&
      regions.length === this.clamps.length &&
      regions.every((region, i) => sameRegion(region, this.clamps[i]))
    )
      return;
    this.clamps = regions;
    this.hover = hover;
    this.tintDirty = true;
    this.syncOverlay();
  }

  private syncOverlay() {
    const enabled = this.visible && this.overlayEnabled;
    if (enabled && !this.grid.visible) this.updateGrid();
    else if (enabled && this.tintDirty) this.updateTint();
    this.grid.visible = enabled;
  }

  private markVisible = true;

  /** Hide editing ink when inspecting the assembled model. */
  showMarks(on: boolean) {
    if (on === this.markVisible) return;
    this.markVisible = on;
    this.syncOverlay();
  }

  private get overlayEnabled() {
    return (
      this.showGrid.value ||
      (this.markVisible && !!this.marks) ||
      !!this.clamps.length ||
      !!this.hover
    );
  }

  private updateTint() {
    if (!this.topology || !this.tintDirty) return;
    const tint = this.grid.geometry.getAttribute('clampState');
    clampMasks(tint.array as Uint8Array, this.topology, this.clamps, this.hover);
    tint.needsUpdate = true;
    this.tintDirty = false;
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
        'clampState',
        new THREE.BufferAttribute(new Uint8Array(index.count), 1).setUsage(THREE.DynamicDrawUsage),
      );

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
    this.updateTint();
  }

  private matches(mesh: Mesh, scores: readonly Score[], sharpEdges: readonly number[]) {
    const old = this.topology;
    return (
      old &&
      sameScores(old.scores, scores) &&
      old.sharpEdges.length === sharpEdges.length &&
      sharpEdges.every((edge, i) => old.sharpEdges[i] === edge) &&
      old.uvs.length === mesh.uvs.length &&
      old.indices.length === mesh.indices.length &&
      mesh.indices.every((v, i) => old.indices[i] === v) &&
      mesh.uvs.every((v, i) => old.uvs[i] === v)
    );
  }

  private rebuild(mesh: Mesh, scores: readonly Score[], sharpEdges: readonly number[]) {
    const split = splitPanels(mesh, scores, sharpEdges);
    this.geometry.dispose();
    this.grid.geometry.dispose();
    this.grid.geometry = new THREE.BufferGeometry();
    this.marks = split.marks;
    this.tintDirty = true;
    this.grid.visible = this.overlayEnabled;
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
      sharpEdges: sharpEdges.slice(),
      scores: scores.map((s) => ({ ...s, a: [...s.a], b: [...s.b] })),
    };
  }

  /** Draw the current sheet with finite scores and pressure imprints.
   * Reuse all buffers while the set of tight bends stays unchanged.
   */
  update(mesh: Mesh, scores: readonly Score[] = [], sharpEdges: readonly number[] = []) {
    const reuse = this.matches(mesh, scores, sharpEdges);
    if (!reuse) this.rebuild(mesh, scores, sharpEdges);
    const pos = this.geometry.getAttribute('position');
    // Pin edits can return an unchanged pose with a different request id.
    // Preserve the GPU buffer version so both depth passes remain valid.
    if (reuse && mesh.positions.every((v, i) => pos.array[i] === v)) return;
    pos.array.set(mesh.positions);
    // The open sheet on the table has neither self-shadow nor overlapping
    // layers. Keep its depth for picking and keep the ground shadow.
    this.flatSheet.value = true;
    for (let i = 2; i < mesh.positions.length; i += 3) {
      if (mesh.positions[i] !== 0) {
        this.flatSheet.value = false;
        break;
      }
    }
    this.copies.forEach((v, i) => {
      pos.setXYZ(mesh.positions.length / 3 + i, pos.getX(v), pos.getY(v), pos.getZ(v));
    });
    pos.needsUpdate = true;
    this.normals.update(this.geometry);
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

/** Build a transparent, pixel-sized marker for a snap point, grip or local layer join. */
export function markerMaterial(grip: boolean | 'site', color = '#255de5'): THREE.SpriteMaterial {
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
  if (grip === 'site') {
    ctx.lineCap = 'round';
    ctx.lineWidth = 9;
    for (const y of [-10, 10]) {
      ctx.beginPath();
      ctx.moveTo(-17, y);
      ctx.lineTo(17, y);
      ctx.stroke();
    }
  } else if (grip) {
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
