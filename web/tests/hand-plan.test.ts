import { Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { carry, clearance, HandPlan, heldPress, PinchPlan, touchSetting } from '../src/hand-plan';
import { stepName } from '../src/history';
import type { Delta, UV } from '../src/protocol';

it('previews the same three-point arc it submits with a stationary second hand', () => {
  const plan = new HandPlan();
  plan.arc = true;
  plan.set(0, [0.01, 0.01, 0.02]);
  expect(plan.problem(2)).toContain('waypoint');
  expect(plan.add(2)).toBe(true);
  expect(plan.add(2)).toBe(false);
  expect(plan.problem(2)).toContain('finish');
  plan.set(0, [0.02, 0.02, 0]);
  const start = new Vector3(0, 0.01, 0.05);
  const trace = plan.trail(0, start);
  expect(trace).toHaveLength(11);
  expect(plan.trail(1, start)).toEqual([start]);
  const send = vi.fn((_command: unknown) => true);
  expect(plan.submit(2, send)).toBe(true);
  const command = send.mock.calls[0]?.[0] as { op: { path: Delta[][] } } | undefined;
  if (!command) throw new Error('Missing coordinated move');
  const path = command.op.path;
  expect(path).toHaveLength(10);
  expect(path[4]).toEqual([
    [0.01, 0.01, 0.02],
    [0, 0, 0],
  ]);
  expect(path[9]).toEqual([
    [0.02, 0.02, 0],
    [0, 0, 0],
  ]);
  const centre = new Vector3(0.01, 0.01, 0.005);
  for (const [i, frame] of path.entries()) {
    const p = new Vector3(...(frame[0] ?? [0, 0, 0]));
    expect(p.distanceTo(centre)).toBeCloseTo(0.015, 10);
    expect(p.add(start)).toEqual(trace[i + 1]);
  }
});

it('uses straight legs for a reversal and checks the interpolated travel budget', () => {
  const plan = new HandPlan();
  plan.arc = true;
  plan.set(0, [0.1, 0, 0]);
  plan.set(1, [0.399, 0, 0]);
  expect(plan.add(2)).toBe(true);
  plan.set(0, [-0.1, 0, 0]);
  plan.set(1, [0, 0.399, 0]);
  for (const v of plan.trail(0, new Vector3())) expect([v.y, v.z]).toEqual([0, 0]);
  expect(plan.problem(2)).toContain('400 mm');
  plan.arc = false;
  expect(plan.problem(2)).toBe('');
});

it('reopens a coordinated gesture without changing redo or losing the earlier steps', () => {
  const plan = new HandPlan();
  const path: Delta[][] = [
    [
      [0.03, 0, 0],
      [0, 0, 0],
    ],
    [
      [0.05, 0, 0],
      [0, 0, 0.012],
    ],
  ];
  expect(plan.resume(path, 3)).toBe(false);
  expect(plan.resume(path, 2)).toBe(true);
  expect(plan.steps).toBe(1);
  expect(plan.goal(0, new Vector3())?.x).toBe(0.05);
  plan.set(0, [0.08, 0, 0]);
  const send = vi.fn(() => true);
  expect(plan.submit(2, send, 'soft')).toBe(true);
  expect(send).toHaveBeenCalledWith({
    type: 'commit',
    op: {
      op: 'move',
      swept: true,
      glide: true,
      forceOnly: true,
      touch: 'soft',
      path: [
        path[0],
        [
          [0.08, 0, 0],
          [0, 0, 0.012],
        ],
      ],
    },
  });
  expect(path[1]?.[0]?.[0]).toBe(0.05);
});

it('limits stack support to requested multi-finger moves without changing the path', () => {
  const plan = new HandPlan();
  const path: Delta[][] = [
    [
      [0.004, 0, 0.005],
      [0, 0, 0],
    ],
  ];
  const send = vi.fn((_command: unknown) => true);
  expect(plan.resume(path, 2)).toBe(true);
  expect(plan.submit(2, send, 'soft', true, true)).toBe(true);
  const move = {
    op: 'move',
    path,
    touch: 'soft',
    swept: true,
    glide: true,
    forceOnly: true,
  };
  expect(send).toHaveBeenCalledWith({ type: 'commit', op: { ...move, stackGrip: true } });
  expect(plan.restoreRejected(2)).toBe(true);
  expect(plan.submit(2, send, 'soft')).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ type: 'commit', op: move });
  plan.set(0, [0.001, 0, 0]);
  expect(plan.submit(1, send, undefined, true, true)).toBe(true);
  expect(send.mock.calls[2]?.[0]).toMatchObject({ op: { packet: true } });
  expect(send.mock.calls[2]?.[0]).not.toHaveProperty('op.stackGrip');
});

