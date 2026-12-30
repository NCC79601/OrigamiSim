import * as THREE from 'three';
import { creaseVertices, edgeKey } from './geometry';
import type { Mesh, UV } from './protocol';
import type { Score } from './scoring';

function next(i: number) {
  return i % 3 === 2 ? i - 2 : i + 1;
}

// Triangles in the wire mesh are CCW in material space. For each uncut
// edge, join the two corners at each end of the edge. Connected corners
// share a normal, including around the tip of a finite interior score.
function connect(
  index: Uint32Array,
  vertices: number,
  cuts: Map<number, number>,
  marks: Int8Array | null,
) {
  const parent = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) parent[i] = i;
  function root(i: number): number {
    while (true) {
      const p = parent[i] ?? i;
      if (p === i) return i;
      i = parent[i] = parent[p] ?? p;
    }
  }
  const pending = new Map<number, number>();
  for (let i = 0; i < index.length; i++) {
    const j = next(i);
    const u = index[i] ?? 0,
      v = index[j] ?? 0;
    const edge = edgeKey(u, v, vertices);
    const kind = cuts.get(edge);
    if (kind !== undefined) {
      if (!marks || !kind) continue;
      // The barycentric coordinate opposite this edge vanishes on it.
      // All three corners receive the same triplet of signed edge kinds.
      const first = i - (i % 3);
      const opposite = next(j) - first;
      for (let k = first; k < first + 3; k++) marks[3 * k + opposite] = kind;
      continue;
    }
    const other = pending.get(edge);
    if (other === undefined) pending.set(edge, i);
    else {
      parent[root(i)] = root(next(other));
      parent[root(j)] = root(other);
      pending.delete(edge);
    }
  }
  return root;
}

/** Separate normals at scores, imprints and tight elastic bends. Keep a map from each extra
 * render vertex to its simulation vertex for position updates during bending.
 * Signed edge labels distinguish deliberate scores (±1) from pressure
 * imprints (±2) for the depth-tested overlay. Positive labels are valleys.
 */
export function splitPanels(
  mesh: Mesh,
  scores: readonly Score[],
  sharpEdges: readonly number[] = [],
) {
  const vertices = mesh.uvs.length / 2;
  const index = mesh.indices.slice();
  const cuts = new Map<number, number>();
  const marks = scores.length ? new Int8Array(index.length * 3) : null;
  for (const score of scores) {
    const line = creaseVertices(mesh.uvs, score);
    const kind = (score.kind === 'valley' ? 1 : -1) * (score.pressed ? 2 : 1);
    for (let i = 1; i < line.length; i++) {
      const key = edgeKey(line[i - 1] ?? 0, line[i] ?? 0, vertices);
      // Preserve a user-drawn score even if the same hinge acquired memory.
      if (!score.pressed || !cuts.has(key)) cuts.set(key, kind);
    }
  }
  const copies: number[] = [];
  // Zero labels separate the normal fans without drawing a crease or
  // displacing the two copies. An explicit mark always takes precedence.
  for (const edge of sharpEdges) if (!cuts.has(edge)) cuts.set(edge, 0);
  if (cuts.size) {
    const root = connect(index, vertices, cuts, marks);
    const render = new Int32Array(index.length).fill(-1);
    const used = new Uint8Array(vertices);
    for (let i = 0; i < index.length; i++) {
      const sector = root(i);
      const v = index[i] ?? 0;
      let id = render[sector] ?? -1;
      if (id < 0) {
        id = used[v] ? vertices + copies.length : v;
        if (id !== v) copies.push(v);
        used[v] = 1;
        render[sector] = id;
      }
      index[i] = id;
    }
  }
  const count = vertices + copies.length;
  const geometry = new THREE.BufferGeometry();
  const uv = new Float32Array(count * 2);
  uv.set(mesh.uvs);
  copies.forEach((v, i) => {
    uv.set(mesh.uvs.subarray(2 * v, 2 * v + 2), 2 * (vertices + i));
  });
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage),
  );
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return { geometry, copies, marks };
}

function inside(region: UV[], u: number, v: number) {
  let a = region.at(-1);
  if (!a || region.length < 3) return false;
  for (const b of region) {
    if ((b[0] - a[0]) * (v - a[1]) < (b[1] - a[1]) * (u - a[0]) - 1e-10) return false;
    a = b;
  }
  return true;
}

/** Fill one categorical tint per rendered corner. The mesh conforms to
 * panel boundaries, so testing a face centroid excludes adjacent faces
 * that share boundary nodes with a clamp. Pose changes need no rebuild. */
export function clampMasks(
  out: Uint8Array,
  { uvs, indices }: Pick<Mesh, 'uvs' | 'indices'>,
  regions: readonly UV[][],
  hover?: UV[],
) {
  if (!regions.length && !hover) {
    out.fill(0);
    return;
  }
  for (let i = 0; i < indices.length; i += 3) {
    let u = 0,
      v = 0;
    for (let j = i; j < i + 3; j++) {
      const k = 2 * (indices[j] ?? 0);
      u += uvs[k] ?? 0;
      v += uvs[k + 1] ?? 0;
    }
    const state =
      hover && inside(hover, u / 3, v / 3)
        ? 2
        : regions.some((region) => inside(region, u / 3, v / 3))
          ? 1
          : 0;
    out.fill(state, i, i + 3);
  }
}
