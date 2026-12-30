import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import { decodeMesh, type FrameState, type Mesh } from '../src/protocol';

const original = { op: 'waterbomb', right: 0.087, horizontal: null, line: 'A', angle: 0 };
// After a 21 mm lift, v = 297 - 0.9u intersects v = 87 + u at u = 210/1.9 mm.
const newHeight = 0.087 + 0.21 / 1.9;

async function openPattern(page: Page) {
  let latest: { state: FrameState; mesh: Mesh } | undefined;
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws') return;
    let state: FrameState | undefined;
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') {
        const message = JSON.parse(payload);
        if (message.type === 'state') state = message;
        return;
      }
      const mesh = decodeMesh(new Uint8Array(payload).buffer);
      if (!state || state.id !== mesh.id) throw new Error('Missing matching state');
      latest = { state, mesh };
      state = undefined;
    });
  });
  const current = () => {
    if (!latest) throw new Error('Missing paper mesh');
    return latest;
  };
  const count = page.locator('#count');
  await page.goto('/');
  await expect(count).toHaveText('2 / 2');
  await page.locator('#waterbomb').click();
  await expect(page.locator('#fold')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#number')).toHaveValue('0');
  const doc = current().state.document;
  if (!doc) throw new Error('Expected a committed waterbomb layout');
  expect(doc.ops.at(-1)).toEqual(original);

  const checkpoint = async (steps: number, total = steps) => {
    await expect(count).toHaveText(`${doc.cursor + steps} / ${doc.cursor + total}`);
    return current();
  };

  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing paper viewport');
  const camera = new PaperCamera();
  camera.resize(box.width, box.height);
  const point = (u: number, v: number) => {
    const p = new Vector3(u, v, 0).project(camera);
    return [box.x + ((1 + p.x) * box.width) / 2, box.y + ((1 - p.y) * box.height) / 2] as const;
  };
  return { current, checkpoint, point };
}

test('C tracks the crossing until unlinked, even across cancellation and undo', async ({
  page,
}) => {
  const { current, checkpoint, point } = await openPattern(page);
  const start = await checkpoint(0);
  expect(start.state.waterbomb?.height).toBeCloseTo(0.192, 10);

  async function raiseA() {
    await page.mouse.move(...point(0.21, 0.087));
    await page.mouse.down();
    await page.mouse.move(...point(0.21, 0.108), { steps: 5 });
    await expect
      .poll(() => current().state)
      .toMatchObject({
        preview: true,
        waterbomb: { right: 0.108 },
      });
    const crossing = current().state.waterbomb?.intersection;
    expect(crossing?.[0]).toBeCloseTo(0.21 / 1.9, 10);
    expect(crossing?.[1]).toBeCloseTo(newHeight, 10);
  }

  // Probe away from the diagonals and handles. Verify the red crossbar
  // follows the preview on screen as well as in the returned state.
  async function checkCrossbar(height: number) {
    const canvas = page.locator('canvas');
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error('Missing paper viewport');
    const [x, y] = point(0.045, height);
    const image = await canvas.screenshot({ scale: 'css' });
    const red = await page.evaluate(
      async ({ png, x, y }) => {
        const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) throw new Error('Missing 2D canvas');
        ctx.drawImage(bitmap, Math.round(x) - 4, Math.round(y) - 3, 9, 7, 0, 0, 9, 7);
        bitmap.close();
        const pixels = ctx.getImageData(0, 0, 9, 7).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if ((pixels[i] ?? 0) - (pixels[i + 1] ?? 0) > 25) count++;
        return count;
      },
      { png: image.toString('base64'), x: x - bounds.x, y: y - bounds.y },
    );
    expect(red).toBeGreaterThan(4);
  }
  await raiseA();
  expect(current().state.waterbomb?.height).toBeCloseTo(newHeight, 10);
  await checkCrossbar(newHeight);
  await checkpoint(0);
  await page.mouse.up();
  const moved = await checkpoint(1);
  expect(moved.state.document?.ops.at(-1)).toEqual({ ...original, right: 0.108 });
  expect(moved.state.waterbomb?.height).toBeCloseTo(newHeight, 10);
  await page.locator('#undo').click();
  const beforeCancel = await checkpoint(0, 1);
  expect(beforeCancel.state.waterbomb).toEqual(start.state.waterbomb);

  await raiseA();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => current().state.document).toEqual(beforeCancel.state.document);
  expect(current().state.waterbomb).toEqual(start.state.waterbomb);
  await page.locator('#redo').click();
  expect((await checkpoint(1)).state.waterbomb).toEqual(moved.state.waterbomb);

  await page.locator('#undo').click();
  await checkpoint(0, 1);
  await page.locator('#link').click();
  expect((await checkpoint(1)).state.waterbomb?.horizontal).toBeCloseTo(0.192, 10);
  await raiseA();
  expect(current().state.waterbomb?.height).toBeCloseTo(0.192, 10);
  await page.mouse.up();
  const detached = await checkpoint(2);
  expect(detached.state.waterbomb?.height).toBeCloseTo(0.192, 10);
  await checkCrossbar(0.192);
  expect(detached.state.waterbomb?.intersection).toEqual(moved.state.waterbomb?.intersection);
  await page.locator('#link').click();
  expect((await checkpoint(3)).state.waterbomb).toEqual(moved.state.waterbomb);
});

