import { expect, it } from 'vitest';
import { HEIGHT, WIDTH } from '../src/geometry';
import { alignEdges, type Chord, nearestEdge, snapPoint, through } from '../src/panel-guides';
import type { UV } from '../src/protocol';

const sheet: UV[] = [
  [0, 0],
  [WIDTH, 0],
  [WIDTH, HEIGHT],
  [0, HEIGHT],
];
const triangle: UV[] = [
  [0.04, 0.03],
  [0.16, 0.03],
  [0.04, 0.19],
];

function point(actual: UV | undefined, expected: UV) {
  expect(actual?.[0]).toBeCloseTo(expected[0], 12);
  expect(actual?.[1]).toBeCloseTo(expected[1], 12);
}

function reflect({ a, b }: Chord, p: UV): UV {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  return [2 * (a[0] + t * dx) - p[0], 2 * (a[1] + t * dy) - p[1]];
}

it('aligns adjacent sides and opposite parallel sides on an unmarked sheet', () => {
  const top = nearestEdge(sheet, [0.11, 0.292]);
  const left = nearestEdge(sheet, [0.004, 0.18]);
  const first = alignEdges(sheet, top, left);
  expect(first?.a).toEqual([0, HEIGHT]);
  point(first?.b, [WIDTH, HEIGHT - WIDTH]);
  expect(alignEdges(sheet, left, top)).toEqual(first);
  if (!first) throw new Error('No first crease');
  point(reflect(first, [WIDTH, HEIGHT]), [0, HEIGHT - WIDTH]);
  const other = alignEdges(sheet, 1, 2);
  expect(other?.a).toEqual([WIDTH, HEIGHT]);
  point(other?.b, [0, HEIGHT - WIDTH]);
  expect(alignEdges(sheet, 1, 3)).toEqual({ a: [WIDTH / 2, 0], b: [WIDTH / 2, HEIGHT] });
});

it('constructs a guide only from the chosen edges or material points on a square', () => {
  const square: UV[] = [
    [0, 0],
    [0.2, 0],
    [0.2, 0.2],
    [0, 0.2],
  ];
  expect(alignEdges(square, 1, 3)).toEqual({ a: [0.1, 0], b: [0.1, 0.2] });
  expect(alignEdges(square, 0, 2)).toEqual({ a: [0.2, 0.1], b: [0, 0.1] });
  const line = through(square, [0.037, 0.095], [0.189, 0.136], 0.008);
  if (!line) throw new Error('Expected a non-centred crease');
  point(line.a, [0, 0.095 - (0.037 * 0.041) / 0.152]);
  point(line.b, [0.2, 0.136 + (0.011 * 0.041) / 0.152]);
  expect(snapPoint(square, [0.097, 0.199], 0.005)).toEqual([0.1, 0.2]);
});

it('finds the internal bisector of a scalene triangle with either winding', () => {
  // The sides meeting at B have lengths 120 and 200 mm. The opposite
  // 160 mm side therefore splits into 60 and 100 mm segments.
  for (const panel of [triangle, [...triangle].reverse()]) {
    const fold = alignEdges(panel, 0, 1);
    expect(fold?.a).toEqual([0.16, 0.03]);
    point(fold?.b, [0.04, 0.09]);
  }
});

it('aligns nonadjacent oblique edges even with the supporting intersection far away', () => {
  const panel: UV[] = [
    [0.02, 0.01],
    [0.18, 0.01],
    [0.208, 0.105],
    [0.156, 0.215],
    [0.04, 0.19],
    [0.002, 0.123],
  ];
  const line = alignEdges(panel, 0, 3);
  if (!line) throw new Error('No fold across the hexagon');
  const mapped = reflect(line, [0.098, 0.2025]);
  expect(mapped[1]).toBeCloseTo(0.01, 12);
  expect(mapped[0]).toBeGreaterThan(0.02);
  expect(mapped[0]).toBeLessThan(0.18);
  expect(reflect(line, [0.156, 0.215])[1]).toBeCloseTo(0.01, 12);
  const almostParallel: UV[] = [
    [0, 0],
    [0.21, 0],
    [0.21, 0.2],
    [0, 0.2000000001],
  ];
  const near = alignEdges(almostParallel, 0, 2);
  if (!near) throw new Error('Missing midline');
  const [x, y] = reflect(near, [0.105, 0]);
  expect(x).toBeGreaterThan(0.105);
  expect(y).toBeCloseTo(0.2 + ((0.21 - x) / 0.21) * 1e-10, 12);
});

