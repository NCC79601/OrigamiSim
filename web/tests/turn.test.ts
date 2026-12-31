import { Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { standingSheet, stepName } from '../src/history';
import { LayerPick } from '../src/layer-pick';
import type { Op, UV } from '../src/protocol';
import { bisectFan, type FoldPoint, foldAnchors, foldAxis, makeTurn, snapFold } from '../src/turn';

const pin = (x: number, y: number, z = 0): FoldPoint => ({
  at: [x, y],
  point: new Vector3(x, y, z),
});
const a = pin(0, 0.1),
  b = pin(0.2, 0.1),
  seed = pin(0.04, 0.18);
it('retains the standing view through edits and respects the history cursor', () => {
  const turn = makeTurn([a, b], [], -90, 'sheet', false, false);
  if (!turn) throw Error('Invalid turn');
  const check = (ops: Op[], cursor = ops.length) =>
    standingSheet({ version: 2, paper: 'square', ops, cursor });
  const edited: Op[] = [turn, { op: 'anchor', at: seed.at, panel: false }, { op: 'settle' }];
  expect(check(edited)).toBe(true);
  expect(check(edited, 0)).toBe(false);
  for (const end of [
    { op: 'unfold' },
    { op: 'bench' },
    { op: 'flip' },
    { ...turn, angle: Math.PI },
  ] as const) {
    expect(check([...edited, end])).toBe(false);
    expect(check([...edited, end], edited.length)).toBe(true);
  }
});

describe('projected fold geometry', () => {
  it('uses world positions to match across material panels, preserving the UV picks', () => {
    const start = pin(0.2, 0.2),
      end = pin(0, 0);
    start.point.set(0, 0.2, 0.001);
    end.point.set(0.1, 0.2, 0.005);
    const axis = foldAxis(start.point, end.point, true);
    expect(axis?.side(new Vector3(0.05, 0, 1))).toBeCloseTo(0);
    const op = makeTurn([start, end], [seed], -180, 'flap', true, true);
    expect(op).toEqual({
      op: 'turn',
      a: [0.2, 0.2],
      b: [0, 0],
      points: [seed.at],
      angle: -Math.PI,
      scope: 'flap',
      match: true,
      inside: true,
    });
    if (!op) throw Error('Expected a fold');
    expect(stepName(op)).toContain('Fold inside');
    start.at[0] = 0;
    expect(op.a).toEqual([0.2, 0.2]);
  });
  it('rejects ambiguous projections, missing seeds and seeds across a fold', () => {
    expect(foldAxis(a.point, pin(0, 0.1, 0.05).point, false)).toBeNull();
    expect(foldAxis(a.point, pin(0.00009, 0.1).point, false)).toBeNull();
    for (const points of [[], [b], [seed, pin(0.12, 0.04)], Array(9).fill(seed)]) {
      expect(makeTurn([a, b], points, 180, 'flap', false, false)).toBeNull();
    }
    for (const angle of [0, 1e-10, 181, -182, NaN]) {
      expect(makeTurn([a, b], [seed], angle, 'stack', false, false)).toBeNull();
    }
  });
  it('allows seedless sheet rotation and removes stale Inside on a partial lift', () => {
    expect(makeTurn([a, b], [], 90, 'sheet', false, true)).toEqual({
      op: 'turn',
      scope: 'sheet',
      angle: Math.PI / 2,
      a: a.at,
      b: b.at,
      points: [],
    });
    const op = makeTurn([a, b], [seed, pin(0.13, 0.15)], 45, 'stack', false, true);
    expect(op?.inside).toBeUndefined();
    expect(op?.points).toHaveLength(2);
  });
  it('locates the perimeter and edge midpoints of a transformed, nonsquare panel', () => {
    const uv: UV[] = [
      [0, 0],
      [0.21, 0],
      [0.21, 0.297],
      [0, 0.297],
    ];
    const mesh = {
      id: 1,
      uvs: Float32Array.from(uv.flat()),
      indices: new Uint32Array([0, 1, 2, 2, 3, 0]),
      positions: Float32Array.from(uv.flatMap(([x, y]) => [0.21 - x, y, 0.004])),
    };
    const anchors = foldAnchors(new LayerPick(mesh, [uv]), [uv]);
    expect(anchors).toHaveLength(9);
    const candidates = (shift: number) =>
      foldAnchors(new LayerPick(mesh, [uv]), [uv], new Vector3(0.21 - shift, 0, 0))
        .filter((p) => p.bisector)
        .map((p) => p.at);
    expect(candidates(0.0002)).toEqual(bisectFan(uv, 0));
    expect(candidates(0.002)).toEqual([]);
    const ray = new Ray(new Vector3(0.215, 0.1485, 1), new Vector3(0, 0, -1));
    const result = snapFold(
      ray,
      anchors,
      () => 2000,
      () => true,
    );
    expect(result?.at).toEqual([0, 0.1485]);
    expect(
      snapFold(
        ray,
        anchors,
        () => 3000,
        () => true,
      ),
    ).toBeUndefined();
    expect(
      snapFold(
        ray,
        anchors,
        () => 2000,
        () => false,
      ),
    ).toBeUndefined();
  });
  it('prefers the nearest visible point under a coincident projection from either side', () => {
    const above = pin(0.1, 0.05, 0.0002),
      below = pin(0.1, 0.05);
    const ray = (z: number) => new Ray(new Vector3(0.1, 0.05, z), new Vector3(0, 0, -z));
    expect(
      snapFold(
        ray(1),
        [below, above],
        () => 1000,
        () => true,
      ),
    ).toBe(above);
    expect(
      snapFold(
        ray(-1),
        [above, below],
        () => 1000,
        () => true,
      ),
    ).toBe(below);
  });
});

it('bisects both corner sectors on a square, independently of scale and winding', () => {
  for (const size of [0.08, 0.2]) {
    const quad: UV[] = [
      [size, size],
      [0, size],
      [0, 0],
      [size, 0],
    ];
    const [a, b] = bisectFan(quad, 0);
    expect(a?.[0]).toBe(0);
    expect(a?.[1]).toBeCloseTo(size * (2 - Math.SQRT2), 12);
    expect(b?.[0]).toBeCloseTo(size * (2 - Math.SQRT2), 12);
    expect(b?.[1]).toBe(0);
    expect(bisectFan(quad.reverse(), 3)).toEqual([b, a]);
  }
  expect(bisectFan([], 0)).toEqual([]);
});
