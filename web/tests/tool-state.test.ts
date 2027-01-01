import { describe, expect, it } from 'vitest';
import type { Bench, UV } from '../src/protocol';
import { type ToolSelection, toolAllowed, toolState } from '../src/tool-state';

const open = { spread: true, held: null };
const folded = { spread: false, held: null };
const at: UV = [0.02, 0.05];
const selection = (count: number, focused = true): ToolSelection => ({
  merged: undefined,
  spot: undefined,
  joined: false,
  selection: { count: 4, index: focused ? 0 : 1 },
  selected: Array.from({ length: count }, (_, i): UV => [at[0] + i * 0.01, at[1]]),
  active: at,
  isSelected: focused,
});
const clear: ToolSelection = {
  merged: undefined,
  spot: undefined,
  joined: false,
  selection: { count: 0, index: 0 },
  active: undefined,
  isSelected: false,
  selected: [],
};

describe('tool options', () => {
  it('distinguishes the current depth from selected faces', () => {
    const first = toolState('pick', folded, selection(1));
    expect(first).toMatchObject({
      locked: true,
      toggle: false,
      merge: false,
      canMerge: false,
      lower: true,
    });
    const next = toolState('pick', folded, selection(1, false));
    expect(next.hint).toContain('Add');
    expect(next.canMerge).toBe(false);
    expect(next.toggle).toBe(true);
    expect(toolState('pick', folded, selection(2))).toMatchObject({
      canMerge: true,
      canToggle: true,
    });
  });
  it('allows removing a selection at the limit without accepting a ninth face', () => {
    expect(toolState('pick', folded, selection(8, false))).toMatchObject({
      canMerge: true,
      canToggle: false,
    });
    expect(toolState('pick', folded, selection(8))).toMatchObject({
      canMerge: true,
      canToggle: true,
    });
    expect(toolState('pick', folded, selection(9)).canMerge).toBe(false);
  });
  it('offers pressing only where material can move', () => {
    expect(toolState('pick', open, selection(2))).toMatchObject({
      merge: false,
      lower: false,
      flatten: false,
    });
    for (const tool of ['angle', 'clamp', 'pin', 'through', 'align'] as const) {
      expect(toolState(tool, folded, selection(2))).toMatchObject({
        merge: false,
        lower: false,
        flatten: false,
      });
    }
    expect(toolState('grab', folded, clear)).toMatchObject({
      merge: false,
      lower: false,
      flatten: true,
    });
    expect(toolState('angle', folded, selection(1)).locked).toBe(false);
  });
  it('adapts hints to real grip coverage independently of selected faces', () => {
    const atEnd: Pick<Bench, 'held' | 'spread' | 'ridge'> = {
      spread: false,
      held: { op: 'edge', at, target: [0.18, 0.05], progress: 1 },
      ridge: [{ a: at, b: [0.11, 0.07], pressed: true }],
    };
    const pressed = toolState('brush', atEnd, selection(2));
    expect(pressed).toMatchObject({ held: true, merge: false, lower: false, locked: false });
    expect(pressed.hint).toContain('complete');
    atEnd.ridge?.push({ a: [0.11, 0.07], b: [0.11, 0.13], pressed: false });
    expect(toolState('brush', atEnd, clear).hint).toContain('dashed');
  });
  it('keeps merged faces distinct from transient selection', () => {
    const active = { ...folded, bonds: [{ a: at, b: at }] };
    expect(toolState('grab', active, clear).hint).toContain('merged');
    expect(toolState('pick', active, selection(2)).canMerge).toBe(true);
  });
});