it('moves drafted fingers in grip order and holds every untouched contact stationary', () => {
  const plan = new HandPlan();
  const send = vi.fn(() => true);
  const at = new Vector3(0.11, 0.07, 0.028);
  plan.set(4, [0, 0.02, 0.01]);
  plan.set(0, [0.05, 0.01, 0]);
  plan.set(1, [0.003, 0.005, 0.01]);
  plan.set(0, [-0.02, 0, -0.003]);
  plan.set(1);
  expect(plan.goal(4, at)?.z).toBeCloseTo(0.038, 7);
  expect(plan.goal(1, at)).toBeUndefined();
  expect(at.toArray()).toEqual([0.11, 0.07, 0.028]);
  expect(plan.submit(5, send)).toBe(true);
  expect(send).toHaveBeenCalledWith({
    type: 'commit',
    op: {
      op: 'move',
      swept: true,
      glide: true,
      forceOnly: true,
      path: [
        [
          [-0.02, 0, -0.003],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0.02, 0.01],
        ],
      ],
    },
  });
  expect(plan.submit(5, send)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});

it('does not submit stale, empty, cancelled or invalid targets, and retains drafts on transport refusal', () => {
  const plan = new HandPlan(),
    send = vi.fn(() => false);
  plan.set(1, [0.002, 0, 0]);
  expect(plan.submit(1, send)).toBe(false);
  expect(plan.submit(9, send)).toBe(false);
  plan.set(2, [0, 0.005, 0]);
  expect(plan.submit(2, send)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(plan.submit(3, send)).toBe(false);
  expect(plan.goal(2, new Vector3())?.y).toBe(0.005);
  expect(plan.clear()).toBe(true);
  plan.set(2, [0, 0, 0]);
  expect(plan.submit(3, send)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});

const grips: UV[] = [
  [0.02, 0.03],
  [0.013, 0.16],
  [0.17, 0.1],
  [0.143, 0.088],
  [0.0433, 0.0857455661],
];
const free = { held: null, anchors: [] };
const pin = { at: [0.14, 0.1] as UV, panel: false };

it('sets a free sheet clearance in metres and measures the lowest node in millimetres', () => {
  expect(clearance(new Float32Array([0, 0, 0.051, 0, 0.2, 0.0447, 0.12, 0.15, 0.05]))).toBe(44.7);
  expect(clearance(new Float32Array([0, 0, -0.000021]))).toBe(0);
  for (const mm of [0, 60, 143.5, 200])
    expect(carry(free, mm)).toEqual({ op: 'carry', height: mm / 1000 });
  for (const mm of [-1, 200.1, NaN]) expect(carry(free, mm)).toBeNull();
  expect(carry({ ...free, anchors: [pin] }, 60)).toBeNull();
  expect(carry({ ...free, grips }, 60)).toBeNull();
  expect(carry({ ...free, hand: { at: pin.at, lift: 1, spread: 0 } }, 60)).toBeNull();
  expect(
    carry({ ...free, held: { op: 'point', at: [0, 0], target: pin.at, progress: 0.7 } }, 60),
  ).toBeNull();
});

it('uses the current grip strength for the staged move and subsequent seat', () => {
  for (const touch of ['soft', 'light', 'fine', 'feather'] as const) {
    const plan = new HandPlan();
    const send = vi.fn(() => true);
    plan.set(1, [0.021, 0, 0.007]);
    plan.submit(2, send, touchSetting(touch));
    expect(send).toHaveBeenCalledWith({
      type: 'commit',
      op: {
        op: 'move',
        swept: true,
        glide: true,
        forceOnly: true,
        path: [
          [
            [0, 0, 0],
            [0.021, 0, 0.007],
          ],
        ],
        touch,
      },
    });
    expect(heldPress({ grips, anchors: [] }, touch)).toEqual({
      op: 'seat',
      gap: 0.0016,
      touch,
      verified: true,
      transmit: true,
      rework: true,
    });
    expect(heldPress({ grips, anchors: [pin] }, touch)).toEqual({
      op: 'seat',
      gap: 0.0016,
      touch,
      verified: true,
      transmit: true,
      rework: true,
    });
    expect(heldPress({ grips: [], anchors: [] }, touch)).toBeNull();
  }
  expect(heldPress({ grips, anchors: [pin] }, touchSetting('firm'))).toEqual({
    op: 'seat',
    gap: 0.0016,
    touch: 'firm',
    verified: true,
    transmit: true,
    rework: true,
  });
});

it('pairs hands by click order, preserving all material precision and unrelated partners', () => {
  const p = new PinchPlan();
  p.toggle(4);
  expect(p.ready).toBe(false);
  p.toggle(1);
  expect(p.operation(grips, 1)).toEqual({ op: 'pinch', pairs: [[grips[4], grips[1]]], gap: 0.001 });
  p.toggle(0);
  expect(p.operation(grips, 1)).toBeNull();
  p.toggle(3);
  p.toggle(2, 5);
  expect(p.operation(grips, 0.2)).toEqual({
    op: 'pinch',
    pairs: [
      [grips[4], grips[1]],
      [grips[0], grips[3]],
    ],
    gap: 0.0002,
  });
  p.toggle(1);
  expect(p.operation(grips, 20)).toEqual({ op: 'pinch', pairs: [[grips[0], grips[3]]], gap: 0.02 });
  expect(p.operation(grips.slice(0, 3), 1)).toBeNull();
  expect(p.clear()).toBe(true);
  expect(p.operation(grips, 1)).toBeNull();
});

it('does not reuse a cancelled pinch pick or silently adjust a bad gap', () => {
  const p = new PinchPlan();
  for (const i of [-1, 0, 0, 8, 1.3]) p.toggle(i);
  expect(p.pending).toBeUndefined();
  expect(p.ready).toBe(false);
  p.toggle(1);
  p.toggle(2);
  for (const gap of [0, 0.19999, 20.1, NaN]) expect(p.operation(grips, gap)).toBeNull();
  expect(p.ready).toBe(true);
  p.toggle(3);
  p.toggle(1);
  p.toggle(4);
  expect(p.pairs).toEqual([[3, 4]]);
});

it('leaves the third hand supporting the only possible pair', () => {
  const p = new PinchPlan();
  p.toggle(2, 3);
  p.toggle(0, 3);
  p.toggle(1, 3);
  expect(p.ready).toBe(true);
  expect(p.pairs).toEqual([[2, 0]]);
  p.toggle(0, 3);
  p.toggle(1, 3);
  p.toggle(2, 3);
  expect(p.pairs).toEqual([[1, 2]]);
});

it('pinches three pairs with two supports or four pairs without a support', () => {
  const p = new PinchPlan();
  const points: UV[] = Array.from({ length: 8 }, (_, i) => [i / 100, 0.02]);
  for (const i of [2, 6, 4, 7, 5, 3]) p.toggle(i);
  const pairs = [
    [points[2], points[6]],
    [points[4], points[7]],
    [points[5], points[3]],
  ];
  expect(p.operation(points, 0.9)).toEqual({ op: 'pinch', pairs, gap: 0.0009 });
  p.toggle(1);
  p.toggle(0);
  expect(p.operation(points, 1)).toEqual({
    op: 'pinch',
    pairs: [...pairs, [points[1], points[0]]],
    gap: 0.001,
  });
  p.toggle(5);
  expect(p.pairs).toEqual([
    [2, 6],
    [4, 7],
    [1, 0],
  ]);
});

it('submits one path of absolute offsets and does not duplicate its final step', () => {
  const plan = new HandPlan(),
    send = vi.fn(() => true);
  plan.set(7, [0.02, 0, 0.01]);
  expect(plan.add(8)).toBe(true);
  expect(plan.add(8)).toBe(false);
  plan.set(7, [0.03, 0.01, 0.02]);
  plan.set(3, [0.015, 0, -0.002]);
  expect(plan.add(8)).toBe(true);
  expect(plan.submit(7, send)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(plan.trail(7, new Vector3()).map((p) => p.toArray())).toEqual([
    [0, 0, 0],
    [0.02, 0, 0.01],
    [0.03, 0.01, 0.02],
  ]);
  const frame = Array.from({ length: 7 }, () => [0, 0, 0]);
  const second = frame.slice();
  second[3] = [0.015, 0, -0.002];
  expect(plan.submit(8, send, 'feather')).toBe(true);
  expect(send).toHaveBeenCalledWith({
    type: 'commit',
    op: {
      op: 'move',
      swept: true,
      glide: true,
      forceOnly: true,
      touch: 'feather',
      path: [
        [...frame, [0.02, 0, 0.01]],
        [...second, [0.03, 0.01, 0.02]],
      ],
    },
  });
  expect(plan.steps).toBe(0);
  expect(plan.submit(8, send)).toBe(false);
});

it('enforces the maximum simultaneous distance, with a return to the starting point', () => {
  const plan = new HandPlan(),
    send = vi.fn(() => true);
  plan.set(0, [0.401, 0, 0]);
  expect(plan.add(2)).toBe(false);
  plan.set(0, [0.4, 0, 0]);
  plan.set(1, [-0.4, 0, 0]);
  expect(plan.add(2)).toBe(true);
  plan.set(0, [-0.4, 0, 0]);
  plan.set(1, [0.4, 0, 0]);
  expect(plan.add(2)).toBe(true);
  plan.set(1);
  expect(plan.submit(2, send)).toBe(false);
  expect(plan.clear()).toBe(true);
  plan.set(0, [0.12, 0, 0]);
  plan.add(2);
  plan.set(0);
  expect(plan.submit(2, send)).toBe(true);
  expect(send).toHaveBeenCalledWith({
    type: 'commit',
    op: {
      op: 'move',
      swept: true,
      glide: true,
      forceOnly: true,
      path: [
        [
          [0.12, 0, 0],
          [0, 0, 0],
        ],
        [
          [0, 0, 0],
          [0, 0, 0],
        ],
      ],
    },
  });
});

it('allows 23 intermediate steps and one final position', () => {
  const plan = new HandPlan();
  for (let i = 1; i <= 23; i++) {
    plan.set(0, [0.006 * i, 0, 0]);
    expect(plan.add(2)).toBe(true);
  }
  plan.set(0, [0.2, 0, 0]);
  expect(plan.add(2)).toBe(false);
  expect(
    plan.submit(2, (command) => {
      if (command.type !== 'commit' || command.op.op !== 'move') throw Error('Wrong draft type');
      expect(command.op.path).toHaveLength(24);
      expect(command.op.path.at(-1)?.[0]).toEqual([0.2, 0, 0]);
      return true;
    }),
  ).toBe(true);
});

it('records a single-finger arc with its exact waypoint and reopens the ten targets unchanged', () => {
  const plan = new HandPlan();
  plan.arc = true;
  const mid: Delta = [0.02, -0.01, 0.01],
    end: Delta = [0.04, -0.02, 0.002];
  plan.set(0, mid);
  expect(plan.problem(1)).toContain('Steps');
  expect(plan.add(1)).toBe(true);
  plan.set(0, end);
  const trail = plan.trail(0, new Vector3());
  const send = vi.fn((_command: unknown) => true);
  expect(plan.submit(1, send, 'light')).toBe(true);
  expect(plan.steps).toBe(0);
  const path = trail.slice(1).map((p) => [p.toArray()]);
  expect(path).toHaveLength(10);
  expect(path[4]).toEqual([mid]);
  expect(path[9]).toEqual([end]);
  const op = {
    op: 'move',
    swept: true,
    glide: true,
    forceOnly: true,
    steady: true,
    narrow: true,
    alignSamples: true,
    adaptive: true,
    path,
    touch: 'light',
  } as const;
  expect(stepName(op)).toBe('Move finger');
  expect(send).toHaveBeenCalledWith({ type: 'commit', op });
  expect(plan.resume(path, 1, op.alignSamples)).toBe(true);
  expect(plan.steps).toBe(9);
  expect(plan.arc).toBe(false);
  expect(plan.submit(1, send, 'light')).toBe(true);
  expect(send).toHaveBeenNthCalledWith(2, { type: 'commit', op });
});

it('keeps one-finger steps tied to the same grip count and drops them on cancellation', () => {
  const plan = new HandPlan();
  const send = vi.fn(() => true);
  plan.set(0, [0.02, 0.01, 0]);
  expect(plan.add(1)).toBe(true);
  expect(plan.submit(0, send)).toBe(false);
  expect(plan.submit(2, send)).toBe(false);
  expect(plan.resume([[]], 0)).toBe(false);
  expect(plan.resume([Array.from({ length: 9 }, () => [0, 0, 0])], 9)).toBe(false);
  expect(plan.clear()).toBe(true);
  expect(plan.submit(1, send)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  const origin = new Vector3(0.1, 0.08, 0.04);
  plan.set(0, [0, 0, 0.01]);
  expect(plan.add(1)).toBe(true);
  plan.set(0, [0, 0, 0.03]);
  expect(plan.goal(0, origin)?.z).toBeCloseTo(0.07, 9);
  expect(plan.submit(1, send)).toBe(true);
  expect(send).toHaveBeenCalledWith({
    type: 'commit',
    op: {
      op: 'move',
      swept: true,
      glide: true,
      forceOnly: true,
      steady: true,
      narrow: true,
      adaptive: true,
      path: [[[0, 0, 0.01]], [[0, 0, 0.03]]],
    },
  });
  expect(plan.trail(0, origin)).toEqual([origin]);
});

it('aims at a raised pin with an editable waypoint and no immediate send', () => {
  const plan = new HandPlan();
  const start = new Vector3(0.02, 0.01, 0.01);
  const pin = new Vector3(0.14, 0.1, 0.03);
  expect(plan.aimAtPin(start, start)).toBe(false);
  expect(plan.aimAtPin(start, new Vector3(0.5, 0, 0))).toBe(false);
  expect(plan.aimAtPin(start, pin)).toBe(true);
  expect(plan.steps).toBe(1);
  expect(plan.goal(0, start)?.distanceTo(new Vector3(0.14, 0.1, 0.032))).toBeLessThan(1e-9);
  expect(plan.goal(0, start, 0)?.z).toBeCloseTo(0.105);
  plan.moveWaypoint(0, 0, [0.07, 0.045, 0.08]);
  expect(plan.trail(0, start)[5]?.x).toBeCloseTo(0.09);
  expect(plan.trail(0, start)).toHaveLength(11);
  expect(pin.z).toEqual(0.03);
  expect(plan.clear()).toBe(true);
  expect(plan.goal(0, start)).toBeUndefined();
});

it('aims independent upper and lower arcs while leaving other contacts alone', () => {
  const plan = new HandPlan();
  const p = new Vector3(0, 0, 0.1);
  const q = new Vector3(0.08, 0, 0.09);
  const r = new Vector3(0, 0.12, 0.11);
  plan.set(2, [0.01, 0, 0]);
  expect(plan.aimFinger(1, 4, p, q, true)).toBe(true);
  expect(plan.aimFinger(0, 4, p, r, false)).toBe(true);
  expect(plan.aimFinger(0, 4, p, p, true)).toBe(false);
  expect(plan.aimFinger(3, 3, p, r, true)).toBe(false);
  expect(plan.aimFinger(1, 2, p, r, true)).toBe(false);
  expect(plan.aimFinger(1, 4, p, new Vector3(Number.NaN, 0, 0), false)).toBe(false);
  expect(plan.goal(1, p, 0)?.z).toBeCloseTo(0.05);
  expect(plan.goal(1, p)?.z).toBeCloseTo(0.088);
  expect(plan.goal(0, p, 0)?.z).toBeCloseTo(0.17);
  expect(plan.goal(0, p)?.z).toBeCloseTo(0.112);
  expect(plan.goal(2, p, 0)?.x).toBeCloseTo(0.005);
  expect(plan.waypoints(3, p)).toEqual([]);
  const send = vi.fn(() => true);
  expect(plan.submit(4, send)).toBe(true);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      op: expect.objectContaining({
        path: expect.arrayContaining([
          [
            [0, 0.06, expect.closeTo(0.07, 6)],
            [0.04, 0, expect.closeTo(-0.05, 6)],
            [0.005, 0, 0],
            [0, 0, 0],
          ],
        ]),
      }),
    }),
  );
});

it('staggers arcs without losing exact controls on retry, replay or reset', () => {
  const plan = new HandPlan();
  const start = new Vector3();
  const target = new Vector3(0.12, 0, 0);
  expect(plan.retime(0, 1)).toBeUndefined();
  plan.aimFinger(0, 3, start, target, false);
  plan.aimFinger(1, 3, start, target, true);
  expect(plan.retime(2, -1)).toBeUndefined();
  expect(plan.retime(0, 1)).toBeCloseTo(7 / 12);
  plan.moveWaypoint(2, 0, [0, 0, 0.012]);
  for (let i = 0; i < 3; i++) plan.retime(2, -1);
  const t = plan.trail(0, start);
  expect(t).toHaveLength(13);
  expect(t[7]?.toArray()).toEqual([0.06, 0, 0.06]);
  expect(t.at(-1)?.toArray()).toEqual([0.12, 0, 0.002]);
  expect(plan.trail(1, start)[6]?.z).toBe(-0.06);
  const press = plan.trail(2, start);
  expect(press[3]?.z).toBe(0.012);
  expect(press.at(-1)?.length()).toBe(0);
  const send = vi.fn(() => true);
  expect(plan.submit(3, send)).toBe(true);
  expect(plan.restoreRejected(3)).toBe(true);
  expect(plan.trail(0, start)).toEqual(t);
  expect(plan.submit(3, send)).toBe(true);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  plan.clear();
  plan.aimFinger(0, 3, start, target, false);
  expect(plan.trail(0, start)).toHaveLength(11);
  expect(plan.retime(0, -1)).toBeCloseTo(5 / 12);
  expect(plan.retime(0, 1)).toBe(0.5);
  expect(plan.trail(0, start)).toHaveLength(11);
});

it('requests the same temporary support for each single-finger path', () => {
  for (const touch of ['light', 'feather'] as const) {
    const plan = new HandPlan();
    const send = vi.fn(() => true);
    plan.set(0, [0, 0, 0.02]);
    expect(plan.submit(1, send, touch)).toBe(true);
    expect(send).toHaveBeenCalledWith({
      type: 'commit',
      op: {
        op: 'move',
        swept: true,
        glide: true,
        forceOnly: true,
        touch,
        path: [[[0, 0, 0.02]]],
        steady: true,
        narrow: true,
        adaptive: true,
      },
    });
  }
});

it('restores an editable arc after rejection, preserving the other moving and stationary fingers', () => {
  const plan = new HandPlan();
  const mid: Delta = [0.02, 0.01, 0.02];
  const finish: Delta = [-0.02, 0, 0.005];
  plan.arc = true;
  plan.set(0, mid);
  plan.set(2, [-0.01, 0, 0.02]);
  expect(plan.add(3)).toBe(true);
  plan.set(0, [0.08, 0, 0.004]);
  plan.set(2, finish);
  const origin = new Vector3();
  const original = plan.trail(0, origin);
  const send = vi.fn(() => true);
  expect(plan.submit(3, send, 'light')).toBe(true);
  expect(plan.steps).toBe(0);
  expect(plan.submit(3, send, 'light')).toBe(false);
  expect(plan.restoreRejected(3)).toBe(true);
  expect(plan.restoreRejected(3)).toBe(false);
  expect(plan.steps).toBe(1);
  expect(plan.arc).toBe(true);
  expect(plan.trail(0, origin)).toEqual(original);
  expect(send).toHaveBeenCalledTimes(1);
  const shorter: Delta = [0.04, 0, 0.004];
  plan.set(0, shorter);
  expect(
    plan.submit(3, (command) => {
      if (command.type !== 'commit' || command.op.op !== 'move') throw Error('Wrong draft type');
      expect(command.op.path).toHaveLength(10);
      expect(command.op.path[4]?.[0]).toEqual(mid);
      expect(command.op.path[9]).toEqual([shorter, [0, 0, 0], finish]);
      return true;
    }),
  ).toBe(true);
});

it('abandons an outstanding draft on a changed mesh, gesture, grip count, mode or history edit', () => {
  const submitted = () => {
    const plan = new HandPlan();
    plan.set(0, [0.02, 0, 0]);
    expect(plan.add(2)).toBe(true);
    plan.set(0);
    expect(plan.submit(2, () => true)).toBe(true);
    return plan;
  };
  const plan = submitted();
  expect(plan.restoreRejected(2)).toBe(true);
  expect(plan.trail(0, new Vector3()).map((p) => p.x)).toEqual([0, 0.02, 0]);
  const reset = submitted();
  reset.clear();
  expect(reset.restoreRejected(2)).toBe(false);
  const fresh = submitted();
  fresh.set(1, [0, 0, 0.01]);
  expect(fresh.restoreRejected(2)).toBe(false);
  expect(fresh.goal(1, new Vector3())?.z).toBe(0.01);
  const changed = submitted();
  expect(changed.restoreRejected(1)).toBe(false);
  expect(changed.restoreRejected(2)).toBe(false);
  const switched = submitted();
  switched.arc = true;
  expect(switched.restoreRejected(2)).toBe(false);
  const history = submitted();
  expect(
    history.resume(
      [
        [
          [0, 0.04, 0],
          [0, 0, 0],
        ],
      ],
      2,
    ),
  ).toBe(true);
  expect(history.restoreRejected(2)).toBe(false);
  expect(history.goal(0, new Vector3())?.y).toBe(0.04);
});

it('edits the original arc control, not its ten samples, and retains the final target', () => {
  const plan = new HandPlan();
  const contact = new Vector3(0.1, 0.02, 0);
  const finish: Delta = [0.06, 0, 0];
  plan.arc = true;
  plan.set(0, [0.03, 0, 0.02]);
  expect(plan.add(2)).toBe(true);
  expect(plan.waypoints(0, contact)).toEqual([]);
  plan.set(0, finish);
  expect(plan.waypoints(1, contact)).toEqual([]);
  expect(plan.waypoints(0, contact)).toEqual([{ point: new Vector3(0.13, 0.02, 0.02), step: 0 }]);
  plan.moveWaypoint(0, 0, [0.03, 0, 0.012]);
  const trail = plan.trail(0, contact);
  expect(trail).toHaveLength(11);
  expect(trail[5]?.z).toBe(0.012);
  expect(trail[10]).toEqual(contact.clone().add(new Vector3(...finish)));
});

it('adjusts just one step of a rejected path without altering the submitted command', () => {
  const plan = new HandPlan();
  const origin = new Vector3();
  plan.set(1, [0, 0, 0.01]);
  plan.set(0, [0.02, 0, 0]);
  plan.add(2);
  plan.set(0, [0.04, 0, 0]);
  plan.add(2);
  plan.set(1, [0, 0, 0.03]);
  plan.set(0, [0.06, 0, 0]);
  const paths: Delta[][][] = [];
  const send = (command: import('../src/protocol').Command) => {
    if (command.type !== 'commit' || command.op.op !== 'move') throw Error('Wrong draft type');
    paths.push(command.op.path);
    return true;
  };
  expect(plan.waypoints(1, origin)).toHaveLength(1);
  expect(plan.submit(2, send)).toBe(true);
  expect(plan.restoreRejected(2)).toBe(true);
  plan.moveWaypoint(0, 1, [0.03, 0.01, 0]);
  expect(plan.submit(2, send)).toBe(true);
  expect(paths[0]?.[1]?.[0]).toEqual([0.04, 0, 0]);
  expect(paths[1]?.[1]?.[0]).toEqual([0.03, 0.01, 0]);
  expect(paths[1]?.[1]?.[1]).toEqual(paths[0]?.[1]?.[1]);
  expect(paths[1]?.[0]).toEqual(paths[0]?.[0]);
  expect(paths[1]?.[2]).toEqual(paths[0]?.[2]);
});
