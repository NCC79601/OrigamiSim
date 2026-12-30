import { expect, test } from 'vitest';
import { stepName } from '../src/history';
import { editLayout, waterbomb } from '../src/layout';
import type { Layout } from '../src/protocol';

const current: Layout = {
  ...waterbomb,
  angle: 1.2,
  height: 0.192,
  intersection: [0.105, 0.192],
};

test('edits keep material parameters and omit derived points', () => {
  const moved = editLayout(current, { right: 0.108 });
  expect(moved).toEqual({ ...waterbomb, angle: 1.2, right: 0.108 });
  const fixed = editLayout(current, { toggle: true });
  expect(fixed.horizontal).toBe(0.192);
  expect(editLayout({ ...current, ...fixed }, { toggle: true })).toEqual({
    ...waterbomb,
    angle: 1.2,
  });
  expect(editLayout(current, { line: 'A' }).angle).toBe(1.2);
  const switched = editLayout(current, { line: 'C' });
  expect(switched).toEqual({ ...waterbomb, line: 'C' });
  expect(stepName(waterbomb)).toBe('Waterbomb · A');
  expect(stepName(moved, waterbomb)).toBe('Move A');
  expect(stepName(fixed, waterbomb)).toBe('Fix C');
  expect(stepName(waterbomb, fixed)).toBe('Link C');
  expect(stepName(switched, waterbomb)).toBe('Pre-fold C');
});
