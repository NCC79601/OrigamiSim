import { Ray, Raycaster, Vector2, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';
import { BrushPath, grip, Rim, reach, side } from '../src/rim';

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
  expect(sample(0).fullBend()).toBeNull();
  const ray = new Ray(new Vector3(0.5, 0.5, 3), new Vector3(0, 0, -1));
  expect(sample(0).hit(ray, 0.1, true, () => true)).toBeNull();
  expect(sample(1).hit(ray, 0.1, true, () => true)).toEqual([0.5, 0.5]);
  expect(sample(1).hit(ray, 0.1, true, () => false)).toBeNull();
});

it('keeps a brush path connected across sparse events without bridging gaps or hidden layers', () => {
  const stroke = new BrushPath([0, 0.2]);
  expect(stroke.add([0, 0.1999], 0.0001)).toBe(false);
  expect(stroke.add([0.03, 0.17], 0.04)).toBe(true);
  expect(stroke.add(null, 0.01)).toBe(false);
  expect(stroke.add([0.15, 0.05], 0.25)).toBe(false);
  expect(stroke.add([0.031, 0.169], 0.0014)).toBe(true);
  expect(stroke.add([0.168, 0.032], 0.002)).toBe(false);
  expect(stroke.add([0.2, 0], 0.24)).toBe(false);
  expect(stroke.path).toEqual([
    [0, 0.2],
    [0.03, 0.17],
    [0.031, 0.169],
  ]);
});

it('permits a drag from one end of a bent seam to the other but caps the wire path', () => {
  const rim = new Rim(
    {
      id: 1,
      uvs: new Float32Array([0, 0, 0.2, 0, 0, 0.2, 0.2, 0.2]),
      positions: new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.2, 0, 0, 0, 0.002]),
      indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
    },
    [0.2, 0.2],
  );
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
  camera.resize(816, 710);
  expect(rim.fullBend()).toEqual([
    [0.2, 0],
    [0, 0.2],
  ]);
  const aim = (x: number, y: number) => {
    const n = new Vector3(x, y, 0).project(camera.active);
    const caster = new Raycaster();
    caster.setFromCamera(new Vector2(n.x, n.y), camera.active);
    return caster.ray;
  };
  const sample = (x: number, y: number) => rim.brush(aim(x, y), camera);
  // The seam is a silhouette. A small miss outside the upper layer can
  // still start the stroke at either endpoint.
  for (const lens of [false, true]) {
    camera.setPerspective(lens);
    const snap = rim.snap(aim(0.111, 0.111), camera);
    expect(snap?.at[0]).toBeCloseTo(0.1, 2);
    expect(rim.snap(aim(0.118, 0.118), camera)).toBeNull();
    expect(rim.snap(aim(0.118, 0.118), camera, snap?.at)).toBeTruthy();
    expect(rim.snap(aim(0.05, 0.05), camera, snap?.at)).toBeNull();
    expect(sample(-0.002, 0.201)?.[1]).toBeCloseTo(0.2);
    expect(sample(0.202, -0.001)?.[0]).toBeCloseTo(0.2);
    expect(sample(0.3, 0.25)).toBeNull();
    // Away from the rim only the visible upper triangle may be touched.
    const face = sample(0.05, 0.05);
    expect(face?.[0]).toBeCloseTo(0.15, 2);
    expect(face?.[1]).toBeCloseTo(0.15, 2);
  }
  const stroke = new BrushPath([0, 0.2]);
  for (let i = 1; i <= 10; i++) {
    const p = new Vector3(0.02 * i, 0.2 - 0.02 * i, 1);
    const hit = rim.hit(
      new Ray(p, new Vector3(0, 0, -1)),
      0.005,
      true,
      () => true,
      stroke.path.at(-1),
    );
    expect(stroke.add(hit, 0.028)).toBe(true);
  }
  expect(stroke.path.at(-1)?.[0]).toBeCloseTo(0.2);
  expect(stroke.path.at(-1)?.[1]).toBeCloseTo(0);
  for (let i = 0; i < 600; i++) stroke.add([0.2 - (i % 2) * 0.002, 0], 0.002);
  expect(stroke.path).toHaveLength(600);
});

it('keeps held trails separate and freezes the preview at the last accepted sample', () => {
  const stroke = new BrushPath(null, true);
  expect(stroke.add(null, 0)).toBe(false);
  expect(stroke.add([0, 0.1], 0.03)).toBe(true);
  stroke.add([0.04, 0.1], 0.04);
  const preview = stroke.sweep(false);
  stroke.add(null, 0.001);
  stroke.add([0.18, 0.1], 0.16);
  const first = stroke.sweep(true);
  stroke.add([0.09, 0.1], 0.001);
  expect(preview.path).toHaveLength(2);
  expect(preview.release).toBe(false);
  expect(preview.breaks).toBeUndefined();
  expect(first.autoRelease).toBe(true);
  expect(first.release).toBeUndefined();
  expect(first.breaks).toEqual([2]);
  expect(stroke.sweep(false).breaks).toEqual([2, 3]);
  expect(new BrushPath([0.11, 0]).sweep(true).release).toBe(true);
});

it('refuses a single shortcut over disconnected sharp folds', () => {
  const uv = [0, 0, 0.2, 0, 0, 0.2, 0.2, 0.2];
  const xyz = [0, 0, 0, 0.2, 0, 0, 0, 0.2, 0, 0, 0, 0.002];
  const rim = new Rim(
    {
      id: 1,
      uvs: new Float32Array([...uv, ...uv]),
      positions: new Float32Array([...xyz, ...xyz]),
      indices: new Uint32Array([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]),
    },
    [0.2, 0.2],
  );
  expect(rim.sharpEdges).toHaveLength(2);
  expect(rim.fullBend()).toBeNull();
});
