import { expect, type Page, test } from '@playwright/test';
import type { FoldDocument } from '../src/protocol';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#connection')).toHaveText('Julia connected');
  await expect(page.locator('#count')).toHaveText('2 / 2');
});
async function point(page: Page, u: number, v: number) {
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing paper viewport');
  const { x, y, width: w, height: h } = box;
  const s = Math.min((0.8 * h) / 0.297, (0.76 * w) / 0.21);
  return [
    x + w / 2 + s * (Math.cos(0.105) * (u - 0.105) + Math.sin(0.105) * (v - 0.1485)),
    y +
      h / 2 -
      s * Math.cos(0.43) * (-Math.sin(0.105) * (u - 0.105) + Math.cos(0.105) * (v - 0.1485)),
  ] as const;
}
async function save(page: Page) {
  const event = page.waitForEvent('download');
  await page.locator('#save').click();
  const download = await event;
  const path = await download.path();
  const file = await import('node:fs/promises');
  return { path, doc: JSON.parse(await file.readFile(path, 'utf8')) as FoldDocument };
}

test('drag, cancel, undo, redo and replay a saved history', async ({ page }) => {
  const count = page.locator('#count'),
    value = page.locator('#number');
  await expect(value).toHaveValue('35');
  await page.locator('#fold').click();
  const [x, y] = await point(page, 0.105, 0.192);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 80, { steps: 5 });
  await expect(value).not.toHaveValue('35');
  await expect(count).toHaveText('2 / 2');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(value).toHaveValue('35');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 120, { steps: 10 });
  await page.mouse.up();
  await expect(count).toHaveText('3 / 3');
  const final = await value.inputValue();
  expect(Number(final)).toBeLessThan(35);
  await page.locator('#undo').click();
  await expect(value).toHaveValue('35');
  const { doc, path } = await save(page);
  expect(doc.cursor).toBe(2);
  expect(doc.ops).toHaveLength(3);
  await page.reload();
  await expect(count).toHaveText('2 / 2');
  await page.locator('#file').setInputFiles(path);
  await expect(count).toHaveText('2 / 3');
  await page.locator('#redo').click();
  await expect(value).toHaveValue(final);
  await expect(count).toHaveText('3 / 3');
  await page.locator('#history button').first().click();
  await expect(count).toHaveText('0 / 3');
  await expect(value).toBeDisabled();
  await page.locator('#example').click();
  await expect(count).toHaveText('1 / 1');
});

test('draw the A4 diagonal and cross zero in separate gestures', async ({ page }) => {
  const value = page.locator('#number');
  await page.locator('#clear').click();
  await expect(value).toBeDisabled();
  await page.locator('#draw').click();
  await page.mouse.move(...(await point(page, 0, 0.297)));
  await page.mouse.down();
  await page.mouse.move(...(await point(page, 0.21, 0.087)), { steps: 7 });
  await page.mouse.up();
  await expect(value).toBeEnabled();
  await expect(value).toHaveValue('0');
  await page.locator('#mountain').click();
  await expect(value).toHaveValue('-90');
  await page.locator('#flat').click();
  await expect(value).toHaveValue('0');
  await page.locator('#valley').click();
  await expect(value).toHaveValue('90');
  await expect(page.locator('#count')).toHaveText('7 / 7');
  const { doc } = await save(page);
  expect(doc.ops[3]).toEqual({ op: 'crease', a: [0, 0.297], b: [0.21, 0.087], angle: 0 });
  expect(doc.ops.slice(4)).toEqual(
    [-Math.PI / 2, 0, Math.PI / 2].map((angle) => ({ op: 'fold', angle })),
  );
  await page.locator('#file').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"paper":"a4"}'),
  });
  await expect(page.locator('#toast')).toBeVisible();
  expect((await save(page)).doc).toEqual(doc);
});
test('narrow layout, precise edit and keyboard undo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const angle = page.locator('#number');
  await angle.fill('37.5');
  await angle.press('Enter');
  await expect(page.locator('#count')).toHaveText('3 / 3');
  await expect(angle).toHaveValue('37.5');
  await page.keyboard.press('Control+z');
  await expect(angle).toHaveValue('35');
  await page.locator('#details').click();
  await expect(page.locator('#stats')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('saving immediately on numeric blur includes the pending edit', async ({ page }) => {
  await page.locator('#number').fill('22.5');
  const { doc } = await save(page);
  expect(doc.ops.at(-1)).toEqual({ op: 'fold', angle: Math.PI / 8 });
  expect(doc.cursor).toBe(3);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#history [aria-current=step]')).toBeInViewport({ ratio: 0.95 });
});
