import type { Score } from './scoring';

/** Material point in metres from the front face's lower left corner. */
export type UV = [number, number];
/** Display-only snapshot. The material document retains full precision. */
export interface Mesh {
  id: number;
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}
/** Absolute grip displacement from the unloaded position, in metres. */
export type Delta = [number, number, number];
/** Increasingly compliant fingertip settings. A missing value means firm. */
export type Touch = 'soft' | 'light' | 'fine' | 'feather';
/** Starting stock for a blank page. */
export type Stock = 'square' | 'a4';
/** Distributed hand constraint. No fold axis is supplied. */
export interface EdgeGrip {
  op: 'edge';
  at: UV;
  target: UV;
  progress: number;
  /** Balance the stock grid before lifting an unmarked sheet. */
  alternating?: boolean;
}
/** A material point under the hand, with a user-selected alignment target. */
export interface PointGrip {
  op: 'point';
  at: UV;
  target: UV;
  progress: number;
}
/** A material-space stroke on a curved surface. */
export interface Sweep {
  op: 'sweep';
  path: UV[];
  release?: boolean;
  refine?: boolean;
  directional?: boolean;
  /** Keep the grip until the measured bend has pressure memory. */
  autoRelease?: boolean;
  /** Zero-based starts of disconnected trails after the first. */
  breaks?: number[];
}
/** A point or a whole material cell fixed to its current position. */
export interface Anchor {
  at: UV;
  panel: boolean;
  exact?: boolean;
}
/** Measured and remembered dihedral angles of a material run, in radians. */
export interface CreaseRun {
  a: UV;
  b: UV;
  angle: number;
  rest: number;
  pressed: boolean;
}
/** Geometric travel about a projected line. The picks are in material metres. */
export interface Turn {
  op: 'turn';
  a: UV;
  b: UV;
  points: UV[];
  angle: number;
  scope: 'flap' | 'stack' | 'sheet';
  match?: boolean;
  inside?: boolean;
}
/** Derived information for free folding on a table. */
export interface Bench {
  guided?: boolean;
  paper: Stock;
  held: EdgeGrip | PointGrip | null;
  back: boolean;
  spread: boolean;
  imprints: Score[];
  /** Measured sharp turns with signed pressure coverage under a closed grip. */
  ridge?: { a: UV; b: UV; pressed: boolean }[];
  scores: Score[];
  anchors: (Anchor & { region?: UV[]; height?: number })[];
  panels: UV[][];
  /** Paused finger locations in material space. */
  grips?: UV[];
  stacks?: UV[][][];
  lips?: { at: UV; root: UV; side: UV; other: UV }[];
  hand?: { at: UV; lift: number; spread: number } | null;
  /** Site groups markers in this frame only. Saved operations use the material points. */
  bonds?: { a: UV; b: UV; spot?: boolean; site?: number }[];
  creases?: CreaseRun[];
  fixed: UV[];
  local: boolean;
  moved: boolean;
  contacts: number;
}
/** Local registration and release keep exact material coordinates at one pick. */
export type SpotAction =
  | { op: 'merge'; points: UV[]; stack: true; spot: true }
  | { op: 'split'; points: [UV]; spot: true; group?: false }
  | { op: 'split'; points: UV[]; spot: true; span: true; group?: false };
/** One atomic user edit. */
export type Op =
  | Turn
  | { op: 'bench'; paper?: Stock }
  | {
      op: 'press';
      rework?: boolean;
      supported?: boolean;
      balanced?: boolean;
      refine?: boolean;
      adaptive?: boolean;
      dense?: boolean;
      quality?: boolean;
    }
  | { op: 'resume' | 'settle' | 'flip' | 'palm' | 'reopen' }
  | { op: 'unfold'; quality?: boolean }
  | { op: 'unpin'; raised?: boolean }
  | { op: 'lower'; points: UV[]; adaptive?: boolean; dense?: boolean; quality?: boolean }
  | { op: 'lift' | 'spread'; at: UV; progress: number }
  | { op: 'hold'; at: UV; path: Delta[]; interactive?: boolean }
  | { op: 'span'; points: UV[] }
  | { op: 'fan'; points: [UV, UV, UV] }
  | { op: 'carry'; height: number }
  | { op: 'subdivide'; a: UV; b: UV; sites?: boolean }
  | {
      op: 'move';
      path: Delta[][];
      touch?: Touch;
      steady?: boolean;
      adaptive?: boolean;
      swept?: boolean;
      glide?: boolean;
      forceOnly?: boolean;
      narrow?: boolean;
      packet?: boolean;
      stackGrip?: boolean;
      alignSamples?: boolean;
    }
  | { op: 'pinch'; pairs: [UV, UV][]; gap: number }
  | { op: 'seat'; touch: Touch; gap: number; verified?: false }
  | {
      op: 'seat';
      touch: Touch | 'firm';
      gap: number;
      verified: true;
      transmit?: boolean;
      continueSolve?: boolean;
      rework?: boolean;
    }
  | { op: 'squeeze'; path: UV[]; radius: number; bounded?: boolean }
  | { op: 'iron'; path: UV[]; radius: number; keep?: boolean }
  | { op: 'dab'; balanced?: boolean; isotropic?: boolean; path: UV[]; radius: number }
  | { op: 'letgo'; at?: UV }
  | SpotAction
  | { op: 'merge'; points: UV[]; stack?: boolean }
  | { op: 'split'; points: UV[]; group?: boolean }
  | {
      op: 'refine';
      balanced?: boolean;
      isotropic?: boolean;
      relax?: boolean;
      points: UV[];
      quality?: boolean;
      path?: UV[];
      radius?: number;
    }
  | { op: 'merge' | 'split'; a: UV; b: UV }
  | { op: 'angle'; a: UV; b: UV; angle: number; stack?: boolean }
  | ({ op: 'mark'; inside: UV; guide: 'through' | 'align' } & Score)
  | ({ op: 'score' } & Score)
  | ({ op: 'anchor' } & Anchor)
  | {
      op: 'pull';
      interactive?: boolean;
      at: UV;
      others?: UV[];
      path: Delta[];
      refine?: boolean;
      quality?: boolean;
    }
  | PointGrip
  | EdgeGrip
  | Sweep;
/** The unapplied suffix is preserved when saving and loading. */
export interface FoldDocument {
  version: 2;
  paper: Stock;
  ops: Op[];
  cursor: number;
}
/** A request before its monotonically increasing transport id is assigned. */
export type Command =
  | {
      type: 'pull';
      at?: UV;
      others?: UV[];
      refine?: boolean;
      hold?: boolean;
      via?: Delta[];
      interactive?: boolean;
      quality?: boolean;
      delta: Delta;
      finish: boolean;
    }
  | {
      type: 'preview';
      op: EdgeGrip | PointGrip | Sweep | Extract<Op, { op: 'angle' | 'lift' | 'spread' }>;
    }
  | { type: 'commit'; op: Op }
  | { type: 'seek'; cursor: number }
  | { type: 'undo' | 'redo' | 'cancel' }
  | { type: 'load'; document: FoldDocument };
/** Metadata paired with one binary frame of the same request id. */
export interface FrameState {
  bench: Bench;
  type: 'state';
  id: number;
  preview: boolean;
  solveMs: number;
  residual: number;
  motion?: number[][];
  document?: FoldDocument;
  canResume?: boolean;
  canReopen?: boolean;
}
/** Current application protocol. Handshake mismatches require a refresh. */
export const VERSION = '2.32.0';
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
