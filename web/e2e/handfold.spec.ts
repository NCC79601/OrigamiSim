import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import { nearestVertex } from '../src/geometry';
import { STROKES } from '../src/handfold';
import { decodeMesh, type FrameState, type Mesh } from '../src/protocol';

type Point = readonly [number, number];
async function studio(page: Page) {
  let state: FrameState | undefined;
  let mesh: Mesh | undefined;
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') {
        const message = JSON.parse(payload);
        if (message.type === 'state') state = message;
      } else mesh = decodeMesh(new Uint8Array(payload).buffer);
    }),
  );
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('2 / 2');
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('No canvas');
  const camera = new PaperCamera();
  camera.resize(box.width, box.height);
  const point = (u: number, v: number, z = 0) => {
    const ndc = new Vector3(u / 1000, v / 1000, z / 1000).project(camera);
    return [box.x + (box.width * (ndc.x + 1)) / 2, box.y + (box.height * (1 - ndc.y)) / 2] as const;
  };
  const drag = async (a: Point, b: Point, cancel = false) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 8 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  const current = () => {
    if (!state || !mesh || state.id !== mesh.id) throw new Error('No paired mesh');
    return { state, mesh };
  };
  const draw = async (a: Point, b: Point, n: number) => {
    await drag(point(...a), point(...b));
    await expect(count).toHaveText(`${n} / ${n}`);
  };
  return { current, point, drag, draw, count };
}

test('build an A4 base by hand, tuck the wings, reopen and replay all layers', async ({ page }) => {
  const { current, point, drag, draw, count } = await studio(page);
  const percent = page.locator('#percent');
  await page.locator('#make').click();
  await expect(count).toHaveText('3 / 3');
  await expect(page.locator('#layout')).toBeHidden();
  await expect(page.locator('#steps')).toHaveText('0 / 3');
  await draw([210, 192], [0, 192], 4);
  expect(current().state.waterbomb?.mask).toBe(4);
  await draw([0, 87], [210, 297], 5);
  expect(current().state.waterbomb?.mask).toBe(6);
  await page.locator('#undo').click();
  await expect(page.locator('#steps')).toHaveText('1 / 3');
  await page.locator('#redo').click();
  await expect(page.locator('#steps')).toHaveText('2 / 3');
  await draw([0, 297], [210, 87], 6);
  await expect(percent).toHaveText('0%');
  expect(
    current()
      .state.document?.ops.slice(-3)
      .map((op) => op.op),
  ).toEqual(['trace', 'trace', 'trace']);
  await drag(point(210, 192), point(156, 192), true);
  await expect(percent).toHaveText('0%');
  await expect(count).toHaveText('6 / 6');
  await drag(point(210, 192), point(156, 192));
  await expect(count).toHaveText('7 / 7');
  const mid = current().state.waterbomb?.closure ?? 0;
  expect(mid).toBeGreaterThan(0.3);
  expect(mid).toBeLessThan(0.55);
  const top = point(
    105,
    192 + 105 * Math.cos((mid * Math.PI * 179) / 180),
    105 * Math.sin((mid * Math.PI * 179) / 180),
  );
  await drag(top, point(105, 50));
  await expect(percent).toHaveText('100%');
  await expect(count).toHaveText('8 / 8');
  const closed = current();
  const corner = nearestVertex(closed.mesh.uvs, [0, 0.297]) * 3;
  expect(closed.mesh.positions[corner + 1]).toBeCloseTo(0.087016, 5);
  expect(closed.mesh.positions[corner + 2]).toBeCloseTo(0.0018325, 6);
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await download).path();
  const doc = JSON.parse(await readFile(file, 'utf8'));
  expect(doc.ops.at(-1)).toEqual({ op: 'collapse', progress: 1 });
  await page.locator('#openBase').click();
  await expect(count).toHaveText('9 / 9');
  await expect(percent).toHaveText('0%');
  await page.locator('#undo').click();
  await expect(count).toHaveText('8 / 9');
  expect(current().mesh.positions).toEqual(closed.mesh.positions);
  await page.reload();
  await expect(count).toHaveText('2 / 2');
  await page.locator('#file').setInputFiles(file);
  await expect(count).toHaveText('8 / 8');
  expect(current().mesh.positions).toEqual(closed.mesh.positions);
  await expect(page.locator('#layout')).toBeHidden();
});