it('keeps local registration distinct from whole-face actions while a hand stays put', () => {
  const chosen: ToolSelection = {
    ...selection(1),
    spot: { op: 'merge', points: [at, [0.19, 0.05]], stack: true, spot: true },
  };
  const held = { ...folded, grips: [at] };
  for (const sheet of [folded, held]) {
    expect(toolState('pick', sheet, chosen)).toMatchObject({ merge: false, spot: chosen.spot });
    expect(toolState('hold', sheet, chosen).spot).toBeUndefined();
    expect(toolState('fold', sheet, chosen).spot).toBeUndefined();
  }
  const pair = { ...chosen, selected: selection(2).selected };
  expect(toolState('pick', folded, pair)).toMatchObject({ merge: true, spot: chosen.spot });
  expect(toolState('pick', held, pair)).toMatchObject({ merge: false, spot: chosen.spot });
  expect(toolState('pick', folded, { ...pair, joined: true })).toMatchObject({
    merge: false,
    spot: chosen.spot,
  });
  const marker: ToolSelection = { ...clear, spot: { op: 'split', points: [at], spot: true } };
  for (const sheet of [folded, held]) {
    expect(toolState('pick', sheet, marker)).toMatchObject({
      locked: true,
      spot: marker.spot,
      split: undefined,
      merge: false,
      lower: false,
      flatten: false,
      lift: false,
    });
  }
});

it('gives a hand on the flap priority over the older paper selection', () => {
  expect(toolState('pick', folded, selection(1), true).lift).toBe(true);
  expect(toolState('pick', folded, selection(2), true).lift).toBe(false);
  const hand = { at, lift: 0.4, spread: 0 };
  const onPaper = { ...folded, hand };
  expect(toolState('grab', onPaper, selection(1), true)).toMatchObject({
    held: true,
    locked: false,
    merge: false,
    lift: true,
    spread: true,
    canSpread: false,
    lower: true,
    flatten: false,
  });
  hand.lift = 1;
  expect(toolState('grab', onPaper, clear)).toMatchObject({
    lift: false,
    spread: true,
    canSpread: true,
  });
  hand.spread = 1;
  expect(toolState('brush', onPaper, clear)).toMatchObject({
    lift: false,
    spread: false,
    canSpread: false,
    lower: true,
    flatten: false,
  });
});

it('offers a focused split only when a merged layer was selected', () => {
  const selected = { ...selection(1), merged: { at, count: 3 } };
  expect(toolState('pick', folded, selected)).toMatchObject({
    split: selected.merged,
    merge: false,
    flatten: false,
  });
  expect(toolState('grab', folded, selected).split).toBeUndefined();
  expect(toolState('pick', folded, { ...selected, ...selection(1, false) }).split).toBeUndefined();
  expect(toolState('pick', folded, { ...selection(2), merged: selected.merged }).merge).toBe(true);
});

it('holds one hand while selecting the second layer and presses with both hands', () => {
  const one = { ...folded, grips: [at] };
  const selected = { ...selection(1), merged: { at, count: 3 } };
  expect(toolState('pick', one, selected)).toMatchObject({
    locked: true,
    merge: false,
    lower: false,
    split: undefined,
  });
  for (const tool of ['hold', 'pick', 'brush', 'refine', 'pin', 'clamp'] as const)
    expect(toolAllowed(tool, one)).toBe(true);
  for (const tool of ['grab', 'pull', 'angle', 'through', 'align'] as const)
    expect(toolAllowed(tool, one)).toBe(false);
  expect(toolState('pin', one, clear).hint).toContain('Click a lock');
  expect(toolState('hold', { ...one, grips: [at, [0.15, 0.1]] }, clear)).toMatchObject({
    grips: 2,
    held: true,
    lower: true,
    flatten: false,
  });
  expect(toolAllowed('hold', { ...folded, hand: { at, lift: 1, spread: 0 } })).toBe(true);
});

it('keeps the brush radius independent of the whole-sheet refinement control', () => {
  expect(toolState('refine', folded, selection(1))).toMatchObject({
    locked: false,
    context: true,
    painting: true,
    lower: false,
    flatten: false,
  });
});

it('keeps guide picks separate from restraints and pressure commands', () => {
  expect(toolState('fold', folded, selection(1, false))).toMatchObject({
    locked: true,
    toggle: true,
    merge: false,
    lower: false,
    flatten: false,
    context: true,
  });
});

it('offers hover depth picking in Hold unless there is an explicit layer target', () => {
  for (const b of [folded, { ...folded, grips: [at] }]) {
    expect(toolState('hold', b, clear).hint).toContain('Alt + scroll');
    expect(toolState('hold', b, selection(1)).hint).toContain('selected layer');
  }
});
