import { Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { HandPlan, heldPress } from '../src/hand-plan';
import { stepName, supportedPickup, supportedPress } from '../src/history';
import type { Command, FoldDocument, Op } from '../src/protocol';

it('pairs a temporary palm with one pickup and the corresponding press', () => {
  const doc: FoldDocument = {
    version: 2,
    paper: 'square',
    cursor: 3,
    ops: [
      { op: 'palm' },
      { op: 'anchor', at: [0.1, 0.1], panel: false, exact: true },
      { op: 'hold', at: [0, 0], path: [[0, 0, 0]] },
    ],
  };
  const send = vi.fn((_cmd: Command) => true);
  const draft = new HandPlan();
  expect(supportedPickup(doc)).toBe(true);
  expect(draft.aimAtPin(new Vector3(), new Vector3(0.1, 0.1, 0))).toBe(true);
  expect(draft.submit(1, send, undefined, supportedPickup(doc))).toBe(true);
  const cmd = send.mock.calls[0]?.[0];
  if (cmd?.type !== 'commit' || cmd.op.op !== 'move') throw Error('Missing move');
  expect(cmd.op).toMatchObject({ packet: true, narrow: true });
  doc.ops.push(cmd.op, { op: 'unpin' });
  doc.cursor = 5;
  expect(supportedPickup(doc)).toBe(false);
  expect(supportedPress(doc)).toBe(true);
  const press = heldPress({ anchors: [], grips: [[0, 0]] }, undefined, supportedPress(doc));
  expect(press).toMatchObject({ op: 'seat', continueSolve: true, verified: true, rework: true });
  const stop: Op = { op: 'reopen' };
  doc.ops.push(stop);
  doc.cursor++;
  expect(supportedPress(doc)).toBe(false);
  expect(stepName(stop)).toBe('Open last fold');
  expect(stepName({ op: 'palm' })).toBe('Support stack');
  doc.cursor = 1;
  expect(supportedPickup(doc)).toBe(true);
  expect(supportedPress(doc)).toBe(false);
  doc.cursor = 0;
  expect(supportedPickup(doc)).toBe(false);
  expect(supportedPickup()).toBe(false);
  expect(supportedPress()).toBe(false);
});
