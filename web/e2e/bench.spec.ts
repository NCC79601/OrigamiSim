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
  return { count, step, commands, drag, to, current, actual, pull, xy };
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

// Build the initial stack with the same UI gestures as the free-fold case.
test('pick a folded layer, lift, align, pull and reopen a local crease', async ({ page }) => {
  const { step, drag, to, current, actual, pull, xy, count } = await freeStudio(page);
  await drag(to(3, 295), to(206, 90));
  await step(2);
  await drag(to(209, 295), to(3, 85));
  await step(3);
  await page.locator('#free-mountain').click();
  await drag(to(3, 194), to(207, 188));
  await step(4);
  await page.locator('#free-clamp').click();
  await page.mouse.click(...to(105, 46));
  await step(5);
  await pull(0, 192, 62, 42);
  await step(6);
  await pull(210, 192, -65, 33);
  await step(7);
  await pull(105, 297, 4, 153);
  await step(8);
  await page.locator('#applyPressure').click();
  await step(9);

  const at = (u: number, v: number) => xy(actual(u, v));
  const pick = async () => {
    await page.locator('#free-layer').click();
    await page.mouse.click(...to(62, 115));
    await expect(page.locator('#nextLayer')).toHaveText('Next 1 / 4');
  };
  await pick();
  const next = page.locator('#nextLayer');
  await next.click();
  await expect(next).toHaveText('Next 2 / 4');
  // A point pin through the outer flap must land on the inner panel.
  await page.locator('#free-point').click();
  await page.mouse.click(...to(62, 115));
  await step(10);
  const inner = current().info.anchors.at(-1)?.at;
  expect(inner?.[0]).toBeLessThan(0.105);
  expect(inner?.[1]).toBeLessThan(0.25);
  expect(inner?.[1]).toBeGreaterThan(0.19);
  await page.locator('#unanchor').click();
  await step(11);
  expect(current().info.anchors).toHaveLength(1);
  for (let i = 0; i < 3; i++) await next.click();
  const base = actual(105, 46);
  const z = actual(105, 297).z;
  await page.mouse.move(...at(105, 297));
  await page.mouse.down();
  await page.mouse.wheel(0, -190);
  await expect.poll(() => actual(105, 297).z).toBeGreaterThan(z + 0.01);
  await page.mouse.up();
  await step(12);
  const raised = current().mesh;
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'pull', at: [0.105, 0.297] });
  await page.locator('#free-mountain').click();
  await page.locator('#guide-align').click();
  await page.mouse.click(...at(52.5, 244.5));
  await page.keyboard.press('Escape');
  await page.mouse.click(...at(52.5, 244.5));
  await expect(count).toHaveText('12 / 12');
  await page.mouse.click(...at(157.5, 244.5));
  await step(13);
  expect(current().mesh.positions.slice(0, raised.positions.length)).toEqual(raised.positions);
  expect(current().mesh.positions.length).toBeGreaterThan(raised.positions.length);
  expect(current().info.panels).toHaveLength(7);
  expect(current().info.scores.at(-1)).toMatchObject({
    a: [0.105, 0.297],
    b: [0.105, 0.192],
    kind: 'mountain',
  });
  await expect(next).toBeHidden();
  await drag(at(0, 297), at(210, 297));
  await step(14);
  expect(actual(0, 297).x).toBeGreaterThan(0.13);
  expect(actual(105, 46)).toEqual(base);
  const final = current().mesh.positions;
  const downloaded = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await downloaded).path();
  const doc = JSON.parse(await readFile(file, 'utf8'));
  expect(doc.ops.at(-2)).toMatchObject({
    op: 'mark',
    guide: 'align',
    inside: [0.105, 0.262],
    a: [0.0525, 0.2445],
    b: [0.1575, 0.2445],
  });
  await page.locator('#undo').click();
  await expect(count).toHaveText('13 / 14');
  await page.locator('#undo').click();
  await expect(count).toHaveText('12 / 14');
  await expect.poll(() => current().info.panels.length).toBe(6);
  expect(current().mesh.positions).toEqual(raised.positions);
  await page.reload();
  await step(1);
  await page.locator('#file').setInputFiles(file);
  await step(14);
  expect(current().mesh.positions).toEqual(final);
  await page.locator('#unanchor').click();
  await step(15);
  await page.locator('#settlePaper').click();
  await step(16);
  expect(current().info.anchors).toEqual([]);
  expect(current().info.contacts).toBeGreaterThan(0);
});
test('through-point drag after pinning stops at the next crease', async ({ page }) => {
  const { step, drag, to, current } = await freeStudio(page);
  await drag(to(0, 148.5), to(210, 148.5));
  await step(2);
  await page.locator('#free-clamp').click();
  await page.mouse.click(...to(70, 55));
  await step(3);
  const pinned = current().info.fixed;
  await page.locator('#free-valley').click();
  await expect(page.locator('#guide-through')).toHaveAttribute('aria-pressed', 'true');
  await drag(to(105, 292), to(105, 90));
  await step(4);
  const info = current().info;
  expect(info.local).toBe(true);
  expect(info.panels).toHaveLength(3);
  expect(info.scores.at(-1)?.a[0]).toBeCloseTo(0.105, 6);
  expect(info.scores.at(-1)?.b[0]).toBeCloseTo(0.105, 6);
  const segment = info.scores.at(-1);
  if (!segment) throw new Error('Missing finite crease');
  const ends = [segment.a[1], segment.b[1]].sort((a, b) => a - b);
  expect(ends[0]).toBeCloseTo(0.1485, 6);
  expect(ends[1]).toBeCloseTo(0.297, 6);
  expect(info.fixed).toEqual(expect.arrayContaining(pinned));
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'mark', guide: 'through' });
});
