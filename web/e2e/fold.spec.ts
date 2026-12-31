import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import type { FoldDocument } from '../src/protocol';

test('the same click places and releases a pin on a standing sheet', async ({ page }) => {
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('0 / 0');
  const doc: FoldDocument = {
    version: 2,
    paper: 'square',
    cursor: 1,
    ops: [
      { op: 'turn', scope: 'sheet', a: [0, 0.1], b: [0.2, 0.1], points: [], angle: Math.PI / 2 },
    ],
  };
  await page.locator('#file').setInputFiles({
    name: 'upright.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(count).toHaveText('1 / 1');
  await page.locator('#pin').click();
  const bounds = await page.locator('canvas').boundingBox();
  if (!bounds) throw Error('No viewport');
  const tap = () =>
    page.mouse.click(bounds.x + bounds.width / 2 - 65, bounds.y + bounds.height / 2 + 52);
  await tap();
  await expect(count).toHaveText('2 / 2');
  await expect(page.locator('#anchors button')).toHaveCount(1);
  await tap();
  await expect(count).toHaveText('3 / 3');
  await expect(page.locator('#anchors button')).toHaveCount(0);
});

test('two guided folds from blank paper reach four layers and survive history and reopening', async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.text().includes('Shader Error')) errors.push(msg.text());
  });
  await page.goto('/');
  const el = (id: string) => page.locator(`#${id}`);
  const click = (id: string) => el(id).click();
  const count = el('count');
  await expect(count).toHaveText('0 / 0');
  const bounds = await page.locator('canvas').boundingBox();
  if (!bounds) throw Error('No paper viewport');
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
  camera.resize(bounds.width, bounds.height);
  const tap = (x: number, y: number, dx = 0, dy = 0) => {
    const p = new Vector3(x / 1000, y / 1000, 0).project(camera);
    return page.mouse.click(
      bounds.x + ((1 + p.x) * bounds.width) / 2 + dx,
      bounds.y + ((1 - p.y) * bounds.height) / 2 + dy,
    );
  };

  await click('fold');
  await tap(0, 100, -4, 3);
  await tap(200, 100, 4, -3);
  await expect(el('foldApply')).toBeDisabled();
  await tap(44, 160);
  await expect(el('foldApply')).toBeEnabled();
  await tap(44, 160);
  await expect(el('foldApply')).toBeDisabled();
  await tap(44, 160);
  // Tucking a single flat layer is impossible. The line and face survive rejection.
  await click('foldInside');
  await click('foldApply');
  await expect(el('toast')).toBeVisible();
  await expect(count).toHaveText('0 / 0');
  await expect(el('foldApply')).toBeEnabled();
  await click('foldInside');
  await click('foldApply');
  await expect(count).toHaveText('1 / 1');

  await click('foldMatch');
  await tap(0, 0, 3, -4);
  await tap(200, 0, -4, 3);
  await tap(152, 60);
  await expect(el('layer')).toHaveText('Layer 1 / 2');
  await click('next');
  await expect(el('layer')).toHaveText('Layer 2 / 2');
  await expect(el('selectedNumber')).toHaveText('1');
  await click('foldOnly');
  await click('next');
  await click('toggleFace');
  await expect(el('selectedNumber')).toHaveText('2');
  await el('foldScope').selectOption('stack');
  await click('foldApply');
  await expect(count).toHaveText('2 / 2');

  await click('pick');
  await tap(42, 63);
  await expect(el('layer')).toHaveText('Layer 1 / 4');
  await click('recent');
  await page.locator('#history button').filter({ hasText: 'Fold flap' }).click();
  await expect(count).toHaveText('1 / 2');
  await page.locator('#history button').filter({ hasText: 'Fold stack' }).click();
  await expect(count).toHaveText('2 / 2');
  await click('recent');
  const download = page.waitForEvent('download');
  await click('save');
  const file = await (await download).path();
  const doc = JSON.parse(await readFile(file, 'utf8')) as FoldDocument;
  expect(doc.ops).toMatchObject([
    { op: 'turn', a: [0, 0.1], b: [0.2, 0.1], scope: 'flap', angle: Math.PI },
    { op: 'turn', match: true, scope: 'stack', angle: Math.PI },
  ]);
  const last = doc.ops[1];
  if (last?.op !== 'turn') throw Error('Missing fold');
  expect(last.points).toHaveLength(2);
  await click('new');
  await expect(count).toHaveText('3 / 3');
  await el('file').setInputFiles(file);
  await expect(count).toHaveText('2 / 2');
  await click('pick');
  await tap(42, 63);
  await expect(el('layer')).toHaveText('Layer 1 / 4');
  expect(errors).toEqual([]);
});

