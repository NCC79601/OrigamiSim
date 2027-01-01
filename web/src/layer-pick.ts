import { type Ray, Triangle, Vector3 } from 'three';
import type { Mesh, UV } from './protocol';

type Vertex = { index: number; uv: UV; point: Vector3 };
type Face = [Vertex, Vertex, Vertex];
type Edge = [Vertex, Vertex];
type Cell = {
  polygon: UV[];
  triangles: Face[];
  boundary: Map<number, Edge>;
  vertices: Map<number, Vertex>;
};

/** One double-sided ray hit. Panel indices follow the supplied zero-based order. */
export interface LayerHit {
  panel: number;
  at: UV;
  point: Vector3;
}

// Absorb Float32 wire coordinates at a material boundary without using a
// screen-space snap radius that might also capture an adjacent paper layer.
const epsilon = 5e-8;
const cross = (a: UV, b: UV, p: UV) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

/** Test a material polygon with tolerance for mesh coordinates on the wire. */
export function contains(polygon: UV[], p: UV, tolerance = epsilon) {
  let sign = 0;
  let a = polygon.at(-1);
  if (!a) return false;
  for (const b of polygon) {
    const d = cross(a, b, p);
    if (Math.abs(d) > tolerance * Math.hypot(b[0] - a[0], b[1] - a[1])) {
      if (sign * d < 0) return false;
      sign = Math.sign(d);
    }
    a = b;
  }
  return true;
}

function exactUV(polygon: UV[], p: UV): UV {
  let a = polygon.at(-1);
  if (!a) return p;
  let result = p;
  for (const b of polygon) {
    if (Math.hypot(p[0] - b[0], p[1] - b[1]) <= epsilon) return [...b];
    const x = b[0] - a[0],
      y = b[1] - a[1];
    const t = ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y);
    if (t > 0 && t < 1 && Math.abs(cross(a, b, p)) <= epsilon * Math.hypot(x, y)) {
      result = [a[0] + t * x, a[1] + t * y];
    }
    a = b;
  }
  return result;
}

function materialVertex(cell: Cell, vertex: Vertex) {
  const known = cell.vertices.get(vertex.index);
  if (known) return known;
  const result = { ...vertex, uv: exactUV(cell.polygon, vertex.uv) };
  cell.vertices.set(vertex.index, result);
  return result;
}

function addEdge(cell: Cell, a: Vertex, b: Vertex, count: number) {
  const key = Math.min(a.index, b.index) * count + Math.max(a.index, b.index);
  // Edges shared by two triangles of the same cell are interior.
  if (!cell.boundary.delete(key)) cell.boundary.set(key, [a, b]);
}

function materialPoint(face: Face, weights: Vector3): UV {
  const [a, b, c] = face;
  return [
    a.uv[0] * weights.x + b.uv[0] * weights.y + c.uv[0] * weights.z,
    a.uv[1] * weights.x + b.uv[1] * weights.y + c.uv[1] * weights.z,
  ];
}

// Use the actual subdivided perimeter. A polygon corner-to-corner chord
// can leave the paper when a boundary bends around another layer.
function closestEdge(cell: Cell, ray: Ray) {
  let best = Infinity,
    depth = Infinity;
  let at: UV | undefined;
  const point = new Vector3(),
    onRay = new Vector3(),
    onEdge = new Vector3();
  for (const [a, b] of cell.boundary.values()) {
    ray.distanceSqToSegment(a.point, b.point, onRay, onEdge);
    const d = onRay.distanceToSquared(onEdge),
      z = onRay.distanceToSquared(ray.origin);
    if (d > best || (d === best && z >= depth)) continue;
    const length = a.point.distanceTo(b.point);
    if (!length) continue;
    const t = Math.min(1, a.point.distanceTo(onEdge) / length);
    at = [a.uv[0] + t * (b.uv[0] - a.uv[0]), a.uv[1] + t * (b.uv[1] - a.uv[1])];
    point.copy(onEdge);
    best = d;
    depth = z;
  }
  return at ? { at: exactUV(cell.polygon, at), point, distanceSq: best } : null;
}

