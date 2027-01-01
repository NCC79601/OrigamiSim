import { expect, it } from 'vitest';
import { PointStroke, pressMode } from '../src/pressure';
import type { UV } from '../src/protocol';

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
