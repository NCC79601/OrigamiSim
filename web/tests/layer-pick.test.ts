import { Ray, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { LayerPick } from '../src/layer-pick';
import type { Mesh, UV } from '../src/protocol';

const down = (x: number, y: number) => new Ray(new Vector3(x, y, 1), new Vector3(0, 0, -1));
const left: UV[] = [
  [0, 0],
  [0.1, 0],
  [0.1, 0.1],
  [0, 0.1],
];
const right: UV[] = [
  [0.1, 0.1],
  [0.2, 0.1],
  [0.2, 0],
  [0.1, 0],
];
const whole: UV[] = [
  [0, 0],
  [0.2, 0],
  [0.2, 0.1],
  [0, 0.1],
];

// The right panel folds back over the left, with one millimetre of clearance
// at their projected centres. The two cells have opposite polygon winding.
function folded(): Mesh {
  return {
    id: 1,
    uvs: new Float32Array([0, 0, 0.1, 0, 0.2, 0, 0, 0.1, 0.1, 0.1, 0.2, 0.1]),
    positions: new Float32Array([
      0, 0, 0, 0.1, 0, 0, 0, 0, 0.002, 0, 0.1, 0, 0.1, 0.1, 0, 0, 0.1, 0.002,
    ]),
    indices: new Uint32Array([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]),
  };
}

it('refits shared vertices but requires a rebuild after remeshing', () => {
  const mesh = folded();
  const pick = new LayerPick(mesh, [left, right]);
  const ray = down(0.05, 0.05);
  const old = pick.hits(ray);
  const changed = folded();
  changed.positions[8] = -0.01;
  changed.positions[17] = -0.01;
  expect(pick.refit(changed)).toBe(true);
  expect(pick.hits(ray).map((h) => h.panel)).toEqual([0, 1]);
  expect(pick.path(1, [0.15, 0.05], [0.15, 0.05])[0]?.z).toBeCloseTo(-0.005, 7);
  expect(old[0]?.point.z).toBeCloseTo(0.001, 8);
  const other = folded();
  other.indices.reverse();
  expect(pick.refit(other)).toBe(false);
  mesh.uvs[0] = 0.05;
  expect(pick.refit(mesh)).toBe(false);
  expect(pick.pose).toBe(1);
});

it('orders two-sided hits by depth and keeps distinct folds of an unscored cell', () => {
  const mesh = folded();
  const pick = new LayerPick(mesh, [left, right]);
  const ray = down(0.05, 0.05);
  const hits = pick.hits(ray);
  expect(hits.map((h) => h.panel)).toEqual([1, 0]);
  expect(hits[0]?.point.z).toBeCloseTo(0.001, 8);
  expect(hits[0]?.at[0]).toBeCloseTo(0.15, 7);
  expect(hits[1]?.at[0]).toBeCloseTo(0.05, 7);
  expect(hits[1]?.point.z).toBe(0);
  const below = new Ray(new Vector3(0.05, 0.05, -1), new Vector3(0, 0, 1));
  expect(pick.hits(below).map((h) => h.panel)).toEqual([0, 1]);
  expect(pick.hits(new Ray(ray.origin, below.direction))).toEqual([]);
  const same = new LayerPick(mesh, [whole]).hits(ray);
  expect(same).toHaveLength(2);
  expect(same[0]?.at[0]).toBeCloseTo(0.15, 7);
  expect(same[1]?.at[0]).toBeCloseTo(0.05, 7);
  const blank = new LayerPick(mesh, [whole]);
  expect(blank.trace(0, below, same[0]?.at)[0]).toBeCloseTo(0.15, 7);
  expect(blank.trace(0, ray, same[1]?.at)[0]).toBeCloseTo(0.05, 7);
  expect(blank.hits(down(mesh.positions[3] ?? 0, 0.05))).toHaveLength(1);
});

it('keeps tracing the selected hidden face and uses its own perimeter on a miss', () => {
  const mesh = folded();
  mesh.positions[15] = 0.025;
  mesh.positions[6] = 0.025;
  const pick = new LayerPick(mesh, [left, right]);
  const oblique = new Ray(
    new Vector3(0.01, 0.075, 0.25),
    new Vector3(0.04, -0.025, -0.25).normalize(),
  );
  const at = pick.trace(0, oblique);
  expect(at[0]).toBeCloseTo(0.05, 7);
  expect(at[1]).toBeCloseTo(0.05, 7);
  const miss = down(0.01, 0.044);
  expect(pick.hits(miss).map((h) => h.panel)).toEqual([0]);
  const edge = pick.trace(1, miss);
  expect(edge[0]).toBe(0.2);
  expect(edge[1]).toBeCloseTo(0.044, 7);
  expect(pick.faces(1)).toEqual(
    new Float32Array([
      0.1, 0, 0, 0.025, 0, 0.002, 0.025, 0.1, 0.002, 0.1, 0, 0, 0.025, 0.1, 0.002, 0.1, 0.1, 0,
    ]),
  );
  expect(() => pick.trace(2, miss)).toThrow(RangeError);
});

it('clips a line to the locked cell and follows the actual bends and shared triangle vertices', () => {
  const mesh = folded();
  const pick = new LayerPick(mesh, [whole]);
  const path = pick.path(0, [0, 0.05], [0.2, 0.05]);
  expect(path).toHaveLength(5);
  expect(path[2]?.x).toBeCloseTo(0.1, 7);
  expect(path[2]?.z).toBeCloseTo(0, 7);
  expect(path[3]?.z).toBeCloseTo(0.001, 7);
  expect(path[4]?.z).toBeCloseTo(0.002, 7);
  const boundary = pick.path(0, [0.2, 0], [0, 0]);
  expect(boundary).toHaveLength(3);
  expect(boundary[0]?.z).toBeCloseTo(0.002, 7);
  expect(boundary[1]?.x).toBeCloseTo(0.1, 7);
  expect(boundary[2]?.x).toBe(0);
  const split = new LayerPick(mesh, [left, right]);
  const hidden = split.path(0, [-0.04, 0.05], [0.18, 0.05]);
  expect(hidden).toHaveLength(3);
  expect(hidden.every((p) => Math.abs(p.z) < 1e-10)).toBe(true);
  expect(hidden.at(-1)?.x).toBeCloseTo(0.1, 7);
  expect(split.path(1, [0.15, 0.025], [0.15, 0.025])).toHaveLength(1);
  expect(split.path(1, [0, 0.01], [0.04, 0.02])).toEqual([]);
});

it('uses subdivided boundary edges rather than a straight line between polygon corners', () => {
  const mesh = folded();
  mesh.positions = new Float32Array([
    0, 0, 0, 0.1, 0, 0, 0.2, 0, 0, 0, 0.1, 0, 0.1, 0.145, 0.015, 0.2, 0.1, 0,
  ]);
  const pick = new LayerPick(mesh, [whole]);
  const at = pick.trace(0, down(0.045, 0.16));
  const along = (0.045 * 0.1 + 0.06 * 0.045) / (0.1 ** 2 + 0.045 ** 2);
  expect(at[0]).toBeCloseTo(0.1 * along, 7);
  expect(at[1]).toBe(0.1);
  expect(pick.path(0, [0, 0.1], [0.2, 0.1])[1]?.z).toBeCloseTo(0.015, 7);
});

it('distinguishes Float32 boundary roundoff from a real miss', () => {
  const mesh = folded();
  mesh.uvs[4] = 0.21;
  mesh.uvs[10] = 0.21;
  mesh.positions = new Float32Array([
    0, 0, 0, 0.1, 0, 0, 0.21, 0, 0, 0, 0.1, 0, 0.1, 0.1, 0, 0.21, 0.1, 0,
  ]);
  const pick = new LayerPick(mesh, [
    [
      [0, 0],
      [0.21, 0],
      [0.21, 0.1],
      [0, 0.1],
    ],
  ]);
  expect(pick.hits(down(0.21, 0.1))[0]?.at).toEqual([0.21, 0.1]);
  expect(pick.hits(down(0.210001, 0.05))).toEqual([]);
  expect(pick.trace(0, down(0.210001, 0.05))[0]).toBe(0.21);
});

it('chooses a real node of the selected cell even when another cell has a closer vertex', () => {
  const mesh = folded();
  mesh.uvs = new Float32Array([...mesh.uvs, 0.106, 0.046]);
  mesh.positions = new Float32Array([...mesh.positions, 0.094, 0.046, 0.00012]);
  mesh.indices = new Uint32Array([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 6, 5, 4, 6, 4, 1, 6]);
  const pick = new LayerPick(mesh, [left, right]);
  const at: UV = [0.099, 0.045];
  const selected = pick.node(0, at);
  expect(selected).toEqual([0.1, 0]);
  expect(pick.node(1, at)[0]).toBeCloseTo(0.106, 7);
  selected[0] = 0;
  expect(pick.node(0, at)).toEqual([0.1, 0]);
  expect(pick.node(0, [0.05, 0.05])).toEqual([0, 0]);
});

it('round-trips each hit in a four-layer accordion to a point on the correct face', () => {
  const panels: UV[][] = [];
  const uvs: number[] = [],
    positions: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= 4; i++) {
    const u = i * 0.05;
    uvs.push(u, 0, u, 0.12);
    const x = (i % 2) * 0.05,
      z = i * 0.001;
    positions.push(x, 0, z, x, 0.12, z);
    if (!i) continue;
    const s = 2 * i;
    indices.push(s - 2, s, s + 1, s - 2, s + 1, s - 1);
    panels.push([
      [u - 0.05, 0],
      [u, 0],
      [u, 0.12],
      [u - 0.05, 0.12],
    ]);
  }
  const mesh = {
    id: 1,
    uvs: new Float32Array(uvs),
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
  const layers = new LayerPick(mesh, panels);
  const ray = down(0.025, 0.06);
  const hits = layers.hits(ray);
  const unscored = new LayerPick(mesh, [
    [
      [0, 0],
      [0.2, 0],
      [0.2, 0.12],
      [0, 0.12],
    ],
  ]);
  const stack = unscored.hits(ray);
  expect(stack).toHaveLength(4);
  expect(stack.map((h) => h.panel)).toEqual([0, 0, 0, 0]);
  for (const sample of stack) {
    const uv = unscored.trace(0, down(0.023, 0.061), sample.at);
    expect(Math.abs(uv[0] - sample.at[0])).toBeCloseTo(0.002, 7);
    expect(uv[1]).toBeCloseTo(0.061, 7);
  }
  expect(hits.map((h) => h.panel)).toEqual([3, 2, 1, 0]);
  for (const h of hits) {
    expect(h.at[0]).toBeCloseTo((h.panel + 0.5) * 0.05, 7);
    const at = layers.trace(h.panel, ray);
    const point = layers.path(h.panel, at, at)[0];
    expect(point?.distanceTo(h.point)).toBeLessThan(1e-10);
  }
});