function intersections(cell: Cell, ray: Ray) {
  const point = new Vector3(),
    weights = new Vector3();
  const hits: { point: Vector3; at: UV }[] = [];
  for (const face of cell.triangles) {
    const [a, b, c] = face;
    if (!ray.intersectTriangle(a.point, b.point, c.point, false, point)) continue;
    if (!Triangle.getBarycoord(point, a.point, b.point, c.point, weights)) continue;
    const at = exactUV(cell.polygon, materialPoint(face, weights));
    // A shared mesh edge belongs to several triangles but represents one
    // material location. Coincident folds with different UVs remain distinct.
    if (hits.some((h) => Math.hypot(at[0] - h.at[0], at[1] - h.at[1]) <= epsilon)) continue;
    hits.push({ point: point.clone(), at });
  }
  return hits.sort(
    (a, b) => a.point.distanceToSquared(ray.origin) - b.point.distanceToSquared(ray.origin),
  );
}

function barycentric([a, b, c]: Face, p: UV) {
  const area = cross(a.uv, b.uv, c.uv);
  return new Vector3(cross(b.uv, c.uv, p), cross(c.uv, a.uv, p), cross(a.uv, b.uv, p)).divideScalar(
    area,
  );
}

function worldPoint(face: Face, w: Vector3) {
  return face[0].point
    .clone()
    .multiplyScalar(w.x)
    .addScaledVector(face[1].point, w.y)
    .addScaledVector(face[2].point, w.z);
}

/** Portion of a segment inside a triangle, given the endpoint barycentric
 * coordinates. Weights vary linearly in either UV or screen space. */
export function clipInterval(from: Vector3, to: Vector3) {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 3; i++) {
    const x = from.getComponent(i),
      y = to.getComponent(i);
    if (x < -1e-10 && y < -1e-10) return;
    if (x < -1e-10) lo = Math.max(lo, x / (x - y));
    if (y < -1e-10) hi = Math.min(hi, x / (x - y));
  }
  return lo <= hi ? ([lo, hi] as const) : undefined;
}

function clip(face: Face, a: UV, b: UV, samples: { t: number; point: Vector3 }[]) {
  const from = barycentric(face, a),
    to = barycentric(face, b);
  const span = clipInterval(from, to);
  if (!span) return;
  for (const t of span) {
    const w = from.clone().lerp(to, t);
    samples.push({ t, point: worldPoint(face, w) });
  }
}

/** Material cells and their current positions on the deformed sheet. */
export class LayerPick {
  private readonly cells: Cell[];
  private readonly vertices: Vertex[];
  private readonly uvs: Float32Array;
  private readonly indices: Uint32Array;
  private revision = 0;

  /** The pose number lets cached overlays track motion on fixed topology. */
  get pose() {
    return this.revision;
  }

  /** Refit shared vertex positions when material coordinates and connectivity match. */
  refit(mesh: Mesh) {
    if (
      this.uvs.length !== mesh.uvs.length ||
      this.indices.length !== mesh.indices.length ||
      !mesh.indices.every((v, i) => this.indices[i] === v) ||
      !mesh.uvs.every((v, i) => this.uvs[i] === v)
    )
      return false;
    for (const v of this.vertices) v.point.fromArray(mesh.positions, 3 * v.index);
    this.revision++;
    return true;
  }

