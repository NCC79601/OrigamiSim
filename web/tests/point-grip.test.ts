import { Raycaster, Vector2, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';
import { TableTargets } from '../src/point-grip';
import type { UV } from '../src/protocol';

function setup(size: UV, back: boolean, perspective: boolean) {
  const camera = new PaperCamera();
  camera.setPaper(...size);
  camera.resize(960, 780);
  camera.setPerspective(perspective);
  camera.orbit(42, -17);
  camera.pan(25, -42);
  camera.magnify(-80);
  const table = new TableTargets(size, back);
  const ray = ([u, v]: UV, dx = 0, dy = 0) => {
    const p = new Vector3(back ? size[0] - u : u, v, 0).project(camera.active);
    const pointer = new Raycaster();
    pointer.setFromCamera(new Vector2(p.x + dx / 480, p.y - dy / 390), camera.active);
    return pointer.ray;
  };
  return { camera, table, ray };
}

it('picks all corners and lands on other corners and midpoints in either lens and face', () => {
  for (const size of [
    [0.2, 0.2],
    [0.21, 0.297],
  ] satisfies UV[]) {
    const [w, h] = size;
    for (const back of [false, true]) {
      for (const perspective of [false, true]) {
        const { camera, table, ray } = setup(size, back, perspective);
        const corners: UV[] = [
          [0, 0],
          [w, 0],
          [w, h],
          [0, h],
        ];
        const midpoints: UV[] = [
          [0, h / 2],
          [w / 2, 0],
          [w, h / 2],
          [w / 2, h],
        ];
        for (const at of corners) {
          expect(table.corner(ray(at, -12, 12), camera, [])).toEqual(at);
          expect(table.corner(ray(at, 0, 19), camera, [])).toBeNull();
          expect(table.corner(ray(at), camera, [at])).toBeNull();
          for (const target of [...corners, ...midpoints]) {
            if (target === at) continue;
            const op = { op: 'point', at, target, progress: 1 };
            const pick = table.move(at, ray(target, 12, -13), camera, null, false);
            expect(pick).toEqual(op);
            expect(table.move(at, ray(target, 22), camera, pick?.target ?? null, true)).toEqual(op);
          }
        }
        for (const p of midpoints) expect(table.corner(ray(p), camera, [])).toBeNull();
      }
    }
  }
});

it('registers on a finite mark at constant distance from a second corner', () => {
  const size: UV = [0.21, 0.297];
  const at: UV = [0.21, 0.297];
  const pivot: UV = [0, 0.297];
  const target: UV = [0.126, 0.129];
  const mark = { a: [0.106, 0.119] as UV, b: [0.146, 0.139] as UV };
  for (const back of [false, true]) {
    for (const perspective of [false, true]) {
      const { camera, ray } = setup(size, back, perspective);
      const table = new TableTargets(size, back, [mark, mark, { a: at, b: at }]);
      const hits = table.registered(at).filter((h) => h.pivot[0] === 0 && h.pivot[1] === 0.297);
      expect(hits).toHaveLength(1);
      expect(hits[0]?.pivot).toEqual(pivot);
      const pick = table.move(at, ray(target, 8, -4), camera, null, false);
      expect(pick?.target[0]).toBeCloseTo(target[0], 10);
      expect(pick?.target[1]).toBeCloseTo(target[1], 10);
      expect(table.move(at, ray(target, 17), camera, pick?.target ?? null, true)).toEqual(pick);
      expect(table.move(at, ray(target, 23), camera, pick?.target ?? null, true)).not.toEqual(pick);
      const short = new TableTargets(size, back, [{ a: mark.a, b: [0.116, 0.124] }]);
      expect(short.move(at, ray(target, 3), camera, null, false)?.progress).toBeLessThan(1);
    }
  }
});

it('changes direction freely and keeps the lifted fingertip on the viewing ray', () => {
  const at: UV = [0.21, 0];
  for (const back of [false, true]) {
    for (const perspective of [false, true]) {
      const { camera, table, ray } = setup([0.21, 0.297], back, perspective);
      for (const pointer of [
        [0.13, 0.12],
        [0.04, 0.09],
        [0.17, 0.23],
        [0.001, 0.1],
      ] satisfies UV[]) {
        const aim = ray(pointer);
        const trial = table.move(at, aim, camera, null, false);
        if (!trial) throw new Error('missing provisional grip');
        expect(trial.progress).toBeGreaterThan(0);
        expect(trial.progress).toBeLessThan(0.8);
        const start = table.world(at);
        const end = table.world(trial.target);
        const phase = (trial.progress / 0.8) * Math.PI;
        const z = 0.475 * start.distanceTo(end) * Math.sin(phase);
        const tip = start.lerp(end, (1 - Math.cos(phase)) / 2);
        tip.z = z;
        expect(table.fingertip(trial).distanceTo(tip)).toBeLessThan(1e-9);
        expect(aim.distanceToPoint(tip)).toBeLessThan(1e-9);
        const commit = table.move(at, aim, camera, null, true);
        expect(commit?.progress).toBe(1);
        expect(commit?.target[0]).toBeCloseTo(pointer[0], 10);
        expect(commit?.target[1]).toBeCloseTo(pointer[1], 10);
      }
    }
  }
});

it('escapes a previous snap, rejects clicks and stays in bounds beyond the page', () => {
  const { camera, table, ray } = setup([0.2, 0.2], true, true);
  const at: UV = [0, 0];
  const target: UV = [0.2, 0.2];
  expect(table.move(at, ray(target, 29, 0), camera, target, false)?.progress).toBeLessThan(1);
  expect(table.move(at, ray(at), camera, target, false)).toBeNull();
  expect(table.move(at, ray([0, 0.03]), camera, null, true)).toBeNull();
  const edge = table.move(at, ray([0.08, 0.23]), camera, null, true);
  expect(edge?.target[1]).toBe(0.2);
  expect(edge?.target[0]).toBeCloseTo(0.08);
  camera.align('left');
  camera.setPerspective(false);
  expect(table.corner(ray(at), camera, [])).toBeNull();
  expect(table.move(at, ray(target), camera, null, true)).toBeNull();
});
