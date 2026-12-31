import { Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { HandPlan } from '../src/hand-plan';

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
  expect(plan.submit(6, send)).toBe(false);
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