  /** Assign whole triangles by their material centroids, independent of depth. */
  constructor(mesh: Mesh, panels: UV[][]) {
    const vertices: Vertex[] = Array.from({ length: mesh.uvs.length / 2 }, (_, i) => ({
      index: i,
      uv: [mesh.uvs[2 * i] ?? 0, mesh.uvs[2 * i + 1] ?? 0],
      point: new Vector3().fromArray(mesh.positions, 3 * i),
    }));
    this.vertices = vertices;
    this.uvs = mesh.uvs.slice();
    this.indices = mesh.indices.slice();
    this.cells = panels.map((polygon) => ({
      polygon,
      triangles: [],
      boundary: new Map(),
      vertices: new Map(),
    }));
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = vertices[mesh.indices[i] ?? -1],
        b = vertices[mesh.indices[i + 1] ?? -1],
        c = vertices[mesh.indices[i + 2] ?? -1];
      if (!a || !b || !c) throw new Error('Invalid material vertex');
      const center: UV = [(a.uv[0] + b.uv[0] + c.uv[0]) / 3, (a.uv[1] + b.uv[1] + c.uv[1]) / 3];
      const cell = this.cells.find(({ polygon }) => contains(polygon, center));
      if (!cell) continue;
      const face: Face = [
        materialVertex(cell, a),
        materialVertex(cell, b),
        materialVertex(cell, c),
      ];
      cell.triangles.push(face);
      addEdge(cell, face[0], face[1], vertices.length);
      addEdge(cell, face[1], face[2], vertices.length);
      addEdge(cell, face[2], face[0], vertices.length);
    }
  }

  private cell(panel: number) {
    const cell = this.cells[panel];
    if (!cell) throw new RangeError('Unknown material panel');
    return cell;
  }

  /** Distinct material hits from the viewer into the stack. A bent panel
   * can appear several times before any permanent crease is made. */
  hits(ray: Ray): LayerHit[] {
    const hits: LayerHit[] = [];
    this.cells.forEach((cell, panel) => {
      const samples = intersections(cell, ray);
      for (const h of samples) hits.push({ panel, ...h });
      if (!samples.length) {
        const edge = closestEdge(cell, ray);
        if (edge && edge.distanceSq <= epsilon * epsilon)
          hits.push({ panel, at: edge.at, point: edge.point });
      }
    });
    return hits.sort(
      (a, b) => a.point.distanceToSquared(ray.origin) - b.point.distanceToSquared(ray.origin),
    );
  }

  /** Follow a locked panel through occluders. Beyond its silhouette, use
   * the material boundary point closest to the forward ray in world space.
   * A material reference disambiguates overlapping parts of the same panel.
   */
  trace(panel: number, ray: Ray, near?: UV): UV {
    const cell = this.cell(panel);
    const samples = intersections(cell, ray);
    if (near && samples.length > 1) {
      const distance = (p: UV) => (p[0] - near[0]) ** 2 + (p[1] - near[1]) ** 2;
      samples.sort((a, b) => distance(a.at) - distance(b.at));
    }
    const sample = samples[0] ?? closestEdge(cell, ray);
    if (!sample) throw new RangeError('Panel has no pickable triangles');
    return sample.at;
  }

  /** Closest material vertex of this panel, including shared boundary nodes.
   * Ties use the first vertex in the simulation mesh.
   */
  node(panel: number, at: UV): UV {
    let best = Infinity;
    let nearest: Vertex | undefined;
    for (const vertex of this.cell(panel).vertices.values()) {
      const d = (vertex.uv[0] - at[0]) ** 2 + (vertex.uv[1] - at[1]) ** 2;
      if (d < best || (d === best && nearest && vertex.index < nearest.index)) {
        best = d;
        nearest = vertex;
      }
    }
    if (!nearest) throw new RangeError('Panel has no material vertices');
    return [...nearest.uv];
  }

  /** Lift the in-panel portion of a material segment, including every bend. */
  path(panel: number, a: UV, b: UV): Vector3[] {
    const cell = this.cell(panel);
    const start = exactUV(cell.polygon, a),
      end = exactUV(cell.polygon, b);
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    // Point handles are redrawn at every pointer move and require just
    // one containing triangle, even at an edge shared by several faces.
    if (length === 0) {
      for (const face of cell.triangles) {
        const w = barycentric(face, start);
        if (Math.min(w.x, w.y, w.z) >= -1e-10) return [worldPoint(face, w)];
      }
      return [];
    }
    const samples: { t: number; point: Vector3 }[] = [];
    for (const face of cell.triangles) clip(face, start, end, samples);
    samples.sort((p, q) => p.t - q.t);
    const points: Vector3[] = [];
    let last = 0;
    for (const { t, point } of samples) {
      if (points.length && (t - last) * length <= epsilon) continue;
      points.push(point);
      last = t;
    }
    return points;
  }

  /** Packed material coordinates matching the triangles returned by faces(). */
  materialUVs(panel: number): Float32Array {
    const faces = this.cell(panel).triangles;
    const uvs = new Float32Array(6 * faces.length);
    let offset = 0;
    for (const face of faces) {
      for (const vertex of face) {
        uvs.set(vertex.uv, offset);
        offset += 2;
      }
    }
    return uvs;
  }

  /** Packed non-indexed world coordinates of the panel's actual triangles. */
  faces(panel: number): Float32Array {
    const faces = this.cell(panel).triangles;
    const positions = new Float32Array(9 * faces.length);
    let offset = 0;
    for (const face of faces)
      for (const { point } of face) {
        point.toArray(positions, offset);
        offset += 3;
      }
    return positions;
  }
}
