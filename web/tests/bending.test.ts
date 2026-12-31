import { afterEach, expect, it, vi } from 'vitest';
import { Bending } from '../src/bending';
import { stepName } from '../src/history';
import type { Command } from '../src/protocol';

function fixture() {
  const jobs = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    jobs.set(++id, fn);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => jobs.delete(n));
  const sent: Command[] = [];
  const replies: (() => void)[] = [];
  const limit = vi.fn();
  const controls = new Bending(
    {
      send(cmd) {
        sent.push(cmd);
        return true;
      },
      afterEdits(cb) {
        replies.push(cb);
      },
    },
    limit,
  );
  const tick = () => {
    const batch = [...jobs.values()];
    jobs.clear();
    for (const run of batch) run();
  };
  const reply = () => {
    for (const cb of replies.splice(0)) cb();
  };
  return { controls, sent, tick, reply, limit };
}
afterEach(() => vi.unstubAllGlobals());

it('coalesces movement and sends the final displacement even while waiting', () => {
  const { controls, sent, tick, reply } = fixture();
  controls.start([0.1, 0.2]);
  controls.move([0, 0, 0.01]);
  controls.move([0, 0, 0.02]);
  tick();
  controls.move([0, 0, -0.01]);
  tick();
  expect(sent).toEqual([
    {
      type: 'pull',
      at: [0.1, 0.2],
      refine: true,
      quality: true,
      interactive: true,
      delta: [0, 0, 0.02],
      finish: false,
    },
  ]);
  controls.end();
  reply();
  tick();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({ type: 'pull', delta: [0, 0, -0.01], finish: true });
  expect(stepName({ op: 'pull', at: [0.1, 0.2], path: [[0, 0, 0.03]] })).toBe('Lift paper');
});
it('sends the latest queued target on acknowledgement without waiting for paint', () => {
  const { controls, sent, tick, reply } = fixture();
  controls.start([0.1, 0.1], [], true);
  controls.move([0, 0, 0.002]);
  tick();
  controls.move([0, 0, 0.003]);
  controls.move([0, 0, 0.005]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ interactive: true, hold: true });
  reply();
  expect(sent[1]).toEqual({ type: 'pull', delta: [0, 0, 0.005], finish: false });
  reply();
  expect(sent).toHaveLength(2);
  controls.end();
  tick();
  expect(sent).toHaveLength(3);
  expect(sent[2]).toMatchObject({ finish: true });
});

it('records the other UVs only on group pickup and forgets them after splitting', () => {
  const { controls, sent, tick } = fixture();
  controls.start([0.03, 0.04], [[0.17, 0.04]]);
  controls.move([0, 0, 0.01]);
  tick();
  controls.end();
  controls.start([0.03, 0.04]);
  controls.move([0, 0, -0.01]);
  controls.end();
  expect(sent[0]).toMatchObject({ others: [[0.17, 0.04]] });
  expect(sent[1]).not.toHaveProperty('others');
  expect(sent[2]).not.toHaveProperty('others');
  expect(stepName({ op: 'lower', points: [[0, 0]] })).toBe('Press down layer');
  expect(
    stepName({ op: 'pull', at: [0.03, 0.04], others: [[0.17, 0.04]], path: [[0, 0, 0.01]] }),
  ).toBe('Pull 2 layers');
});
it('starts a persistent hand exactly once and resets the next free drag', () => {
  const { controls, tick, sent } = fixture();
  controls.start([0.02, 0.03], [], true);
  controls.move([0.01, 0, 0.01]);
  tick();
  controls.end();
  controls.start([0.03, 0.02]);
  controls.move([0, 0, 0.02]);
  controls.end();
  expect(sent[0]).toMatchObject({ hold: true, at: [0.02, 0.03] });
  expect(sent[1]).not.toHaveProperty('hold');
  expect(sent[2]).toMatchObject({ quality: true, refine: true });
  expect(sent[2]).not.toHaveProperty('hold');
});
it('discards pending animation callbacks on cancellation', () => {
  const { controls, tick, sent } = fixture();
  controls.start([0.1, 0.1]);
  controls.move([0, 0, 0.03]);
  controls.stop();
  tick();
  expect(sent).toHaveLength(0);
});
it('leaves one final step at the limit and never silently drops a hold', () => {
  const { controls, tick, reply, limit, sent } = fixture();
  controls.start([0.1, 0.2]);
  for (let i = 0; i < 600; i++) {
    controls.move([0, 0, 0.01]);
    tick();
    reply();
  }
  expect(limit).toHaveBeenCalledOnce();
  controls.end();
  expect(sent).toHaveLength(600);
  expect(sent.at(-1)).toMatchObject({ finish: true });
});

