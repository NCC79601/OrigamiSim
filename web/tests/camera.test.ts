import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';

function camera() {
  const c = new PaperCamera();
  c.resize(1000, 800);
  return c;
}

it('preserves the home projection, zoom limits and reset after full rotations', () => {
  const c = camera();
  const center = new Vector3(0.105, 0.1485, 0);
  expect(center.clone().project(c).length()).toBeLessThan(1e-12);
  const p = new Vector3(0.21, 0.087, 0).project(c);
  expect(p.x * 500).toBeCloseTo(
    (0.105 * Math.cos(0.105) - 0.0615 * Math.sin(0.105)) * c.pixelsPerMeter,
    8,
  );
  expect(p.y * 400).toBeCloseTo(
    (-0.105 * Math.sin(0.105) - 0.0615 * Math.cos(0.105)) * Math.cos(0.43) * c.pixelsPerMeter,
    8,
  );
  c.magnify(2500);
  expect(c.zoom).toBe(0.45);
  c.orbit(910, 500);
  c.magnify(-5000);
  expect(c.zoom).toBe(4);
  const q = c.quaternion.clone();
  c.resize(500, 750);
  expect(c.zoom).toBe(4);
  expect(c.quaternion.equals(q)).toBe(true);
  c.resize(1000, 800);
  c.reset();
  expect(c.zoom).toBe(1);
  expect(new Vector3(0.21, 0.087, 0).project(c).distanceTo(p)).toBeLessThan(1e-12);
});

it('moves both ways at the pole and through multiple complete turns with no axis snap', () => {
  const c = camera();
  c.orbit(0, -0.43 / 0.006);
  const back = new Vector3(0, 0, 1).applyQuaternion(c.quaternion);
  expect(back.z).toBeCloseTo(1, 12);
  const right = new Vector3(1, 0, 0).applyQuaternion(c.quaternion);
  c.orbit(100, 0);
  expect(new Vector3(0, 0, 1).applyQuaternion(c.quaternion).dot(right)).toBeCloseTo(
    -Math.sin(0.6),
    12,
  );
  const before = c.quaternion.clone();
  for (let i = 0; i < 5000; i++) c.orbit(0, (8 * Math.PI) / 5000 / 0.006);
  expect(Math.abs(c.quaternion.dot(before))).toBeCloseTo(1, 12);
  expect(c.position.distanceTo(new Vector3(0.105, 0.1485, 0))).toBeCloseTo(1, 12);
  expect(c.up.dot(c.getWorldDirection(new Vector3()))).toBeCloseTo(0, 12);
});

it('has consistent diagonal strokes and reverses a mixed-axis path', () => {
  const a = camera(),
    b = camera();
  for (let i = 0; i < 100; i++) a.orbit(1.7, -2.2);
  b.orbit(170, -220);
  expect(Math.abs(a.quaternion.dot(b.quaternion))).toBeCloseTo(1, 12);
  const saved = a.quaternion.clone();
  for (const [dx, dy] of [
    [0, 0],
    [45, 70],
    [92, -13],
    [-92, 13],
    [-45, -70],
  ] as const)
    a.orbit(dx, dy);
  expect(Math.abs(a.quaternion.dot(saved))).toBeCloseTo(1, 12);
});

it('keeps home grab semantics and a bounded screen-relative lift when inverted', () => {
  const c = camera();
  const [x, y, z] = c.bendDelta(10, 20);
  const forward = 6 * Math.cos(0.43);
  expect(x * c.pixelsPerMeter).toBeCloseTo(10 * Math.cos(0.105) - forward * Math.sin(0.105), 10);
  expect(y * c.pixelsPerMeter).toBeCloseTo(10 * Math.sin(0.105) + forward * Math.cos(0.105), 10);
  expect(z * c.pixelsPerMeter).toBeCloseTo(25, 10);
  for (const [dx, dy] of [
    [0, 0],
    [0, Math.PI / 0.006],
    [210, -360],
    [-700, 500],
  ] as const) {
    c.orbit(dx, dy);
    const local = (u: number, v: number) =>
      new Vector3(...c.bendDelta(u, v)).applyQuaternion(c.quaternion.clone().invert());
    expect(local(0, 0).length()).toBe(0);
    expect(local(20, 0).x * c.pixelsPerMeter).toBeCloseTo(20, 10);
    expect(local(0, 20).x).toBeCloseTo(0, 10);
    expect(local(0, 20).y).toBeGreaterThan(0);
    expect(local(0, -20).y).toBeLessThan(0);
    const large = local(1000, -1200);
    expect(large.length()).toBeCloseTo(0.06, 10);
    expect(large.length()).toBeLessThanOrEqual(0.06);
    expect(large.normalize().dot(local(10, -12).normalize())).toBeCloseTo(1, 10);
  }
});

it('blocks a rear handle and restores it when the sheet is viewed from below', () => {
  const c = camera();
  const base = new Mesh(
    new PlaneGeometry(0.21, 0.297),
    new MeshBasicMaterial({ side: DoubleSide }),
  );
  base.position.set(0.105, 0.1485, 0);
  base.updateMatrixWorld();
  const low = new Vector3(0.105, 0.1485, -0.01);
  const high = new Vector3(0.105, 0.1485, 0.01);
  expect(c.sees(base.position, base)).toBe(true);
  expect(c.sees(low, base)).toBe(false);
  expect(c.sees(high, base)).toBe(true);
  c.orbit(0, Math.PI / 0.006);
  expect(c.sees(low, base)).toBe(true);
  expect(c.sees(high, base)).toBe(false);
  base.geometry.dispose();
  base.material.dispose();
});
