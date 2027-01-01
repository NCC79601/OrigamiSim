import { Ray } from 'three';
import { expect, it, vi } from 'vitest';
import { HoldDepth } from '../src/hold-depth';
import type { UV } from '../src/protocol';

const cursor = { clientX: 50, clientY: 40 };
const ray = new Ray();

it('counts trackpad swipes once and wraps deliberate detents in either direction', () => {
  const hits = vi.fn(() => [0, 1, 2].map((x) => ({ at: [x, 0] as UV })));
  const hint = vi.fn();
  const pick = new HoldDepth(hits, hint);
  const wheel = (delta: number, time: number) => pick.scroll(ray, cursor, delta, time);
  for (const [i, d] of [1, 5, 20, 12, 7, 4, 1].entries()) wheel(d, i * 15);
  expect(hint).toHaveBeenCalledOnce();
  expect(hint).toHaveBeenLastCalledWith(expect.stringContaining('Layer 2 / 3'));
  expect(pick.at(cursor)).toEqual([1, 0]);
  wheel(-1, 95);
  expect(pick.at(cursor)).toEqual([0, 0]);
  wheel(-100, 250);
  expect(pick.at(cursor)).toEqual([2, 0]);
  wheel(-100, 280);
  expect(pick.at(cursor)).toEqual([1, 0]);
  expect(hits).toHaveBeenCalledOnce();
  const near = pick.at({ ...cursor, clientX: 52 });
  if (!near) throw Error('Missing depth');
  near[0] = -1;
  expect(pick.at(cursor)).toEqual([1, 0]);
  expect(pick.at({ ...cursor, clientX: 59 })).toBeNull();
  expect(hint).toHaveBeenLastCalledWith('');
  expect(pick.at(cursor)).toBeNull();
  wheel(-1, 285);
  expect(hits).toHaveBeenCalledTimes(2);
  expect(pick.at(cursor)).toEqual([2, 0]);
});

it('does not invent a second grip in open space or along a one-layer edge', () => {
  const hits = vi
    .fn<() => { at: UV }[]>()
    .mockReturnValueOnce([])
    .mockReturnValueOnce([{ at: [0, 0.1] }]);
  const hint = vi.fn();
  const pick = new HoldDepth(hits, hint);
  pick.scroll(ray, cursor, 0, 0);
  expect(hits).not.toHaveBeenCalled();
  pick.scroll(ray, cursor, 1, 0);
  expect(hint).not.toHaveBeenCalled();
  expect(pick.active).toBeUndefined();
  pick.scroll(ray, cursor, 1, 10);
  expect(hint).toHaveBeenCalledWith('Only one layer here');
  expect(pick.at(cursor)).toEqual([0, 0.1]);
  pick.clear();
  expect(pick.active).toBeUndefined();
});
