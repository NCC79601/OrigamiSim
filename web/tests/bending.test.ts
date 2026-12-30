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

it('records free pulls as one ordered edit without an automatic reset', () => {
  const { controls, sent, tick, reply } = fixture();
  controls.start([0.04, 0.06], true);
  controls.move([0, 0.09, 0.025]);
  tick();
  controls.move([0.01, 0.1, 0.032]);
  controls.end(true);
  reply();
  tick();
  expect(sent).toEqual([
    { type: 'pull', at: [0.04, 0.06], delta: [0, 0.09, 0.025], finish: false },
    { type: 'pull', delta: [0.01, 0.1, 0.032], finish: true },
  ]);
  controls.start([0.05, 0.1]);
  controls.move([0, 0.01, 0]);
  tick();
  expect(sent.at(-1)?.type).toBe('bend');
});

it('coalesces movement and sends the final displacement even while waiting', () => {
  const { controls, sent, tick, reply } = fixture();
  controls.start([0.1, 0.2]);
  controls.move([0, 0, 0.01]);
  controls.move([0, 0, 0.02]);
  tick();
  controls.move([0, 0, -0.01]);
  tick();
  expect(sent).toEqual([{ type: 'bend', at: [0.1, 0.2], delta: [0, 0, 0.02], hold: false }]);
  controls.end(true);
  reply();
  tick();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({ type: 'bend', delta: [0, 0, -0.01], hold: true });
  expect(stepName({ op: 'bend', at: [0.1, 0.2], path: [[0, 0, 0.01]] })).toBe('Hold bend');
  expect(stepName({ op: 'release' })).toBe('Release');
});

it('stops animation on acknowledgement, cancellation or a new grab', () => {
  const { controls, sent, tick, reply } = fixture();
  controls.start([0.1, 0.2]);
  controls.move([0, 0, 0.03]);
  controls.end(false);
  reply();
  tick();
  expect(controls.releasing).toBe(true);
  expect(sent.at(-1)).toEqual({ type: 'relax' });
  controls.settled();
  reply();
  tick();
  expect(controls.releasing).toBe(false);
  controls.release();
  controls.start([0.2, 0.1]);
  reply();
  tick();
  controls.move([0.001, 0, 0]);
  controls.stop();
  tick();
  expect(sent).toHaveLength(2);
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
  controls.end(true);
  expect(sent).toHaveLength(600);
  expect(sent.at(-1)).toMatchObject({ hold: true });
});