test('switching precreases unfolds the previous line and keeps folded geometry replayable', async ({
  page,
}) => {
  const { current, checkpoint, point } = await openPattern(page);
  await page.locator('#lineB').click();
  const b = await checkpoint(1);
  expect(b.state.crease).toMatchObject({ a: [0.21, 0.297], b: [0, 0.087], angle: 0 });
  await page.locator('#angle').press('ArrowRight');
  const tilted = await checkpoint(2);
  expect(tilted.state.waterbomb?.line).toBe('B');
  expect(tilted.state.crease?.angle).toBeGreaterThan(0);
  await page.locator('#lineC').click();
  const c = await checkpoint(3);
  expect(c.state.waterbomb).toMatchObject({ line: 'C', horizontal: null, angle: 0 });
  expect(c.state.crease?.a[1]).toBeCloseTo(0.192, 10);
  expect(c.state.crease?.b[1]).toBeCloseTo(0.192, 10);
  expect(c.mesh.positions.every((z, i) => i % 3 !== 2 || Math.abs(z) < 1e-7)).toBe(true);

  const [x, y] = point(0.15, 0.192);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 65, { steps: 6 });
  await page.mouse.up();
  const folded = await checkpoint(4);
  expect(folded.state.waterbomb?.line).toBe('C');
  expect(folded.state.crease?.angle).toBeGreaterThan(0);
  expect(folded.mesh.positions.some((z, i) => i % 3 === 2 && z > 0.001)).toBe(true);

  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  const path = await (await download).path();
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(folded.state.document);
  await page.reload();
  await expect(page.locator('#count')).toHaveText('2 / 2');
  await page.locator('#file').setInputFiles(path);
  const replayed = await checkpoint(4);
  expect(replayed.state.waterbomb).toEqual(folded.state.waterbomb);
  expect(replayed.mesh.positions).toEqual(folded.mesh.positions);
  await page.locator('#lineA').click();
  const flat = await checkpoint(5);
  expect(flat.state.waterbomb).toMatchObject(original);

  await page.locator('#bend').click();
  await page.mouse.move(...point(0.105, 0.1485));
  await page.mouse.down();
  await page.mouse.move(...point(0.105, 0.17));
  await expect
    .poll(
      () =>
        current().state.preview &&
        current().mesh.positions.some((z, i) => i % 3 === 2 && z > 0.0001),
    )
    .toBe(true);
  expect(current().state.waterbomb).toEqual(flat.state.waterbomb);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => current().state.document).toEqual(flat.state.document);
  expect(current().mesh.positions).toEqual(flat.mesh.positions);
});

test('a numeric edit can be fixed immediately and a degenerate commit rolls back', async ({
  page,
}) => {
  const { checkpoint, current } = await openPattern(page);
  const input = page.locator('#endpoint');
  await input.fill('100');
  await page.locator('#link').click();
  const fixed = await checkpoint(2);
  expect(fixed.state.waterbomb?.horizontal).toBeCloseTo(0.087 + 0.21 ** 2 / 0.407, 10);
  await input.fill('100.01');
  await input.press('Enter');
  await expect(page.locator('#toast')).toContainText('too close');
  await expect(input).toHaveValue('100');
  expect(current().state.document).toEqual(fixed.state.document);
  await input.fill('130');
  await input.press('Escape');
  await expect(input).toHaveValue('100');
  await input.fill('108');
  await input.press('Enter');
  const moved = await checkpoint(3);
  expect(moved.state.waterbomb?.right).toBeCloseTo(0.108, 10);
  expect(moved.state.waterbomb?.height).toEqual(fixed.state.waterbomb?.height);
  await page.locator('#bend').click();
  await expect(page.locator('#tip')).toContainText('Relink C');
  await expect(page.locator('#hold')).toBeDisabled();
  await page.locator('#link').click();
  await checkpoint(4);
  await expect(page.locator('#hold')).toBeEnabled();
  await expect(page.locator('#tip')).toContainText('Drag the paper');
  await expect(page.locator('#cHeight')).toHaveText('197.526');
});
