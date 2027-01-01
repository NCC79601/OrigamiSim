import { expect, it } from 'vitest';
import { stepName } from '../src/history';
import { PointStroke, pressMode, StackStroke } from '../src/pressure';
import type { Mesh, UV } from '../src/protocol';

const free = { held: null, spread: false };
const panel: UV[] = [
  [0, 0],
  [0.1, 0],
  [0.1, 0.2],
  [0, 0.2],
];

it('keeps explicit flap, layered and held actions distinct from local pressure', () => {
  expect(pressMode(free, false, true)).toBe('point');
  expect(pressMode(free, false, false)).toBe('flap');
  expect(pressMode(free, true, true)).toBe('layer');
  expect(pressMode({ ...free, grips: [[0.03, 0.1]] }, true, true)).toBe('held');
  expect(pressMode({ ...free, spread: true }, false, true)).toBe('guided');
  expect(
    pressMode(
      { ...free, held: { op: 'edge', at: [0, 0.1], target: [0.2, 0.1], progress: 1 } },
      false,
      true,
    ),
  ).toBe('guided');
  expect(pressMode({ ...free, hand: { at: [0, 0], lift: 1, spread: 0 } }, false, true)).toBe(
    'guided',
  );
});
it('treats a click with jitter as one footprint, then samples a deliberate short stroke', () => {
  const stroke = new PointStroke([0.04, 0.1], [panel], 0.022);
  stroke.add([0.041, 0.1], 0.001);
  expect(stroke.operation()).toEqual({
    op: 'dab',
    balanced: true,
    isotropic: true,
    path: [[0.04, 0.1]],
    radius: 0.022,
  });
  for (const x of [0.043, 0.045, 0.046]) expect(stroke.add([x, 0.1], 0.002)).toBe(true);
  expect(stroke.operation().path).toEqual([
    [0.04, 0.1],
    [0.043, 0.1],
    [0.046, 0.1],
  ]);
});
it('never bridges a gap, an adjacent material face, or distant depths of the same face', () => {
  for (const exit of [null, [0.1001, 0.1], [0.082, 0.1]] as const) {
    const stroke = new PointStroke([0.099, 0.1], [panel], 0.022);
    expect(stroke.add(exit && [...exit], 0.001)).toBe(false);
    expect(stroke.add([0.095, 0.1], 0.002)).toBe(false);
    expect(stroke.operation().path).toEqual([[0.099, 0.1]]);
  }
});
it('bounds a long pass even in an undivided sheet', () => {
  const stroke = new PointStroke([0.05, 0.1], [], 0.008);
  for (let i = 0; i < 900; i++) stroke.add([i % 2 === 0 ? 0.052 : 0.05, 0.1], 0.002);
  expect(stroke.operation().path).toHaveLength(600);
});
it('uses the first interior sample to resolve shared edges regardless of panel order', () => {
  const right: UV[] = panel.map(([x, y]) => [x + 0.1, y]);
  for (const panels of [
    [panel, right],
    [right, panel],
  ]) {
    const stroke = new PointStroke([0.1, 0.08], panels, 0.022);
    expect(stroke.add([0.103, 0.08], 0.003)).toBe(true);
    expect(stroke.add([0.099, 0.08], 0.004)).toBe(false);
    expect(stroke.active).toBe(false);
    expect(stroke.operation().path).toEqual([
      [0.1, 0.08],
      [0.103, 0.08],
    ]);
  }
});

it('requires explicit stack mode with a free Hold gesture', () => {
  const held = { ...free, grips: [[0.02, 0.1] as UV] };
  expect(pressMode(held, false, true, 'stack')).toBe('stack');
  expect(pressMode(held, false, true)).toBe('held');
  expect(pressMode(held, false, true, 'squeeze')).toBe('squeeze');
  expect(pressMode(free, false, true, 'squeeze')).toBe('point');
  expect(pressMode({ ...held, guided: true }, false, true, 'squeeze')).toBe('held');
  expect(pressMode(free, false, true, 'stack')).toBe('point');
  expect(pressMode({ ...held, guided: true }, false, true, 'stack')).not.toBe('stack');
  expect(
    pressMode({ ...held, hand: { at: [0, 0], lift: 1, spread: 0 } }, false, true, 'stack'),
  ).toBe('guided');
  expect(
    pressMode(
      { ...held, held: { op: 'edge', at: [0, 0], target: [0.2, 0], progress: 1 } },
      false,
      true,
      'stack',
    ),
  ).toBe('guided');
});

// Two projected strips. The right one faces away from the camera. In
// material space the near ends are separated by most of the original sheet.
function strips(start: number, radius = 0.01) {
  const mesh: Mesh = {
    id: 1,
    positions: new Float32Array([
      0,
      0,
      1,
      5,
      0,
      1,
      5,
      2,
      1,
      0,
      2,
      1,
      start,
      0,
      0,
      12,
      0,
      0,
      12,
      2,
      0,
      start,
      2,
      0,
    ]),
    uvs: new Float32Array(16),
    indices: new Uint32Array([4, 6, 5, 4, 7, 6, 0, 1, 2, 0, 2, 3]),
  };
  return new StackStroke([0.001, 0.1], radius, mesh, (p) => p);
}
const pick = (x: number): UV => [x <= 5 ? x / 1000 : 0.2 - x / 1000, 0.1];

it.each([4, 5])('accepts touching or overlapping sheets starting at pixel %i', (x) => {
  const stroke = strips(x);
  stroke.trace(1, 1, 10, 0, 1000, pick);
  expect(stroke.active).toBe(true);
  const op = stroke.operation();
  expect(op.op).toBe('iron');
  expect(stepName(op)).toBe('Press stack');
  expect(op.path.at(-1)?.[0]).toBeCloseTo(0.189, 9);
  expect(op.path.every(([u]) => u < 0.01 || u > 0.18)).toBe(true);
});

it('stops at a subpixel air gap even when no regular sample falls inside', () => {
  const stroke = strips(5.01);
  stroke.trace(1, 1, 10, 0, 1000, pick);
  expect(stroke.active).toBe(false);
  stroke.trace(11, 1, -8, 0, 1000, pick);
  expect(stroke.operation().path.at(-1)?.[0]).toBeCloseTo(0.005, 9);
  expect(stroke.operation().path.every(([u]) => u <= 0.005)).toBe(true);
});

it('keeps taps, stops on missing ray hits and caps long stack strokes', () => {
  const tap = strips(4, 0.08);
  tap.trace(1, 1, 0, 0, 1000, pick);
  expect(tap.operation()).toEqual({ op: 'iron', radius: 0.08, path: [[0.001, 0.1]] });
  expect(tap.operation(true)).toEqual({ ...tap.operation(), keep: true });
  expect(stepName(tap.operation(true))).toBe('Press and hold');
  tap.trace(1, 1, 10, 0, 1000, () => null);
  expect(tap.active).toBe(false);
  const stroke = strips(4, 0.004);
  for (let i = 0; i < 200; i++) {
    stroke.trace(1, 1, 10, 0, 1000, pick);
    stroke.trace(11, 1, -10, 0, 1000, pick);
  }
  expect(stroke.active).toBe(false);
  expect(stroke.operation().path).toHaveLength(600);
});
