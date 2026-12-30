import { expect, it } from 'vitest';
import { HEIGHT, WIDTH } from '../src/geometry';
import type { UV } from '../src/protocol';
import { type Score, scoreAnchors, snappedStroke } from '../src/scoring';

const tol = 0.01;
const score = (a: UV, b: UV): Score => ({ a, b, kind: 'valley' });

it('draws either end of the sheet in every order, with reversed and imprecise drags', () => {
  const orders = ['abc', 'acb', 'bac', 'bca', 'cab', 'cba'];
  for (const [edge, exit, middle] of [
    [0.297, 0.087, 0.192],
    [0, 0.21, 0.105],
  ] as const) {
    const strokes = new Map([
      ['a', score([0, edge], [WIDTH, exit])],
      ['b', score([WIDTH, edge], [0, exit])],
      ['c', score([0, middle], [WIDTH, middle])],
    ]);
    for (const order of orders) {
      for (const reverse of [true, false]) {
        for (const jitter of [-0.009, 0.003, 0.009]) {
          const lines: Score[] = [];
          for (const key of order) {
            const chord = strokes.get(key);
            if (!chord) throw new Error('Unknown test stroke');
            const { a, b } = chord;
            const p: UV = [a[0] + 0.006, a[1] + jitter];
            const q: UV = [b[0] - 0.009, b[1] - jitter];
            const result = reverse
              ? snappedStroke(q, p, lines, tol)
              : snappedStroke(p, q, lines, tol);
            expect(result).toEqual(reverse ? [b, a] : [a, b]);
            if (result) lines.push(score(...result));
          }
        }
      }
    }
  }
});

it('uses an arbitrary crossing instead of a nearby sheet guide on both axes', () => {
  const lines = [score([0, 0.06], [WIDTH, 0.27]), score([0, 0.22], [WIDTH, 0.01])];
  const across = snappedStroke([0.003, 0.149], [0.217, 0.143], lines, tol);
  const down = snappedStroke([0.074, 0.291], [0.085, 0.009], lines, tol);
  expect(across?.[0][1]).toBeCloseTo(0.14, 12);
  expect(across?.[1][1]).toBeCloseTo(0.14, 12);
  expect(down?.[0][0]).toBeCloseTo(0.08, 12);
  expect(down?.[1][0]).toBeCloseTo(0.08, 12);
  expect(scoreAnchors(lines)).toContainEqual(across?.[1]);
  expect(scoreAnchors(lines)).toContainEqual(down?.[0]);
});

it('supports free chords, centered or off-center lines and short 45-degree cuts', () => {
  const draw = (a: UV, b: UV) => snappedStroke(a, b, [], tol);
  expect(draw([-0.002, 0.042], [0.159, 0.295])).toEqual([
    [0, 0.042],
    [0.159, HEIGHT],
  ]);
  expect(draw([0.098, -0.003], [0.113, 0.301])).toEqual([
    [WIDTH / 2, 0],
    [WIDTH / 2, HEIGHT],
  ]);
  const horizontal = draw([0, 0.053], [WIDTH, 0.059]);
  expect(horizontal?.[0][1]).toBeCloseTo(0.056, 12);
  expect(horizontal?.[1][1]).toBe(horizontal?.[0][1]);
  expect(draw([0, 0.014], [0.018, 0])).toEqual([
    [0, 0.016],
    [0.016, 0],
  ]);
  const diagonal = draw([0, 0.259], [WIDTH, 0.031]);
  expect(diagonal?.[0][1]).toBeCloseTo(0.25, 12);
  expect(diagonal?.[1][1]).toBeCloseTo(0.04, 12);
});

it('reuses existing endpoints, corner marks and the midpoint of a free chord', () => {
  const line = score([0, 0.035], [WIDTH, 0.095]);
  expect(snappedStroke([0, 0.041], [0.101, HEIGHT], [line], tol)).toEqual([
    line.a,
    [WIDTH / 2, HEIGHT],
  ]);
  expect(snappedStroke([0, 0.059], [WIDTH, 0.071], [line], tol)).toEqual([
    [0, 0.065],
    [WIDTH, 0.065],
  ]);
  expect(snappedStroke([0, 0.085], [WIDTH, 0.089], [], tol)).toEqual([
    [0, 0.087],
    [WIDTH, 0.087],
  ]);
});

it('keeps guides bounded, unique and independent of mutable callers', () => {
  const lines = [
    score([0, 0.18], [WIDTH, 0.01]),
    score([0, 0.04], [WIDTH, 0.21]),
    score([0, 0.22], [WIDTH, 0.05]),
  ];
  const marks = scoreAnchors(lines);
  expect(marks.length).toBeLessThanOrEqual(16);
  expect(new Set(marks.map((p) => p.join(','))).size).toBe(marks.length);
  for (const [x, y] of marks) expect(x === 0 || y === 0 || x === WIDTH || y === HEIGHT).toBe(true);
  for (const point of marks) point[0] = -1;
  expect(scoreAnchors(lines)).toContainEqual([0, HEIGHT]);
});

it('rejects invalid, same-edge and repeated chords and respects the corner tolerance', () => {
  const a: UV = [0, HEIGHT],
    b: UV = [WIDTH, 0.087];
  expect(snappedStroke([0.0001, HEIGHT], b, [], 0)).toEqual([a, b]);
  expect(snappedStroke([0, 0.01], [0, 0.28], [], tol)).toBeNull();
  expect(snappedStroke([0.005, 0.293], [0.15, HEIGHT], [], tol)).toBeNull();
  expect(snappedStroke([0.08, 0.18], b, [], tol)).toBeNull();
  expect(snappedStroke([0.08, -0.08], b, [], tol)).toBeNull();
  expect(snappedStroke([Number.NaN, HEIGHT], b, [], tol)).toBeNull();
  expect(snappedStroke(a, b, [], Number.POSITIVE_INFINITY)).toBeNull();
  expect(snappedStroke(a, b, [], -1)).toBeNull();
  expect(snappedStroke(a, b, [score(b, a)], tol)).toBeNull();
  // A fresh alignment would incorrectly turn this existing shallow line into a horizontal one.
  expect(
    snappedStroke([0, 0.087], [WIDTH, 0.105], [score([WIDTH, 0.105], [0, 0.087])], tol),
  ).toBeNull();
  expect(snappedStroke([0.003, 0.291], [0.205, 0.091], [score(a, b)], tol)).toBeNull();
});