it('keeps the lift and insertion on a fast hold released before the first paint', () => {
  const { controls, tick, sent } = fixture();
  controls.start([0.02, 0.08], [], true);
  controls.move([0, 0, 0.018]);
  controls.move([0.013, 0, 0.018]);
  controls.move([0.026, 0, 0.018]);
  controls.move([0.026, 0, -0.002]);
  controls.end();
  tick();
  expect(sent).toEqual([
    {
      type: 'pull',
      at: [0.02, 0.08],
      hold: true,
      interactive: true,
      finish: true,
      via: [
        [0, 0, 0.018],
        [0.026, 0, 0.018],
      ],
      delta: [0.026, 0, -0.002],
    },
  ]);
});

it('retains pending reversals without duplicating acknowledged samples or delaying release', () => {
  const { controls, tick, reply, sent } = fixture();
  controls.start([0.02, 0.08], [], true);
  controls.move([0, 0, 0.002]);
  tick();
  controls.move([0, 0, 0.015]);
  controls.move([0, 0, 0.006]);
  controls.move([0.04, 0.04, 0.006]);
  reply();
  expect(sent[1]).toEqual({ type: 'pull', delta: [0, 0, 0.015], finish: false });
  controls.end();
  reply();
  tick();
  expect(sent[2]).toEqual({
    type: 'pull',
    via: [[0, 0, 0.006]],
    delta: [0.04, 0.04, 0.006],
    finish: true,
  });
  expect(sent).toHaveLength(3);
});

it('bounds the tail even during slow replies and preserves the highest and lowest excursions', () => {
  const { controls, tick, sent } = fixture();
  controls.start([0.02, 0.08], [], true);
  controls.move([0, 0, 0.002]);
  tick();
  for (let i = 1; i <= 44; i++)
    controls.move([0.001 * i, (i % 2) * 0.01, i === 8 ? 0.023 : i === 32 ? -0.013 : 0]);
  controls.end();
  expect(sent).toHaveLength(2);
  const frame = sent[1];
  if (frame?.type !== 'pull') throw new Error('Missing final hand frame');
  const via = frame.via;
  expect(via?.length).toBeLessThanOrEqual(8);
  expect(via).toContainEqual([0.008, 0, 0.023]);
  expect(via).toContainEqual([0.032, 0, -0.013]);
  expect(sent[1]).toMatchObject({ delta: [0.044, 0, 0], finish: true });
});

it('does not carry a cancelled hand path into the next free pull', () => {
  const { controls, sent } = fixture();
  controls.start([0.01, 0.01], [], true);
  controls.move([0, 0, 0.02]);
  controls.move([0.02, 0, 0.02]);
  controls.stop();
  controls.start([0.07, 0.08]);
  controls.move([0, 0, 0.02]);
  controls.move([0.02, 0.01, -0.003]);
  controls.end();
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toHaveProperty('via');
  expect(sent[0]).toMatchObject({ delta: [0.02, 0.01, -0.003], finish: true });
});

it('counts release waypoints against the same 600-sample hand budget', () => {
  const { controls, tick, reply, sent } = fixture();
  controls.start([0.02, 0.08], [], true);
  for (let i = 0; i < 598; i++) {
    controls.move([0.01, 0, 0]);
    tick();
    reply();
  }
  controls.move([0.01, 0, 0.02]);
  controls.move([0.03, 0, 0.02]);
  controls.move([0.03, 0, -0.001]);
  controls.end();
  expect(sent).toHaveLength(599);
  const final = sent.at(-1);
  if (final?.type !== 'pull') throw new Error('Missing final hand frame');
  expect(final.via).toHaveLength(1);
  expect(final.delta).toEqual([0.03, 0, -0.001]);
  expect(final.finish).toBe(true);
});
