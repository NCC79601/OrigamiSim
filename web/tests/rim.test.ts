import { Ray, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { grip, Rim, reach, side } from '../src/rim';

it('uses directed screen travel with a short snap and no reversal', () => {
  expect(reach(-100, 0, [-100, 0])).toBe(1);
  expect(reach(-100, 0, [100, 0])).toBe(0);
  expect(reach(0, 50, [0, 100])).toBeCloseTo(0.4);
  expect(reach(0, 5, [0, 1])).toBe(0);
  expect(grip([0, 0], [0.2, 0.2])).toBeNull();
  expect(grip([0, 0.14], [0.21, 0.297])?.target).toEqual([0.21, 0.14]);
  expect(side([0.2, 0.1], [0.2, 0.2])).toEqual([
    [0.2, 0],
    [0.2, 0.2],
  ]);
});
it('snaps to a measured hinge but ignores a flat triangle seam and hidden edges', () => {
  const sample = (z: number) =>
    new Rim(
      {
        id: 0,
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, z]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
      },
      [1, 1],
    );
  const ray = new Ray(new Vector3(0.5, 0.5, 3), new Vector3(0, 0, -1));
  expect(sample(0).hit(ray, 0.1, true, () => true)).toBeNull();
  expect(sample(1).hit(ray, 0.1, true, () => true)).toEqual([0.5, 0.5]);
  expect(sample(1).hit(ray, 0.1, true, () => false)).toBeNull();
});
