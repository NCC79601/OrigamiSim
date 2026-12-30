import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import type { Command, FoldDocument, UV } from '../src/protocol';

async function save(page: Page): Promise<FoldDocument> {
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const download = await pending;
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

function observePicks(page: Page) {
  const picks: UV[] = [];
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws') return;
    socket.on('framesent', ({ payload }) => {
      const cmd = JSON.parse(payload.toString()) as Command;
      if (cmd.type === 'bend' && cmd.at) picks.push(cmd.at);
    });
  });

  return picks;
}

// Measure the camera through a real material grab, without leaving a change.
async function probeAt(page: Page, picks: UV[], x: number, y: number, expectedMm: UV) {
  const i = picks.length;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 18);
  await expect.poll(() => picks.length).toBe(i + 1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const at = picks[i];
  if (!at) throw new Error('Expected a material pick');
  expect(Math.hypot(1000 * at[0] - expectedMm[0], 1000 * at[1] - expectedMm[1])).toBeLessThan(3);
}

test('crossing the pole keeps orbit, material picking and reset independent of history', async ({
  page,
}) => {
  const picks = observePicks(page);
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('2 / 2');
  // A flat sheet gives an unambiguous hit even after a large camera rotation.
  await page.locator('#flat').click();
  await expect(count).toHaveText('3 / 3');
  const original = await save(page);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing paper viewport');
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const pxPerMm = Math.min((0.8 * box.height) / 297, (0.76 * box.width) / 210);
  const backgroundX = box.x + 0.12 * box.width;
  const mouse = page.mouse;

  async function orbit(down: number) {
    // Start on empty workspace and change drag direction without releasing.
    await mouse.move(backgroundX, cy);
    await mouse.down();
    await mouse.move(backgroundX, cy + down, { steps: 12 });
    await mouse.move(backgroundX + 175, cy + down, { steps: 14 });
    await mouse.up();
  }

  const probe = (rightMm: number, upMm: number, expectedMm: UV) =>
    probeAt(page, picks, cx + rightMm * pxPerMm, cy - upMm * pxPerMm, expectedMm);

  // 72 px cancels the initial 0.43 rad tilt. A rightward drag now
  // foreshortens the width by cos(1.05), rather than spinning the sheet.
  await orbit(72);
  await probe(35, 0, [175, 155.9]);
  await page.keyboard.press('r');

  // Cross the pole by another 0.432 rad. The same local yaw now shifts the
  // upper probe left in UV. A locked pitch would still hit near u=101 mm.
  await orbit(144);
  await probe(0, 40, [68.2, 189]);
  await page.keyboard.press('r');
  await probe(0, 40, [100.4, 192.3]);
  await expect(count).toHaveText('3 / 3');
  expect(await save(page)).toEqual(original);
});

test('an oblique mountain fold picks the frontmost material through the grid', async ({ page }) => {
  const picks = observePicks(page);
  await page.setViewportSize({ width: 1155, height: 610 });
  await page.goto('/');
  await expect(page.locator('#count')).toHaveText('2 / 2');
  const doc: FoldDocument = {
    version: 1,
    paper: 'a4',
    cursor: 1,
    ops: [{ op: 'crease', a: [0.21, 0.1485], b: [0, 0.192], angle: (-175 * Math.PI) / 180 }],
  };
  await page.locator('#file').setInputFiles({
    name: 'oblique.origami.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(page.locator('#number')).toHaveValue('-175');
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const scale = Math.min((0.8 * box.height) / 0.297, (0.76 * box.width) / 0.21);
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  // Bring camera up onto world Z, rotate about it, then descend by 0.21 radians.
  const mouse = page.mouse;
  for (const [x, dx, dy] of [
    [45, 0, -190],
    [795, -241, 0],
    [45, 0, -35],
  ] as const) {
    await mouse.move(x, cy);
    await mouse.down();
    await mouse.move(x + dx, cy + dy, { steps: 8 });
    await mouse.up();
  }
  // This ray also hits the stationary panel near (79,67) mm, about 42 mm farther away.
  const x = cx - 0.0817 * scale,
    y = cy + 0.0046 * scale;
  for (const i of [0, 1]) {
    if (i === 1) await page.locator('#wire').click();
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x, y - 10);
    await expect.poll(() => picks.length).toBe(i + 1);
    await page.keyboard.press('Escape');
    await mouse.up();
    const at = picks[i];
    if (!at) throw new Error('Missing UV');
    expect(Math.hypot(1000 * at[0] - 160, 1000 * at[1] - 260)).toBeLessThan(6);
  }
  await expect(page.locator('#count')).toHaveText('1 / 1');
});

test('pan gestures, perspective and signed world views preserve the document', async ({ page }) => {
  const picks = observePicks(page);
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('2 / 2');
  await page.locator('#flat').click();
  await expect(count).toHaveText('3 / 3');
  const original = await save(page);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const scale = Math.min((0.8 * box.height) / 297, (0.76 * box.width) / 210);
  const { mouse } = page;
  const pan = page.locator('#pan'),
    projection = page.locator('#projection');

  // Start all three pans on the sheet. A camera drag must win over a grab.
  let cx = x,
    cy = y;
  for (const [tool, dx, dy] of [
    ['shift', 60, 30],
    ['right', -45, -55],
    ['pan', -35, 65],
  ] as const) {
    if (tool === 'shift') await page.keyboard.down('Shift');
    if (tool === 'pan') {
      await pan.click();
      await expect(pan).toHaveAttribute('aria-pressed', 'true');
    }
    const options = { button: tool === 'right' ? ('right' as const) : ('left' as const) };
    const before = picks.length;
    await mouse.move(cx, cy);
    await mouse.down(options);
    cx += dx;
    cy += dy;
    await mouse.move(cx, cy, { steps: 6 });
    await mouse.up(options);
    if (tool === 'shift') await page.keyboard.up('Shift');
    if (tool === 'pan') await pan.click();
    await expect(pan).toHaveAttribute('aria-pressed', 'false');
    await probeAt(page, picks, cx, cy, [105, 148.5]);
    expect(picks.length).toBe(before + 1);
  }

  await page.keyboard.press('r');
  await expect(projection).toHaveAttribute('aria-pressed', 'false');
  await projection.click();
  await expect(projection).toHaveAttribute('aria-pressed', 'true');
  // With a 480 mm lens distance, the inclined far half is foreshortened.
  // This screen position hits about 9 mm farther up the page than in parallel.
  await probeAt(page, picks, x, y - 90 * scale, [93.6, 256.2]);
  for (const [side, u] of [
    ['front', 150],
    ['back', 60],
  ] as const) {
    await page.locator('#view-orientation').click();
    await page.locator(`[data-view="${side}"]`).click();
    await expect(page.locator('#view-presets')).toBeHidden();
    await probeAt(page, picks, x + 45 * scale, y - 30 * scale, [u, 178.5]);
  }
  await pan.click();
  await page.keyboard.press('r');
  await expect(pan).toHaveAttribute('aria-pressed', 'false');
  await expect(projection).toHaveAttribute('aria-pressed', 'false');
  await probeAt(page, picks, x, y - 90 * scale, [94.6, 247]);
  await expect(count).toHaveText('3 / 3');
  expect(await save(page)).toEqual(original);
});
