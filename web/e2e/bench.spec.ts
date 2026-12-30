import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import { nearestVertex } from '../src/geometry';
import { decodeMesh, type FrameState, type Mesh } from '../src/protocol';

async function freeStudio(page: Page) {
  let state: FrameState | undefined, mesh: Mesh | undefined;
  let cancelId = -1;
  const commands: string[] = [];
  page.on('websocket', (socket) => {
    let pending: FrameState | undefined;
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const command = JSON.parse(payload);
      commands.push(command.type);
      if (command.type === 'cancel') cancelId = command.id;
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') {
        const message = JSON.parse(payload);
        if (message.type === 'state') pending = message;
        return;
      }
      // A test poll can run between the metadata event and its binary mesh.
      const decoded = decodeMesh(new Uint8Array(payload).buffer);
      if (!pending || pending.id !== decoded.id) throw new Error('Unmatched mesh');
      state = pending;
      mesh = decoded;
      pending = undefined;
    });
  });
  await page.goto('/?free');
  const count = page.locator('#count');
  const step = async (n: number) => {
    await expect(count).toHaveText(`${n} / ${n}`);
    await expect.poll(() => state?.document?.cursor).toBe(n);
  };
  await step(1);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const camera = new PaperCamera();
  camera.resize(box.width, box.height);
  const xy = (p: Vector3) => {
    const q = p.clone().project(camera);
    return [box.x + ((1 + q.x) * box.width) / 2, box.y + ((1 - q.y) * box.height) / 2] as const;
  };
  const to = (u: number, v: number) => xy(new Vector3(u * 0.001, v * 0.001, 0));
  const current = () => {
    if (!mesh || !state?.bench || mesh.id !== state.id) throw new Error('Missing free-fold state');
    return { state, mesh, info: state.bench };
  };
  function actual(u: number, v: number) {
    const m = current().mesh;
    return new Vector3().fromArray(m.positions, 3 * nearestVertex(m.uvs, [u * 0.001, v * 0.001]));
  }
  const drag = async (
    a: readonly [number, number],
    b: readonly [number, number],
    cancel = false,
  ) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 10 });
    if (cancel) {
      cancelId = -1;
      await page.keyboard.press('Escape');
      await expect.poll(() => state?.id === cancelId && !state.preview).toBe(true);
    }
    await page.mouse.up();
  };
  async function pull(u: number, v: number, dx: number, dy: number, cancel = false) {
    const [x, y] = xy(actual(u, v));
    const scale = camera.pixelsPerMeter / 1000;
    await drag([x, y], [x + dx * scale, y + dy * scale], cancel);
  }
  return { count, step, commands, drag, to, current, actual, pull };
}

test('a physical four-layer fold from free strokes, independent grabs, pressure and replay', async ({
  page,
}) => {
  const { commands, count, step, drag, to, current, actual, pull } = await freeStudio(page);
  await expect(page.locator('#base')).toBeHidden();
  await drag(to(3, 295), to(206, 90));
  await step(2);
  await drag(to(209, 295), to(3, 85));
  await step(3);
  await page.locator('#free-mountain').click();
  await drag(to(3, 194), to(207, 188));
  await step(4);
  expect(current().info.scores.map((s) => s.kind)).toEqual(['valley', 'valley', 'mountain']);
  await page.locator('#free-clamp').click();
  await page.mouse.click(...to(105, 46));
  await step(5);
  await expect(page.locator('#free-pull')).toHaveAttribute('aria-pressed', 'true');
  const fixed = actual(105, 46);
  const origin = current().mesh.positions;
  await pull(0, 192, 32, 24, true);
  await step(5);
  expect(current().mesh.positions).toEqual(origin);
  await pull(0, 192, 62, 42);
  await step(6);
  expect(actual(0, 192).x).toBeGreaterThan(0.035);
  expect(actual(210, 192).x).toBeGreaterThan(0.185);
  expect(actual(0, 192).z).toBeGreaterThan(actual(210, 192).z + 0.012);
  await pull(210, 192, -65, 33);
  await step(7);
  expect(actual(210, 192).x).toBeLessThan(0.18);
  await pull(105, 297, 4, 153);
  await step(8);
  expect(actual(105, 297).y).toBeLessThan(0.16);
  await page.locator('#applyPressure').click();
  await step(9);
  await page.locator('#settlePaper').click();
  await step(10);
  const end = current();
  expect(end.info.contacts).toBeGreaterThan(0);
  expect(end.state.waterbomb).toBeNull();
  expect(end.state.crease).toBeNull();
  expect(actual(105, 46)).toEqual(fixed);
  expect(actual(105, 297).y).toBeCloseTo(0.087, 2);
  expect(actual(105, 297).z).toBeGreaterThan(0.002);
  expect(actual(105, 297).z).toBeLessThan(0.02);
  expect(commands).toContain('pull');
  expect(commands).not.toContain('collapse');
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await pending).path();
  const data = JSON.parse(await readFile(file, 'utf8'));
  expect(data.ops.map((o: { op: string }) => o.op)).toEqual([
    'bench',
    'score',
    'score',
    'score',
    'anchor',
    'pull',
    'pull',
    'pull',
    'press',
    'settle',
  ]);
  await page.locator('#undo').click();
  await expect(count).toHaveText('9 / 10');
  await page.locator('#redo').click();
  await step(10);
  expect(current().mesh.positions).toEqual(end.mesh.positions);
  await page.reload();
  await step(1);
  await page.locator('#file').setInputFiles(file);
  await step(10);
  expect(current().mesh.positions).toEqual(end.mesh.positions);
  await page.locator('#free').click();
  await step(11);
  expect(current().info.scores).toHaveLength(0);
});

test('a non-template chord, a point pin, a wheel grip and free tool recovery', async ({ page }) => {
  const { step, drag, to, current, actual } = await freeStudio(page);
  await drag(to(0, 170), to(210, 116));
  await step(2);
  expect(current().info.scores[0]?.kind).toBe('valley');
  await page.keyboard.press('p');
  await page.mouse.click(...to(52, 38));
  await step(3);
  const pin = actual(52, 38);
  await page.locator('#liftGrip').uncheck();
  await page.mouse.move(...to(140, 235));
  await page.mouse.down();
  await page.mouse.wheel(0, -210);
  await expect.poll(() => actual(140, 235).z).toBeGreaterThan(0.01);
  await page.mouse.up();
  await step(4);
  expect(actual(52, 38)).toEqual(pin);
  expect(current().info.anchors[0]?.panel).toBe(false);
  await page.keyboard.press('m');
  await page.keyboard.press('r');
  await page.locator('#make').click();
  await expect(page.locator('#guide')).toBeVisible();
  await page.locator('#free').click();
  await expect(page.locator('#bench')).toBeVisible();
  await expect(page.locator('#free-valley')).toHaveAttribute('aria-pressed', 'true');
});