it('rejects touching or disjoint reflected spans and measures finite edge distances', () => {
  const offset: UV[] = [
    [0, 0],
    [0.05, 0],
    [0.2, 0.15],
    [0.15, 0.16],
  ];
  expect(nearestEdge(offset, [0.2, 0])).toBe(1);
  expect(alignEdges(offset, 0, 2)).toBeNull();
  const touching: UV[] = [
    [0, 0],
    [0.05, 0],
    [0.1, 0.15],
    [0.05, 0.15],
  ];
  expect(alignEdges(touching, 0, 2)).toBeNull();
  expect(nearestEdge(triangle, [0.16, 0.03])).toBe(0);
});

it('snaps to vertices and oblique midpoints, preserving an arbitrary material point', () => {
  const at: UV = [0.077, 0.081];
  const vertex = snapPoint(triangle, [0.046, 0.024], 0.01);
  expect(vertex).toEqual([0.04, 0.03]);
  vertex[0] = -1;
  expect(triangle[0]).toEqual([0.04, 0.03]);
  expect(snapPoint(triangle, at, 0.01)).toEqual(at);
  point(snapPoint(triangle, [0.101, 0.113], 0.01), [0.1, 0.11]);
  const median = through(triangle, [0.046, 0.024], [0.101, 0.113], 0.01);
  expect(median?.a).toEqual([0.04, 0.03]);
  point(median?.b, [0.1, 0.11]);
  const chord = through(triangle, at, [0.12, 0.081], 0.002);
  point(chord?.a, [0.04, 0.081]);
  point(chord?.b, [0.12175, 0.081]);
});

it('clips the whole line to the selected cell and keeps the direction of the drag', () => {
  const a: UV = [0, 0],
    b: UV = [WIDTH, HEIGHT];
  expect(through(sheet, a, b, 0)).toEqual({ a, b });
  expect(through(sheet, b, a, 0)).toEqual({ a: b, b: a });
  const front = through(triangle, [0.089, 0.09], [0.091, 0.09], 0);
  const back = through(triangle, [0.3, 0.09], [-0.03, 0.09], 0);
  point(front?.a, [0.04, 0.09]);
  point(front?.b, [0.115, 0.09]);
  point(back?.a, [0.115, 0.09]);
  point(back?.b, [0.04, 0.09]);
});

it('rejects degenerate strokes, tangencies, malformed cells and invalid indices', () => {
  expect(through(sheet, [0.002, 0.003], [0.005, 0.004], 0.01)).toBeNull();
  expect(through(sheet, [0, 0], [WIDTH, 0], 0)).toBeNull();
  expect(through(sheet, [0, 0], [0.015, -0.023], 0)).toBeNull();
  expect(through(sheet, [0, 0], [Number.NaN, 0.1], 0)).toBeNull();
  expect(through(sheet, [0, 0], [0.1, 0.1], -1)).toBeNull();
  expect(alignEdges(sheet, 1, 1)).toBeNull();
  expect(alignEdges(sheet, -1, 0)).toBeNull();
  expect(alignEdges(sheet, 0, 4)).toBeNull();
  expect(nearestEdge(sheet, [Number.POSITIVE_INFINITY, 0])).toBe(-1);
  const invalid: UV[][] = [
    [],
    [
      [0, 0],
      [0, 0],
      [0.1, 0.1],
    ],
    [
      [0, 0],
      [0.2, 0],
      [0.05, 0.05],
      [0, 0.2],
    ],
  ];
  for (const panel of invalid) {
    expect(through(panel, [0, 0], [0.1, 0.1], 0)).toBeNull();
    expect(nearestEdge(panel, [0, 0])).toBe(-1);
    expect(alignEdges(panel, 0, 1)).toBeNull();
  }
});
