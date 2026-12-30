import type { Score } from './scoring';

/** Material point in metres from the front face's lower left corner. */
export type UV = [number, number];
/** Directed crease with a signed rest angle in radians and a moving side. */
export interface Crease {
  a: UV;
  b: UV;
  angle: number;
  side: 1 | -1;
}
/** Display-only snapshot. The material document retains full precision. */
export interface Mesh {
  id: number;
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}
/** Absolute grip displacement from the unloaded position, in metres. */
export type Delta = [number, number, number];
/** A4 precreases. A null horizontal height links C to the intersection of A and B. */
export interface Waterbomb {
  op: 'waterbomb';
  right: number;
  horizontal: number | null;
  line: 'A' | 'B' | 'C';
  angle: number;
}
/** Layout with a resolved intersection and crossbar height in metres. */
export interface Layout extends Waterbomb {
  height: number;
  intersection: UV;
  mask?: number;
  closure?: number;
}
/** A point or a whole material cell fixed to its current position. */
export interface Anchor {
  at: UV;
  panel: boolean;
}
/** Derived information for free folding on a table. */
export interface Bench {
  scores: Score[];
  anchors: Anchor[];
  panels: UV[][];
  fixed: UV[];
  local: boolean;
  moved: boolean;
  contacts: number;
}
/** One atomic user edit. */
export type Op =
  | { op: 'bench' | 'press' | 'settle' }
  | ({ op: 'mark'; inside: UV; guide: 'through' | 'align' } & Score)
  | ({ op: 'score' } & Score)
  | ({ op: 'anchor' } & Anchor)
  | { op: 'pull'; at: UV; path: Delta[] }
  | Waterbomb
  | { op: 'pins'; points: UV[] }
  | { op: 'trace'; a: UV; b: UV }
  | { op: 'select'; line: Waterbomb['line'] }
  | { op: 'collapse'; progress: number }
  | { op: 'crease'; a: UV; b: UV; angle: number }
  | { op: 'fold'; angle: number }
  | { op: 'clear' }
  | { op: 'bend'; at: UV; path: Delta[] }
  | { op: 'release' };
/** The unapplied suffix is preserved when saving and loading. */
export interface FoldDocument {
  version: 1;
  paper: 'a4';
  ops: Op[];
  cursor: number;
}
/** A request before its monotonically increasing transport id is assigned. */
export type Command =
  | { type: 'pull'; at?: UV; delta: Delta; finish: boolean }
  | { type: 'layout'; op: Waterbomb }
  | { type: 'collapse'; progress: number }
  | { type: 'bend'; at?: UV; delta: Delta; hold?: boolean }
  | { type: 'relax' }
  | { type: 'preview'; angle: number }
  | { type: 'commit'; op: Op }
  | { type: 'undo' | 'redo' | 'cancel' }
  | { type: 'load'; document: FoldDocument };
/** Metadata paired with one binary frame of the same request id. */
export interface FrameState {
  bench?: Bench | null;
  type: 'state';
  id: number;
  preview: boolean;
  crease: Crease | null;
  waterbomb: Layout | null;
  pins: UV[];
  bendIssue: string | null;
  solveMs: number;
  residual: number;
  document?: FoldDocument;
}
/** Current application protocol. Handshake mismatches require a refresh. */
export const VERSION = '1.5.0';
/** Parse a full little-endian mesh, validating sizes before creating views. */
export function decodeMesh(buffer: ArrayBuffer): Mesh {
  if (buffer.byteLength < 16) throw new Error('Truncated header');
  const header = new DataView(buffer);
  if (header.getUint32(0, true) !== 0x314d534f) throw new Error('Invalid mesh header');
  const id = header.getUint32(4, true),
    v = header.getUint32(8, true),
    t = header.getUint32(12, true);
  if (v < 3 || t < 1 || buffer.byteLength !== 16 + 20 * v + 12 * t)
    throw new Error('Invalid mesh length');
  const positions = new Float32Array(buffer, 16, 3 * v);
  const uvs = new Float32Array(buffer, 16 + 12 * v, 2 * v);
  const indices = new Uint32Array(buffer, 16 + 20 * v, 3 * t);
  if (
    !positions.every(Number.isFinite) ||
    !uvs.every(Number.isFinite) ||
    indices.some((i) => i >= v)
  )
    throw new Error('Invalid mesh data');
  return { id, positions, uvs, indices };
}
