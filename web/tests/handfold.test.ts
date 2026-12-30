import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';
import {
  flapTrack,
  STROKES,
  screenAxis,
  standard,
  strokeIndex,
  tuckProgress,
} from '../src/handfold';
import { stepName } from '../src/history';
import { waterbomb } from '../src/layout';
import type { Layout } from '../src/protocol';

it('recognizes only the three material segments in either direction', () => {
  for (const [i, [a, b]] of STROKES.entries()) {
    expect(strokeIndex(a, b)).toBe(i);
    expect(strokeIndex(b, a)).toBe(i);
    expect(stepName({ op: 'trace', a, b })).toBe(`Draw ${'ABC'[i]}`);
  }
  expect(strokeIndex([0, 0.297], [0.21, 0.089])).toBe(-1);
  const p: Layout = { ...waterbomb, mask: 7, height: 0.192, intersection: [0.105, 0.192] };
  expect(standard(p)).toBe(true);
  expect(standard({ ...p, mask: 3 })).toBe(false);
  expect(standard({ ...p, right: 0.108 })).toBe(false);
  expect(standard({ ...p, height: 0.194 })).toBe(false);
  expect(stepName({ op: 'collapse', progress: 1 })).toBe('Waterbomb base');
  expect(stepName({ op: 'pins', points: [] })).toBe('Remove pins');
});
it('inverts the top and side paths from any intermediate closure', () => {
  for (const wing of [true, false]) {
    const fraction = (p: number) => {
      const theta = ((179 * Math.PI) / 180) * p;
      return wing ? 1 - 1 / (1 + 2 * Math.tan(theta / 2) ** 2) : (1 - Math.cos(theta)) / 2;
    };
    for (const start of [0, 0.34, 0.81, 1]) {
      for (const target of [0, 0.12, 0.45, 0.79, 1])
        expect(tuckProgress(start, fraction(target) - fraction(start), wing)).toBeCloseTo(
          target,
          7,
        );
      expect(tuckProgress(start, 0, wing)).toBe(start);
      expect(tuckProgress(start, 1, wing)).toBe(1);
      expect(tuckProgress(start, -1, wing)).toBe(0);
    }
  }
});
it('pulling a panel follows the picked material point under both lenses', () => {
  const c = new PaperCamera();
  c.resize(900, 660);
  for (const perspective of [false, true]) {
    c.setPerspective(perspective);
    const crease = { a: [0, 0.16], b: [0.21, 0.16], side: 1, angle: 1.1 } as const;
    const start = new Vector3(0.08, 0.16 + 0.1 * Math.cos(1.1), 0.1 * Math.sin(1.1));
    const end = new Vector3(0.08, 0.16 + 0.1 * Math.cos(1.46), 0.1 * Math.sin(1.46));
    const delta = screenAxis(start, end, c.active, 900, 660);
    if (!delta) throw new Error('Expected a projected arc');
    const track = flapTrack(
      { ...crease, a: [...crease.a], b: [...crease.b] },
      [0.08, 0.26],
      c.active,
      900,
      660,
    );
    expect(track(delta.x, delta.y)).toBeCloseTo(1.46, 2);
    expect(track(0, 0)).toBe(1.1);
    expect(screenAxis(end, end, c.active, 900, 660)).toBeNull();
  }
});