test('a pin holds in space during a wheel lift, release and reload', async ({ page }) => {
  const { current, point, count } = await studio(page);
  await page.locator('#clear').click();
  await expect(count).toHaveText('3 / 3');
  const initial = current().mesh;
  const fixed = nearestVertex(initial.uvs, [0.06, 0.052]);
  await page.locator('#fix').click();
  await page.mouse.click(...point(60, 52));
  await expect(count).toHaveText('4 / 4');
  await page.locator('#hold').click();
  const [x, y] = point(140, 206);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y - 5, { steps: 6 });
  await page.mouse.wheel(0, -210);
  await expect
    .poll(() => current().mesh.positions.some((n, i) => i % 3 === 2 && n > 0.012))
    .toBe(true);
  await page.mouse.up();
  await expect(count).toHaveText('5 / 5');
  const held = current();
  const grip = nearestVertex(initial.uvs, [0.14, 0.206]);
  expect(held.mesh.positions[3 * grip] ?? 0).toBeGreaterThan(initial.positions[3 * grip] ?? 0);
  expect(held.mesh.positions.slice(3 * fixed, 3 * fixed + 3)).toEqual(
    initial.positions.slice(3 * fixed, 3 * fixed + 3),
  );
  expect(held.state.pins.length).toBe(1);
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await download).path();
  await page.reload();
  await expect(count).toHaveText('2 / 2');
  await page.locator('#file').setInputFiles(file);
  await expect(count).toHaveText('5 / 5');
  expect(current().mesh.positions).toEqual(held.mesh.positions);
  await page.locator('#release').click();
  await expect(count).toHaveText('6 / 6');
  expect(current().state.pins).toHaveLength(1);
  await page.locator('#unfix').click();
  await expect(count).toHaveText('7 / 7');
  expect(current().state.pins).toHaveLength(0);
});

test('continue normal crease drawing into an A4 base with a manual pre-fold', async ({ page }) => {
  const { current, draw, count } = await studio(page);
  await page.locator('#draw').click();
  await draw([210, 297], [0, 87], 3);
  await expect(page.locator('#steps')).toHaveText('2 / 3');
  await page.locator('#inspect').click();
  await page.locator('#mountain').click();
  await expect(count).toHaveText('4 / 4');
  await page.locator('#resume').click();
  await draw([0, 192], [210, 192], 5);
  await page.locator('#finish').click();
  await expect(count).toHaveText('6 / 6');
  expect(current().state.waterbomb?.closure).toBe(1);
  await page.locator('#editLines').click();
  await expect(page.locator('#layout')).toBeVisible();
  await expect(page.locator('#base')).toBeHidden();
  expect(current().state.waterbomb?.closure).toBe(0);
});

test('all six endpoints remain reachable on a phone after the panel resizes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { count, drag } = await studio(page);
  await page.locator('#make').click();
  await expect(count).toHaveText('3 / 3');
  for (const [i, [a, b]] of STROKES.entries()) {
    const box = await page.locator('canvas').boundingBox();
    if (!box) throw new Error('No canvas');
    const camera = new PaperCamera();
    camera.resize(box.width, box.height);
    const project = (uv: Point) => {
      const v = new Vector3(...uv, 0).project(camera);
      return [box.x + (box.width * (v.x + 1)) / 2, box.y + (box.height * (1 - v.y)) / 2] as const;
    };
    for (const p of [a, b]) {
      const tag = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.tagName,
        project(p),
      );
      expect(tag).toBe('CANVAS');
    }
    await drag(project(a), project(b));
    await expect(count).toHaveText(`${4 + i} / ${4 + i}`);
  }
  await expect(page.locator('#base')).toBeVisible();
  await page.locator('#finish').click();
  await expect(page.locator('#percent')).toHaveText('100%');
});
