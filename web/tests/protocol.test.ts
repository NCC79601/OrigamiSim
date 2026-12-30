import { expect, test } from 'vitest';
import { degrees, example, radians, stepName } from '../src/history';
import { decodeMesh } from '../src/protocol';

function packet() {
  const bytes = new ArrayBuffer(88);
  new Uint32Array(bytes, 0, 4).set([0x314d534f, 42, 3, 1]);
  new Float32Array(bytes, 16, 15).set([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1]);
  new Uint32Array(bytes, 76, 3).set([0, 1, 2]);
  return bytes;
}
test('decode a full frame without modifying the input', () => {
  const data = packet();
  const m = decodeMesh(data);
  expect(m.id).toBe(42);
  expect(m.positions.buffer).toBe(data);
  expect([...m.positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  expect([...m.uvs]).toEqual([0, 0, 1, 0, 0, 1]);
  expect([...m.indices]).toEqual([0, 1, 2]);
  expect(data).toEqual(packet());
});
test('reject invalid lengths, magic, coordinates, triangle indices and counts', () => {
  for (const len of [0, 15, 16, 87, 89]) expect(() => decodeMesh(new ArrayBuffer(len))).toThrow();
  for (const offset of [0, 8, 12, 16, 52, 84]) {
    const data = packet();
    new DataView(data).setUint32(offset, 0xffffffff, true);
    expect(() => decodeMesh(data)).toThrow();
  }
});
test('signed angle conversion and timeline entries preserve flat, mountain and valley', () => {
  for (const d of [-175, -33.7, 0, 125.5, 175]) expect(degrees(radians(d))).toBe(d);
  expect(degrees(radians(-181))).toBe(-175);
  expect(degrees(radians(180))).toBe(175);
  expect(example.ops.map((op) => stepName(op))).toEqual(['Draw crease', 'Valley fold']);
  expect(stepName({ op: 'clear' })).toBe('Clear crease');
  expect(stepName()).toBe('A4 sheet');
  expect([-1, 0, 1].map((angle) => stepName({ op: 'fold', angle }))).toEqual([
    'Mountain fold',
    'Unfold',
    'Valley fold',
  ]);
});
