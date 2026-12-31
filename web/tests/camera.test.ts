import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';

it('frames standing paper without replacing a manual viewpoint', () => {
  const c = camera();
  const original = c.quaternion.clone();
  const points = new Float32Array([0.04, 0.04, 0, 0.17, 0.23, 0.11]);
  c.frameModel(points, true);
  expect(c.quaternion.equals(original)).toBe(false);
  const middle = new Vector3(0.105, 0.135, 0.055);
  expect(middle.clone().project(c).length()).toBeLessThan(1e-6);
  c.frameModel(points, false);
  expect(c.quaternion.equals(original)).toBe(true);
  c.orbit(23, 42);
  const q = c.quaternion.clone();
  c.frameModel(points, true);
  expect(c.quaternion.equals(q)).toBe(true);
});

it('round trips a manual orbit, pan, pivot and lens without accepting malformed views', () => {
  const a = camera(),
    b = camera();
  expect(a.snapshot()).toBeUndefined();
  a.frameModel(new Float32Array([0, 0, 0, 0.2, 0.14, 0.1]), true);
  a.orbit(18, 91);
  a.pan(32, -18);
  a.magnify(-125);
  a.setPerspective(true);
  const view = a.snapshot();
  expect(b.restore(JSON.parse(JSON.stringify(view)))).toBe(true);
  expect(b.perspective).toBe(true);
  expect(b.zoom).toBe(a.zoom);
  const p = new Vector3(0.1, 0.13, 0.05);
  expect(p.clone().project(a.active).distanceTo(p.clone().project(b.active))).toBeLessThan(1e-10);
  const before = b.snapshot();
  for (const change of [
    { rotation: [0, 0, 0, 0] },
    { perspective: 1 },
    { zoom: NaN },
    { shift: [1] },
    { pivot: [0, 0, 1e9] },
  ]) {
    expect(b.restore({ ...view, ...change })).toBe(false);
    expect(b.snapshot()).toEqual(before);
  }
});

function camera() {
  const c = new PaperCamera();
  c.resize(1000, 800);
  return c;
}

it('keeps a projecting flap clear of controls without overriding a manual view', () => {
  const cam = camera();
  cam.setPaper(0.2, 0.2);
  const tip = new Vector3(0.1, -0.043, 0.008);
  const positions = new Float32Array([...tip.toArray(), 0.05, 0.1, 0.003, 0.15, 0.1, 0.003]);
  const initial = tip.clone().project(cam).y;
  expect(initial).toBeLessThan(-0.94);
  cam.protectEdges(positions);
  const seated = tip.clone().project(cam).y;
  expect(seated).toBeGreaterThan(-0.84);
  cam.protectEdges(positions);
  expect(tip.clone().project(cam).y).toBeCloseTo(seated);
  cam.pan(0, 40);
  const moved = tip.clone().project(cam).y;
  cam.protectEdges(positions);
  expect(tip.clone().project(cam).y).toBeCloseTo(moved);
  cam.reset();
  expect(tip.clone().project(cam).y).toBeCloseTo(initial);
});

it('lifts a free grip along the viewing ray without reversing the screen drag', () => {
  const cam = camera();
  const p = new Vector3(0.018, 0.187, 0);
  for (const perspective of [true, false]) {
    cam.setPerspective(perspective);
    const lift = new Vector3(...cam.pullDelta(63, -43, p, 0, true));
    const manual = new Vector3(...cam.pullDelta(63, -43, p, 0, false));
    expect(lift.z).toBeGreaterThan(0.01);
    expect(manual.z).toBeLessThan(0);
    for (const offset of [lift, manual]) {
      const screen = p.clone().add(offset).project(cam.active).sub(p.clone().project(cam.active));
      expect(screen.x * 500).toBeCloseTo(63, 7);
      expect(screen.y * 400).toBeCloseTo(-43, 7);
    }
    expect(new Vector3(...cam.pullDelta(5000, -5000, p, 0.2, true)).length()).toBeCloseTo(0.4);
  }
});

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
  c.orbit(0, 0.43 / 0.006);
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

