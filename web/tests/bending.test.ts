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
