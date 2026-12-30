import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { type Command, decodeMesh, type FoldDocument, type UV } from '../src/protocol';

async function save(page: Page): Promise<FoldDocument> {
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const download = await pending;
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

async function studio(page: Page) {
  const picks: UV[] = [];
  const restored = new Set<number>();
  let cancel = -1;
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws') return;
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const cmd = JSON.parse(payload) as Command & { id: number };
      if (cmd.type === 'pull' && cmd.at) picks.push(cmd.at);
      if (cmd.type === 'cancel') cancel = cmd.id;
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') return;
      const mesh = decodeMesh(new Uint8Array(payload).buffer);
      if (mesh.id === cancel) restored.add(mesh.id);
    });
  });
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('0 / 0');
  await expect(page.locator('#save')).toBeEnabled();
  const original = await save(page);
  expect(original).toMatchObject({ version: 2, paper: 'square', cursor: 0, ops: [] });
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing paper viewport');
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const scale = Math.min(0.8 * box.height, 0.76 * box.width) / 200;
  const { mouse } = page;

  // A real paper grab measures the screen-to-material transform. Wait for
  // Julia's matching cancel mesh before starting another camera gesture.
  async function probe(x: number, y: number, expectedMm: UV) {
    const before = picks.length,
      previous = cancel;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x, y - 18);
    await expect.poll(() => picks.length).toBe(before + 1);
    await page.keyboard.press('Escape');
    await mouse.up();
    await expect.poll(() => cancel > previous && restored.has(cancel)).toBe(true);
    const at = picks[before];
    if (!at) throw new Error('Missing material pick');
    expect(Math.hypot(1000 * at[0] - expectedMm[0], 1000 * at[1] - expectedMm[1])).toBeLessThan(2);
  }
  async function unchanged() {
    await expect(count).toHaveText('0 / 0');
    await expect(page.locator('#undo')).toBeDisabled();
    await expect(page.locator('#redo')).toBeDisabled();
    expect(await save(page)).toEqual(original);
  }
  return { box, cx, cy, scale, picks, probe, unchanged, count };
}

test('orbit continues through the pole and reset restores the square without recording a fold', async ({
  page,
}) => {
  const { box, cx, cy, scale, picks, probe, unchanged } = await studio(page);
  const { mouse } = page;
  async function orbit(down: number) {
    // Start outside the paper. Both axes belong to the same captured drag.
    const x = box.x + 0.075 * box.width;
    const before = picks.length;
    await mouse.move(x, cy);
    await mouse.down();
    await mouse.move(x, cy + down, { steps: 12 });
    await mouse.move(x + 175, cy + down, { steps: 14 });
    await mouse.up();
    expect(picks.length).toBe(before);
  }
  // 72 px nearly cancels the initial 0.43 rad tilt. The subsequent
  // 1.05 rad rotation foreshortens the width around the local Y axis.
  await orbit(72);
  await probe(cx + 35 * scale, cy, [169.95, 107.37]);
  await page.locator('#reset').click();
  // A pitch clamp at the pole would keep the next pick close to the
  // central column instead of shifting it 37 mm to the left.
  await orbit(144);
  await probe(cx, cy - 40 * scale, [63.24, 140.46]);
  await page.locator('#reset').click();
  await probe(cx, cy - 40 * scale, [95.39, 143.76]);
  await unchanged();
});

test('pan gestures and lens changes preserve the hit at the paper centre', async ({ page }) => {
  const { cx, cy, scale, picks, probe, unchanged } = await studio(page);
  const { mouse } = page;
  const pan = page.locator('#pan'),
    projection = page.locator('#projection');
  let x = cx,
    y = cy;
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
    await mouse.move(x, y);
    await mouse.down(options);
    x += dx;
    y += dy;
    await mouse.move(x, y, { steps: 6 });
    await mouse.up(options);
    if (tool === 'shift') await page.keyboard.up('Shift');
    if (tool === 'pan') await pan.click();
    await expect(pan).toHaveAttribute('aria-pressed', 'false');
    await probe(x, y, [100, 100]);
    expect(picks.length).toBe(before + 1);
  }
  await projection.click();
  await expect(projection).toHaveAttribute('aria-pressed', 'true');
  await probe(x, y, [100, 100]);
  // The 480 mm perspective lens foreshortens the far half of the page.
  await probe(x, y - 72 * scale, [91.08, 184.59]);
  for (const [side, u] of [
    ['front', 145],
    ['back', 55],
  ] as const) {
    await page.locator('#view-orientation').click();
    await page.locator(`[data-view="${side}"]`).click();
    await expect(page.locator('#view-presets')).toBeHidden();
    await probe(cx + 45 * scale, cy - 30 * scale, [u, 130]);
  }
  await pan.click();
  await page.locator('#reset').click();
  await expect(pan).toHaveAttribute('aria-pressed', 'false');
  await expect(projection).toHaveAttribute('aria-pressed', 'false');
  await probe(cx, cy - 72 * scale, [91.7, 178.77]);
  await unchanged();
});

test('a cancelled grab and camera edits leave a real redo branch intact', async ({ page }) => {
  const { cx, cy, count, probe } = await studio(page);
  const { mouse } = page;
  await mouse.move(cx, cy);
  await mouse.down();
  await mouse.move(cx + 16, cy - 18, { steps: 4 });
  await mouse.up();
  await expect(count).toHaveText('1 / 1');
  const committed = await save(page);
  expect(committed.ops[0]?.op).toBe('pull');
  await page.locator('#undo').click();
  await expect(count).toHaveText('0 / 1');
  await page.locator('#projection').click();
  await probe(cx, cy, [100, 100]);
  await page.locator('#reset').click();
  await expect(page.locator('#redo')).toBeEnabled();
  expect(await save(page)).toEqual({ ...committed, cursor: 0 });
  await page.locator('#redo').click();
  await expect(count).toHaveText('1 / 1');
  expect(await save(page)).toEqual(committed);
});