it('keeps a screen-plane grab aligned, bounded and independent of wheel lift', () => {
  const c = camera();
  const d = new Vector3(...c.bendDelta(10, 20)).applyQuaternion(c.quaternion.clone().invert());
  expect(d.y * c.pixelsPerMeter).toBeCloseTo(20, 10);
  expect(d.z).toBeCloseTo(0, 10);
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

it('aligns the front, back and four edge views with signed world axes', () => {
  const c = camera();
  for (const [key, normal] of [
    ['front', [0, 0, 1]],
    ['back', [0, 0, -1]],
    ['right', [1, 0, 0]],
    ['left', [-1, 0, 0]],
    ['top', [0, 1, 0]],
    ['bottom', [0, -1, 0]],
  ] as const) {
    c.align(key);
    const direction = c.getWorldDirection(new Vector3());
    expect(direction.add(new Vector3(...normal)).length()).toBeLessThan(1e-12);
    expect(direction.length()).toBeLessThan(1e-12);
    expect(c.up.dot(c.getWorldDirection(new Vector3()))).toBeCloseTo(0, 12);
  }
});

for (const perspective of [false, true]) {
  const lens = perspective ? 'perspective' : 'parallel';

  it(`${lens} orbit moves the near side with both drag axes, even after roll`, () => {
    const c = camera();
    c.setPerspective(perspective);
    c.orbit(225, 430);
    c.orbit(90, -120);
    const near = new Vector3(0, 0, 0.08)
      .applyQuaternion(c.quaternion)
      .add(new Vector3(0.105, 0.1485, 0));
    const before = near.clone().project(c.active);
    c.orbit(18, 31);
    const after = near.clone().project(c.active);
    expect(after.x - before.x).toBeGreaterThan(0);
    expect(after.y - before.y).toBeLessThan(0);
  });

  it(`${lens} pan, pointer zoom and lens changes preserve their intended anchors`, () => {
    const c = camera();
    c.setPerspective(perspective);
    const centerPoint = new Vector3(0.105, 0.1485, 0);
    c.pan(-100, 45);
    const shifted = centerPoint.clone().project(c.active);
    expect(shifted.x * 500).toBeCloseTo(-100, 10);
    expect(shifted.y * 400).toBeCloseTo(-45, 10);
    c.setPerspective(!perspective);
    const switched = centerPoint.clone().project(c.active);
    expect(switched.x).toBeCloseTo(shifted.x, 10);
    expect(switched.y).toBeCloseTo(shifted.y, 10);
    c.setPerspective(perspective);
    const focus = new Vector3(0.123, 0.203, 0.031);
    const original = focus.clone().project(c.active);
    for (const wheel of [-360, -4500, 120, 7700]) {
      c.magnify(wheel, focus);
      const point = focus.clone().project(c.active);
      expect(point.x).toBeCloseTo(original.x, 10);
      expect(point.y).toBeCloseTo(original.y, 10);
    }
    c.reset();
    expect(c.perspective).toBe(false);
    expect(centerPoint.clone().project(c.active).length()).toBeLessThan(1e-12);
  });

  it(`${lens} ray hits and screen-plane drags agree at arbitrary material depth`, () => {
    const c = camera();
    c.setPerspective(perspective);
    c.orbit(73, -80);
    c.pan(15, -25);
    c.resize(680, 750);
    c.magnify(-180);
    const anchor = new Vector3(0.091, 0.19, 0.045);
    const ndc = anchor.clone().project(c.active);
    const picker = new Raycaster();
    picker.setFromCamera(new Vector2(ndc.x, ndc.y), c.active);
    expect(picker.ray.distanceToPoint(anchor)).toBeLessThan(1e-12);
    for (const depth of [0, 0.018, -0.025]) {
      const delta = new Vector3(...c.planeDelta(25, -33, anchor, depth));
      expect(delta.dot(c.getWorldDirection(new Vector3()))).toBeCloseTo(-depth, 10);
      const moved = anchor.clone().add(delta).project(c.active);
      expect((moved.x - ndc.x) * 340).toBeCloseTo(25, 10);
      expect((moved.y - ndc.y) * 375).toBeCloseTo(-33, 10);
    }
  });
}

it('tests perspective marker occlusion along the ray through the eye', () => {
  const c = camera();
  c.align('front');
  c.setPerspective(true);
  const rear = new Vector3(0.19, 0.1485, -0.08);
  const front = rear.clone().lerp(c.active.position, 0.2);
  const blocker = new Mesh(
    new PlaneGeometry(0.008, 0.008),
    new MeshBasicMaterial({ side: DoubleSide }),
  );
  blocker.position.copy(front);
  blocker.updateMatrixWorld();
  expect(c.sees(rear, blocker)).toBe(false);
  expect(c.sees(front, blocker)).toBe(true);
  c.setPerspective(false);
  expect(c.sees(rear, blocker)).toBe(true);
  blocker.geometry.dispose();
  blocker.material.dispose();
});

for (const perspective of [false, true]) {
  it(`frames square and A4 paper without changing the ${perspective ? 'perspective' : 'parallel'} view direction`, () => {
    const c = camera();
    const other = camera();
    c.setPerspective(perspective);
    c.orbit(34, -67);
    c.pan(101, -98);
    c.magnify(-230);
    const direction = c.quaternion.clone();
    c.setPaper(0.2, 0.2);
    expect(c.quaternion.equals(direction)).toBe(true);
    expect(c.perspective).toBe(perspective);
    expect(c.zoom).toBe(1);
    expect(c.pixelsPerMeter).toBeCloseTo(3200, 8);
    const center = new Vector3(0.1, 0.1, 0);
    const projected = center.clone().project(c.active);
    expect(Math.hypot(projected.x, projected.y)).toBeLessThan(1e-12);
    c.pan(25, -87);
    c.magnify(-300);
    const before = center.clone().project(c.active),
      zoom = c.zoom;
    c.setPaper(Math.fround(0.2), Math.fround(0.2));
    expect(center.clone().project(c.active).distanceTo(before)).toBeLessThan(1e-12);
    expect(c.zoom).toBe(zoom);
    c.resize(390, 844);
    c.reset();
    expect(center.clone().project(c).length()).toBeLessThan(1e-12);
    for (const x of [0, 0.2])
      for (const y of [0, 0.2]) {
        const corner = new Vector3(x, y, 0).project(c.active);
        expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThan(1);
      }
    c.setPaper(0.21, 0.297);
    c.resize(1000, 800);
    expect(c.position.distanceTo(other.position)).toBeLessThan(1e-12);
    expect(c.pixelsPerMeter).toBeCloseTo(other.pixelsPerMeter, 8);
  });
}

it('rejects invalid dimensions without altering the camera projection', () => {
  const c = camera(),
    before = c.projectionMatrix.clone();
  expect(() => c.setPaper(0, 0.2)).toThrow(RangeError);
  expect(() => c.setPaper(0.2, Number.NaN)).toThrow(RangeError);
  expect(c.projectionMatrix.equals(before)).toBe(true);
});
it('keeps the top and bottom corners clear of tools on short canvases', () => {
  const c = camera();
  c.setPaper(0.2, 0.2);
  for (const h of [410, 530, 610, 706]) {
    c.resize(850, h);
    for (const x of [0, 0.2])
      for (const y of [0, 0.2]) {
        const q = new Vector3(x, y, 0).project(c.active);
        expect(((1 - Math.abs(q.y)) * h) / 2).toBeGreaterThan(69);
      }
  }
});

for (const perspective of [false, true]) {
  it(`steers an existing grip at constant height in ${perspective ? 'perspective' : 'parallel'} projection`, () => {
    const c = camera();
    c.setPerspective(perspective);
    const p = new Vector3(0.15, 0.178, 0.023);
    const offset = new Vector3(...c.handDelta(55, -65, p, 0, false));
    expect(offset.z).toBeCloseTo(0, 12);
    for (const depth of [-0.004, 0, 0.004]) {
      const d = new Vector3(...c.handDelta(55, -65, p, depth, false));
      const screen = p.clone().add(d).project(c.active).sub(p.clone().project(c.active));
      expect(screen.x * 500).toBeCloseTo(55, 8);
      expect(screen.y * 400).toBeCloseTo(-65, 8);
      expect(Math.sign(d.z)).toBe(Math.sign(depth));
    }
    const q = new Vector3(0.12, 0.09, 0);
    expect(c.handDelta(60, -40, q, 0, true)[2]).toBeGreaterThan(0.005);
    c.align('right');
    const edgeOn = new Vector3(...c.handDelta(40, 80, p, 0, false));
    expect(edgeOn.length()).toBeLessThan(0.1);
    expect(Math.abs(edgeOn.z)).toBeGreaterThan(0.001);
  });
}

it('measures CSS hit distance away from the lens axis in both projections', () => {
  const c = camera();
  for (const perspective of [true, false]) {
    c.setPerspective(perspective);
    c.orbit(-31, 12);
    c.magnify(-177);
    const p = new Vector3(0.06, 0.083, 0.041);
    const n = p.clone().project(c.active);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(n.x + 3 / 500, n.y + 4 / 400), c.active);
    expect(c.screenDistance(ray.ray, p)).toBeCloseTo(5, 7);
    expect(c.screenDistance(ray.ray, c.active.position)).toBe(Infinity);
  }
});
