import { Ray, Scene, Vector3 } from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { AngleControl, creaseHits } from '../src/angle-control';
import type { CreaseRun, Mesh } from '../src/protocol';

const high: CreaseRun = {
  a: [0, 0.1],
  b: [0.2, 0.1],
  angle: 0.4,
  rest: Math.PI / 4,
  pressed: true,
};
const low: CreaseRun = {
  a: [0, 0.2],
  b: [0.2, 0.2],
  angle: -0.1,
  rest: -Math.PI / 3,
  pressed: false,
};
const mesh: Mesh = {
  id: 1,
  positions: Float32Array.of(0, 0, 0.1, 0.2, 0, 0.1, 0, 0, 0, 0.2, 0, 0),
  uvs: Float32Array.of(0, 0.1, 0.2, 0.1, 0, 0.2, 0.2, 0.2),
  indices: new Uint32Array(),
};
const ray = new Ray(new Vector3(0.1, 0, 1), new Vector3(0, 0, -1));

test('projected creases rank by depth on a stack and respect the selected material layer', () => {
  expect(creaseHits(mesh, [low, high], ray, 0.01)).toEqual([high, low]);
  expect(
    creaseHits(mesh, [low, high], ray, 0.01, [
      [0, 0.15],
      [0.2, 0.15],
      [0.2, 0.2],
      [0, 0.2],
    ]),
  ).toEqual([low]);
  expect(creaseHits(mesh, [low], new Ray(new Vector3(0.1, 0.02, 1), ray.direction), 0.01)).toEqual(
    [],
  );
});
function controls() {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const nodes = new Map<string, HTMLInputElement>();
  const field = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, {} as HTMLInputElement);
    const result = nodes.get(id);
    if (!result) throw new Error('Missing button');
    return result;
  };
  vi.stubGlobal('document', { getElementById: field });
  const world = new Scene(),
    send = vi.fn();
  const ctrl = new AngleControl(world, send, vi.fn());
  ctrl.update(mesh, [low, high], false);
  ctrl.enable(true);
  return {
    ctrl,
    send,
    world,
    field,
    click: (id: string) => field(id).onclick?.({} as PointerEvent),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('scrolling previews one signed target and commits once after the burst', () => {
  const { ctrl, send, field, world } = controls();
  expect(ctrl.scroll(50, false)).toBe(false);
  ctrl.hover(ray, 0.01);
  expect(ctrl.pick(ray, 0.01)).toBe(true);
  expect(field('degrees').value).toBe('45');
  expect(ctrl.scroll(100, false)).toBe(true);
  ctrl.update(mesh, [low, { ...high, rest: 0.1 }], true);
  ctrl.scroll(100, true);
  expect(field('degrees').value).toBe('34');
  expect(send).toHaveBeenLastCalledWith({
    type: 'preview',
    op: { op: 'angle', stack: true, a: high.a, b: high.b, angle: (34 * Math.PI) / 180 },
  });
  vi.advanceTimersByTime(191);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith({
    type: 'commit',
    op: { op: 'angle', stack: true, a: high.a, b: high.b, angle: (34 * Math.PI) / 180 },
  });
  ctrl.flush();
  ctrl.dispose();
  expect(send).toHaveBeenCalledTimes(3);
  expect(world.children).toHaveLength(0);
});
test('reverse, flat and numeric edits use the chosen layer and reset cancels a pending preview', () => {
  const { ctrl, send, field, click } = controls();
  ctrl.pick(ray, 0.01);
  click('cycle');
  expect(field('degrees').value).toBe('-60');
  click('reverse');
  expect(field('degrees').value).toBe('60');
  click('zero');
  expect(send).toHaveBeenLastCalledWith({
    type: 'commit',
    op: { op: 'angle', stack: true, a: low.a, b: low.b, angle: 0 },
  });
  field('degrees').valueAsNumber = -220;
  field('degrees').onchange?.({} as Event);
  expect(field('degrees').value).toBe('-175');
  ctrl.scroll(-100, false);
  expect(ctrl.reset()).toBe(true);
  expect(ctrl.reset()).toBe(false);
  vi.advanceTimersByTime(200);
  expect(send).toHaveBeenLastCalledWith({ type: 'cancel' });
  expect(field('turn').hidden).toBe(true);
  ctrl.pick(ray, 0.01);
  ctrl.update(mesh, [], false);
  expect(ctrl.scroll(100, false)).toBe(false);
  ctrl.dispose();
});
