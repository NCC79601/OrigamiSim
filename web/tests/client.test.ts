import { afterEach, expect, it, vi } from 'vitest';
import { StudioClient } from '../src/client';
import type { EdgeGrip, FoldDocument } from '../src/protocol';

const example: FoldDocument = { version: 2, paper: 'square', ops: [], cursor: 0 };
function edge(progress: number): EdgeGrip {
  return { op: 'edge', at: [0, 0.1], target: [0.2, 0.1], progress };
}
class TestSocket {
  static OPEN = 1;
  static latest: TestSocket;
  readyState = 1;
  sent: string[] = [];
  onmessage?: (e: { data: unknown }) => void;
  onclose?: () => void;
  constructor() {
    TestSocket.latest = this;
  }
  send(raw: string) {
    this.sent.push(raw);
  }
  close() {
    this.onclose?.();
  }
  event(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
  pair(id: number, preview = false) {
    this.event({ type: 'state', id, preview, ...(preview ? {} : { document: example }) });
    const mesh = new ArrayBuffer(88);
    new Uint32Array(mesh, 0, 4).set([0x314d534f, id, 3, 1]);
    new Uint32Array(mesh, 76, 3).set([0, 1, 2]);
    this.onmessage?.({ data: mesh });
  }
  handshake() {
    this.event({ type: 'hello', version: '2.22.0' });
    this.pair(0);
  }
}
function fixture() {
  vi.useFakeTimers();
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost:8765' });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('WebSocket', TestSocket);
  const hooks = { ready: vi.fn(), frame: vi.fn(), error: vi.fn() };
  const client = new StudioClient(hooks);
  const socket = TestSocket.latest;
  expect(client.send({ type: 'undo' })).toBe(false);
  socket.handshake();
  return { client, socket, hooks };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('coalesces previews only and discards stale responses after commit', () => {
  const { client, socket, hooks } = fixture();
  for (const angle of [0.1, 0.2, 0.3]) client.send({ type: 'preview', op: edge(angle) });
  expect(socket.sent).toHaveLength(1);
  socket.pair(1, true);
  expect(JSON.parse(socket.sent[1] ?? '')).toEqual({ type: 'preview', op: edge(0.3), id: 2 });
  client.send({ type: 'preview', op: edge(0.4) });
  client.send({ type: 'commit', op: edge(0.5) });
  client.send({ type: 'undo' });
  socket.pair(2, true);
  socket.pair(3);
  socket.pair(4);
  expect(socket.sent).toHaveLength(4);
  expect(hooks.frame.mock.calls.map(([state]) => state.id)).toEqual([0, 1, 3, 4]);
  client.dispose();
});

it('coalesces endpoint edits and never shows a draft after cancel', () => {
  const { client, socket, hooks } = fixture();
  for (const right of [0.091, 0.095, 0.108]) client.send({ type: 'preview', op: edge(right) });
  expect(socket.sent).toHaveLength(1);
  socket.pair(1, true);
  expect(JSON.parse(socket.sent[1] ?? '')).toEqual({
    id: 2,
    type: 'preview',
    op: edge(0.108),
  });
  client.send({ type: 'cancel' });
  socket.pair(2, true);
  socket.pair(3);
  expect(hooks.frame.mock.calls.map(([state]) => state.id)).toEqual([0, 1, 3]);
  client.dispose();
});

it('skips an invalid grip draft but reports a rejected final edit', () => {
  const { client, socket, hooks } = fixture();
  const op = edge(0.3);
  client.send({ type: 'preview', op });
  client.send({ type: 'preview', op: edge(0.4) });
  socket.event({ type: 'error', id: 1, message: 'too close' });
  expect(hooks.error).not.toHaveBeenCalled();
  expect(socket.sent).toHaveLength(2);
  socket.pair(2, true);
  client.send({ type: 'commit', op });
  socket.event({ type: 'error', id: 3, message: 'too close' });
  expect(hooks.error).toHaveBeenCalledWith('too close');
  client.dispose();
});

it('restores the last acknowledged document after a disconnect', () => {
  const { client, socket, hooks } = fixture();
  client.send({ type: 'preview', op: edge(1) });
  socket.pair(1, true);
  socket.close();
  expect(hooks.ready).toHaveBeenLastCalledWith(false);
  vi.advanceTimersByTime(1500);
  const next = TestSocket.latest;
  next.handshake();
  expect(JSON.parse(next.sent[0] ?? '')).toEqual({ type: 'load', id: 2, document: example });
  next.pair(2);
  expect(hooks.frame.mock.calls.map(([state]) => state.id)).toEqual([0, 1, 2]);
  client.dispose();
});
it('reports a rejected operation and refuses an unmatched response', () => {
  const { socket, hooks, client } = fixture();
  client.send({ type: 'undo' });
  socket.event({ type: 'error', id: 1, message: 'Invalid history' });
  expect(hooks.error).toHaveBeenCalledWith('Invalid history');
  socket.onmessage?.({ data: new ArrayBuffer(0) });
  expect(hooks.ready).toHaveBeenLastCalledWith(false);
  client.dispose();
});

it('does not save or seek stale history while a numeric edit is pending', () => {
  const { socket, hooks, client } = fixture();
  const read = vi.fn();
  client.send({ type: 'commit', op: edge(1) });
  client.afterEdits(read);
  expect(read).not.toHaveBeenCalled();
  socket.pair(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(hooks.frame.mock.invocationCallOrder.at(-1)).toBeLessThan(
    read.mock.invocationCallOrder[0] ?? 0,
  );
  client.afterEdits(read);
  expect(read).toHaveBeenCalledTimes(2);
  client.send({ type: 'load', document: example });
  client.afterEdits(read);
  socket.event({ type: 'error', message: 'Rejected', id: 2 });
  client.send({ type: 'undo' });
  socket.pair(3);
  expect(read).toHaveBeenCalledTimes(2);
  client.dispose();
});

it('matches a rejected move by request id and allows retry after rejection or acceptance', () => {
  const { client, socket, hooks } = fixture();
  const move = () => client.send({ type: 'commit', op: { op: 'move', path: [[[0.001, 0, 0]]] } });
  expect(move()).toBe(true);
  expect(move()).toBe(false);
  socket.event({ type: 'error', id: 1, message: 'Taut' });
  expect(hooks.error).toHaveBeenLastCalledWith('Taut', 'move');
  expect(move()).toBe(true);
  socket.pair(2);
  expect(move()).toBe(true);
  socket.pair(3);
  expect(client.send({ type: 'undo' })).toBe(true);
  socket.event({ type: 'error', id: 4, message: 'Cannot undo' });
  expect(hooks.error).toHaveBeenLastCalledWith('Cannot undo');
  expect(move()).toBe(true);
  socket.close();
  vi.advanceTimersByTime(1500);
  const next = TestSocket.latest;
  next.handshake();
  next.pair(6);
  expect(move()).toBe(true);
  client.dispose();
});