test('bisect a sector of a tucked packet with the mouse, then discard the next line', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  const click = (id: string) => page.locator(`#${id}`).click();
  const count = page.locator('#count');
  await expect(count).toHaveText('0 / 0');
  const bounds = await page.locator('canvas').boundingBox();
  if (!bounds) throw Error('No viewport');
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
  camera.resize(bounds.width, bounds.height);
  const tap = (x: number, y: number) => {
    const p = new Vector3(x / 1000, y / 1000, 0).project(camera);
    return page.mouse.click(
      bounds.x + ((1 + p.x) * bounds.width) / 2,
      bounds.y + ((1 - p.y) * bounds.height) / 2,
    );
  };
  const apply = async (n: number) => {
    await click('foldApply');
    await expect(count).toHaveText(`${n} / ${n}`);
  };
  await click('fold');
  await click('foldReverse');
  await tap(1, 199);
  await tap(199, 1);
  await tap(20, 24);
  await apply(1);
  await click('foldReverse');
  await click('foldInside');
  await tap(100, 100);
  await tap(100, 199);
  await tap(26, 187);
  await apply(2);
  await tap(100, 100);
  await tap(199, 100);
  await tap(184, 37);
  await apply(3);
  await click('foldInside');
  await tap(199, 199);
  await tap(101, 157);
  await tap(116, 190);
  await apply(4);
  const download = page.waitForEvent('download');
  await click('save');
  const doc = JSON.parse(await readFile(await (await download).path(), 'utf8')) as FoldDocument;
  const last = doc.ops.at(-1);
  if (last?.op !== 'turn') throw Error('Missing fourth edit');
  expect(last.b[0]).toBeCloseTo(0.1, 9);
  expect(last.b[1]).toBeCloseTo(0.1 + 0.1 * (2 - Math.SQRT2), 9);
  await tap(100, 100);
  await page.keyboard.press('Escape');
  await expect(page.locator('#foldApply')).toBeHidden();
  await expect(count).toHaveText('4 / 4');
});

test('preview a saved fold, preserve its redo suffix and explicitly edit a corner fold', async ({
  page,
}) => {
  const sent: string[] = [];
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string') sent.push(JSON.parse(payload).type);
    }),
  );
  const doc: FoldDocument = {
    version: 2,
    paper: 'square',
    cursor: 3,
    ops: [
      { op: 'turn', a: [0, 0.1], b: [0.2, 0.1], points: [[0, 0.2]], angle: Math.PI, scope: 'flap' },
      {
        op: 'turn',
        a: [0, 0],
        b: [0.2, 0],
        points: [[0.2, 0]],
        angle: -Math.PI,
        scope: 'stack',
        match: true,
      },
      { op: 'turn', a: [0, 0], b: [0.1, 0], points: [], angle: Math.PI / 2, scope: 'sheet' },
    ],
  };
  const el = (id: string) => page.locator(`#${id}`);
  const click = (id: string) => el(id).click();
  await page.goto('/');
  await expect(el('count')).toHaveText('0 / 0');
  await el('file').setInputFiles({
    name: 'turns.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(el('count')).toHaveText('3 / 3');
  await click('recent');
  await expect(el('previewFold')).toBeHidden();
  await page.locator('#history [data-step="1"]').click();
  await expect(el('count')).toHaveText('1 / 3');
  await click('previewFold');
  await expect(el('foldApply')).toHaveText('Next step');
  await expect(el('foldScope')).toHaveValue('stack');
  await expect(el('foldMatch')).toHaveAttribute('aria-pressed', 'true');
  await expect(el('foldDegrees')).toHaveValue('-180');
  await expect(el('layer')).toHaveText('Layer 2 / 2');
  await click('next');
  await click('foldReverse');
  await expect(el('foldApply')).toHaveText('Apply edit');
  await page.keyboard.press('Escape');
  await expect(el('foldApply')).toBeHidden();
  await expect(el('count')).toHaveText('1 / 3');
  expect(sent).toEqual(['load', 'undo', 'undo']);
  await click('recent');
  await click('previewFold');
  await click('foldApply');
  await expect(el('count')).toHaveText('2 / 3');
  expect(sent.at(-1)).toBe('redo');
  await click('recent');
  await click('previewFold');
  await expect(el('foldScope')).toHaveValue('sheet');
  await expect(el('foldApply')).toHaveText('Next step');
  await click('recent');
  await page.locator('#history [data-step="0"]').click();
  await expect(el('count')).toHaveText('0 / 3');
  await click('previewFold');
  await el('foldDegrees').fill('90');
  await expect(el('foldApply')).toHaveText('Apply edit');
  await click('foldApply');
  await expect(el('count')).toHaveText('1 / 1');
  const download = page.waitForEvent('download');
  await click('save');
  const changed = JSON.parse(await readFile(await (await download).path(), 'utf8')) as FoldDocument;
  expect(changed.ops[0]).toMatchObject({ ...doc.ops[0], angle: Math.PI / 2 });
});
