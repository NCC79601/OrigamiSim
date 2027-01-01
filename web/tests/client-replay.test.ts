import { afterEach, expect, it, vi } from 'vitest';
import { StudioClient } from '../src/client';
import { type FoldDocument, VERSION } from '../src/protocol';

const saved: FoldDocument = {
  version: 2,
  paper: 'square',
  ops: [{ op: 'carry', height: 0.01 }],
  cursor: 1,
};
class Session {
  static OPEN = 1;
  static latest: Session;
  readyState = 1;
  sent: unknown[] = [];
  onmessage?: (message: { data: unknown }) => void;
  onclose?: () => void;
  constructor() {
    Session.latest = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.onclose?.();
  }
  event(obj: unknown) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  ready() {
    this.event({ type: 'hello', version: VERSION });
    this.done(0, { version: 2, paper: 'square', ops: [], cursor: 0 });
  }
  done(id: number, document: FoldDocument) {
    this.event({ type: 'state', id, preview: false, document });
    const mesh = new ArrayBuffer(88);
    new Uint32Array(mesh, 0, 4).set([0x314d534f, id, 3, 1]);
    new Uint32Array(mesh, 76, 3).set([0, 1, 2]);
    this.onmessage?.({ data: mesh });
  }
}
function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost:8765' });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('WebSocket', Session);
  const hooks = {
    frame: vi.fn(),
    error: vi.fn(),
    ready: vi.fn(),
    replay: vi.fn(),
    pressure: vi.fn(),
  };
  const client = new StudioClient(hooks);
  const initial = Session.latest;
  initial.ready();
  return { client, initial, hooks };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('suspends edits throughout a slow open and drops its view on rejection', () => {
  const { client, initial, hooks } = setup();
  expect(client.send({ type: 'load', document: saved })).toBe(true);
  const restoreView = vi.fn();
  client.afterEdits(restoreView);
  vi.advanceTimersByTime(46000);
  expect(hooks.replay).toHaveBeenLastCalledWith('opening', 1);
  expect(client.send({ type: 'load', document: saved })).toBe(false);
  expect(client.send({ type: 'undo' })).toBe(false);
  initial.event({ type: 'error', id: 1, message: 'Rejected file' });
  expect(hooks.replay).toHaveBeenLastCalledWith(null);
  expect(client.send({ type: 'redo' })).toBe(true);
  initial.done(2, saved);
  expect(restoreView).not.toHaveBeenCalled();
  client.dispose();
});
it.each(['dab', 'iron'] as const)('waits for the pressed mesh after %s', (kind) => {
  const { client, initial, hooks } = setup();
  const tap = () =>
    client.send({
      type: 'commit',
      op:
        kind === 'iron'
          ? { op: kind, path: [[0.1, 0.1]], radius: 0.022 }
          : { op: kind, balanced: true, path: [[0.1, 0.1]], radius: 0.022 },
    });
  expect(tap()).toBe(true);
  expect(hooks.pressure).toHaveBeenLastCalledWith(true);
  expect(tap()).toBe(false);
  expect(initial.sent).toHaveLength(1);
  initial.done(1, saved);
  expect(hooks.pressure).toHaveBeenLastCalledWith(false);
  expect(tap()).toBe(true);
  initial.event({ type: 'error', id: 2, message: 'Blocked' });
  expect(hooks.pressure).toHaveBeenLastCalledWith(false);
  expect(tap()).toBe(true);
  initial.close();
  expect(hooks.pressure).toHaveBeenLastCalledWith(false);
  client.dispose();
});
it('never sends stale edits to a fresh session, including after failed restoration', () => {
  const { client, initial, hooks } = setup();
  client.send({ type: 'load', document: saved });
  initial.done(1, saved);
  client.send({ type: 'undo' });
  initial.close();
  expect(hooks.replay).toHaveBeenLastCalledWith('offline');
  vi.advanceTimersByTime(1500);
  const fresh = Session.latest;
  fresh.ready();
  expect(fresh.sent).toEqual([{ type: 'load', id: 3, document: saved }]);
  expect(hooks.ready).toHaveBeenLastCalledWith(false);
  expect(hooks.replay).toHaveBeenLastCalledWith('restoring', 1);
  expect(client.send({ type: 'undo' })).toBe(false);
  fresh.event({ type: 'error', id: 3, message: 'Restoration failed' });
  expect(hooks.replay).toHaveBeenLastCalledWith('failed');
  expect(client.send({ type: 'undo' })).toBe(false);
  expect(client.retryRestore()).toBe(true);
  expect(client.retryRestore()).toBe(false);
  expect(fresh.sent.at(-1)).toEqual({ type: 'load', id: 4, document: saved });
  fresh.done(4, saved);
  expect(hooks.replay).toHaveBeenLastCalledWith(null);
  expect(hooks.ready).toHaveBeenLastCalledWith(true);
  expect(hooks.frame.mock.calls.map(([state]) => state.id)).toEqual([0, 1, 4]);
  expect(client.send({ type: 'undo' })).toBe(true);
  client.dispose();
});
it('allows the last file to be saved without retrying an incompatible version forever', () => {
  const { client, initial, hooks } = setup();
  initial.close();
  vi.advanceTimersByTime(1500);
  const fresh = Session.latest;
  fresh.event({ type: 'hello', version: '0.0.0' });
  vi.advanceTimersByTime(9000);
  expect(hooks.replay).toHaveBeenLastCalledWith('incompatible');
  expect(Session.latest).toBe(fresh);
  const save = vi.fn();
  client.afterEdits(save);
  expect(save).toHaveBeenCalledOnce();
  client.dispose();
});
