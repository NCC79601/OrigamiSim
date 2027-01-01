import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import { nearestVertex } from '../src/geometry';
import { contains, LayerPick } from '../src/layer-pick';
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
  await page.goto('/');
  const count = page.locator('#count');
  const step = async (n: number) => {
    await expect(count).toHaveText(`${n} / ${n}`);
    await expect.poll(() => state?.document?.cursor).toBe(n);
  };
  await step(0);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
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

test('divide a span in the picked view without drawing a crease', async ({ page }) => {
  const { step, to, current } = await freeStudio(page);
  await page.locator('#pin').click();
  await page.mouse.click(...to(40, 40));
  await step(1);
  await expect(page.locator('#divide')).toBeHidden();
  await page.mouse.click(...to(160, 160));
  await step(2);
  await page.locator('#divide').click();
  await page.locator('#denominator').fill('1');
  await expect(page.locator('#placeFraction')).toBeDisabled();
  await page.locator('#denominator').fill('5');
  await page.locator('#numerator').fill('2');
  await page.locator('#placeFraction').click();
  await step(3);
  const { info } = current();
  expect(info.anchors).toHaveLength(3);
  const p = info.anchors[2]?.at;
  if (!p) throw Error('Missing fraction pin');
  for (const x of p) expect(x).toBeCloseTo(0.088, 2);
  expect(info.imprints).toHaveLength(0);
  await expect(page.locator('#fraction')).toBeHidden();
});

test('sample through the two spans of three pins without scoring or losing the pins', async ({
  page,
}) => {
  const { step, to, current } = await freeStudio(page);
  await page.locator('#pin').click();
  for (const [i, v] of (
    [
      [100, 100],
      [0, 200],
      [200, 200],
    ] as const
  ).entries()) {
    await expect(page.locator('#fan')).toBeHidden();
    await page.mouse.click(...to(v[0], v[1]));
    await step(i + 1);
  }
  const { info, mesh } = current();
  await page.locator('#fan').hover();
  await page.locator('#fan').click();
  await step(4);
  const after = current();
  expect(after.state.document?.ops.at(-1)).toMatchObject({
    op: 'fan',
    points: info.anchors.map((a) => a.at),
  });
  expect(after.info.imprints).toHaveLength(0);
  expect(after.info.anchors).toEqual(info.anchors);
  expect(after.mesh.positions.length).toBeGreaterThan(mesh.positions.length);
  expect(after.mesh.positions.slice(0, mesh.positions.length)).toEqual(mesh.positions);
  await page.locator('#undo').click();
  await expect(page.locator('#count')).toHaveText('3 / 4');
  await page.locator('#redo').click();
  await step(4);
  expect(current().mesh.positions).toEqual(after.mesh.positions);
});

test('a side view of a held edge stays level and leaves the material untouched', async ({
  page,
}) => {
  const { current, drag, to, step, actual, commands } = await freeStudio(page);
  const original = current().mesh.indices;
  await drag(to(100, 200), to(100, 0));
  await step(1);
  const held = current();
  expect(held.info.held).toMatchObject({ op: 'edge', progress: 1, alternating: true });
  expect(held.mesh.indices).not.toEqual(original);
  const heights = Array.from({ length: 7 }, (_, i) => actual((i * 200) / 6, 100).z);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.00005);
  const sent = commands.length;
  await page.locator('#view-orientation').click();
  await page.locator('#view-left').click();
  await drag([140, 195], [210, 245]);
  expect(commands).toHaveLength(sent);
  expect(current().mesh).toBe(held.mesh);
  expect(current().info.imprints).toHaveLength(0);
  await page.locator('#undo').click();
  await expect.poll(() => current().state.document?.cursor).toBe(0);
  expect(current().mesh.indices).toEqual(original);
  await page.locator('#redo').click();
  await step(1);
  expect(current().mesh.positions).toEqual(held.mesh.positions);
  expect(current().mesh.indices).toEqual(held.mesh.indices);
});

test('edge drag, local pressure and elastic release all start from bare stock', async ({
  page,
}) => {
  const { current, drag, to, step, actual, count, commands } = await freeStudio(page);
  expect(current().info.scores).toEqual([]);
  expect(current().info.imprints).toEqual([]);
  expect(current().info.paper).toBe('square');
  const initial = current().mesh.positions;
  await drag(to(0, 100), to(160, 100), true);
  expect(current().mesh.positions).toEqual(initial);
  await drag(to(1, 95), to(198, 95));
  await step(1);
  expect(current().info.held?.progress).toBe(1);
  expect(current().info.fixed.length).toBeGreaterThan(10);
  expect(current().info.imprints).toHaveLength(0);
  await expect(page.locator('#brush')).toHaveAttribute('aria-pressed', 'true');
  const held = current().mesh.positions;
  await drag(to(100, 4), to(100, 96), true);
  expect(current().mesh.positions).toEqual(held);
  await drag(to(100, 4), to(100, 100));
  await step(2);
  const halfway = current();
  expect(halfway.info.held?.progress).toBe(1);
  expect(halfway.state.canResume).toBe(false);
  await expect(page.locator('#fullBend')).toHaveText('Finish crease');
  await page.locator('#release').click();
  await step(3);
  const part = current();
  expect(part.info.imprints).toEqual(halfway.info.imprints);
  expect(part.state.canResume).toBe(true);
  expect(part.info.held).toBeNull();
  expect(part.state.motion?.length).toBeGreaterThan(2);
  expect(part.state.motion?.every((p) => p.length === part.mesh.positions.length)).toBe(true);
  expect(part.info.fixed).toHaveLength(0);
  expect(part.info.scores).toHaveLength(0);
  expect(part.info.imprints.length).toBeGreaterThanOrEqual(3);
  expect(part.info.imprints.length).toBeLessThan(6);
  expect(part.info.imprints.every((s) => Math.max(s.a[1], s.b[1]) <= 0.135)).toBe(true);
  expect(actual(0, 200).distanceTo(actual(200, 200))).toBeGreaterThan(
    actual(0, 0).distanceTo(actual(200, 0)) + 0.04,
  );
  expect(part.state.document?.ops.map((o) => o.op)).toEqual(['edge', 'sweep', 'settle']);
  expect(commands).toContain('preview');
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await pending).path();
  const saved = JSON.parse(await readFile(file, 'utf8'));
  expect(saved).toMatchObject({ version: 2, paper: 'square', cursor: 3 });
  await page.locator('#undo').click();
  await expect(count).toHaveText('2 / 3');
  await page.locator('#undo').click();
  await expect(count).toHaveText('1 / 3');
  expect(current().mesh.positions).toEqual(held);
  await page.locator('#release').click();
  await step(2);
  expect(current().info.imprints).toEqual([]);
  expect(Math.max(...current().mesh.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(0.0001);
  await page.locator('#file').setInputFiles(file);
  await expect.poll(() => current().info.imprints.length).toBe(part.info.imprints.length);
  expect(current().mesh.positions).toEqual(part.mesh.positions);
  await page.locator('#undo').click();
  await expect(count).toHaveText('2 / 3');
  await page.locator('#undo').click();
  await expect(count).toHaveText('1 / 3');
  await drag(to(100, 3), to(100, 197));
  await step(2);
  await expect.poll(() => current().info.imprints.length).toBe(6);
  expect(current().info.imprints.every((s) => Math.abs(s.angle ?? 0) > 2.85)).toBe(true);
});

test('pin identity survives tool changes, pressure and temporary hand supports', async ({
  page,
}) => {
  const { current, drag, to, step } = await freeStudio(page);
  const anchors = page.locator('#anchors button');
  await page.locator('#pin').click();
  await expect(page.locator('#clamp')).toBeDisabled();
  for (const y of [45, 155]) {
    await page.mouse.click(...to(198, y));
    await step(y === 45 ? 1 : 2);
    await expect(page.locator('#pin')).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(anchors).toHaveCount(2);
  await expect(page.locator('#fixed')).toHaveText('2 nodes');
  const before = current().info.anchors;
  await page.locator('#brush').click();
  await expect(anchors).toHaveCount(2);
  await page.locator('#showPins').click();
  await anchors.first().hover();
  await anchors.first().click();
  await step(3);
  expect(current().info.anchors).toEqual([before[1]]);
  await drag(to(2, 100), to(199, 100));
  await step(4);
  await expect(anchors).toHaveCount(1);
  await page.locator('#keep').check();
  await drag(to(100, 2), to(100, 95));
  await step(5);
  expect(current().info.held?.progress).toBe(1);
  await drag(to(100, 102), to(100, 198));
  await step(6);
  await page.locator('#release').click();
  await step(7);
  expect(current().info.imprints).toHaveLength(6);
  expect(current().info.anchors).toEqual([before[1]]);
  await expect(page.locator('#fixed')).toHaveText('1 node');
  await page.locator('#showPins').click();
  await anchors.first().click();
  await step(8);
  expect(current().info.fixed).toEqual([]);
  await page.locator('#pick').click();
  await page.mouse.click(...to(145, 105));
  await expect(page.locator('#layer')).toHaveText('Layer 1 / 2');
  await page.locator('#next').click();
  await expect(page.locator('#layer')).toHaveText('Layer 2 / 2');
  await page.locator('#unlock').click();
  await expect(page.locator('#lock')).toBeHidden();
  // Choose a point inside a triangle on the lower material layer,
  // even though it lies behind the blue face.
  await page.locator('#pick').click();
  await page.mouse.click(...to(154, 94));
  await page.locator('#next').click();
  await page.locator('#pin').click();
  await page.mouse.click(...to(154, 94));
  await step(9);
  const lower = current().info.anchors[0];
  expect(lower?.at[0]).toBeGreaterThan(0.1);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'anchor',
    at: lower?.at,
    exact: true,
  });
  await page.locator('#unlock').click();
  await page.locator('#grab').click();
  await page.mouse.click(...to(154, 94));
  await step(10);
  expect(current().info.anchors).toEqual([]);
  await page.locator('#undo').click();
  await expect.poll(() => current().state.document?.cursor).toBe(9);
  expect(current().info.anchors).toEqual([lower]);
  await page.locator('#pick').click();
  await page.mouse.click(...to(154, 94));
  await drag(to(154, 94), to(141, 138));
  await step(10);
  const pull = current().state.document?.ops.at(-1);
  expect(pull?.op).toBe('pull');
  if (pull?.op === 'pull') expect(pull.at[0]).toBeLessThan(0.1);
  expect(current().info.imprints).toHaveLength(6);
});
test('A4 stock, a pressure miss and a fresh sheet are reversible', async ({ page }) => {
  const { current, count, drag, step } = await freeStudio(page);
  await page.locator('#stock').click();
  await page.locator('#a4').click();
  await step(1);
  expect(current().info.paper).toBe('a4');
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw Error('viewport');
  const cam = new PaperCamera();
  cam.resize(box.width, box.height);
  function onPaper(x: number, y: number) {
    if (!box) throw Error('viewport');
    const v = new Vector3(x, y, 0).project(cam);
    return [box.x + (box.width * (1 + v.x)) / 2, box.y + (box.height * (1 - v.y)) / 2] as const;
  }
  await drag(onPaper(0.105, 0.295), onPaper(0.105, 0.002));
  await step(2);
  const held = current().mesh.positions;
  await drag(onPaper(0.05, 0.034), onPaper(0.15, 0.034));
  await expect(page.locator('#toast')).toBeVisible();
  await expect(count).toHaveText('2 / 2');
  expect(current().mesh.positions).toEqual(held);
  await drag(onPaper(0.003, 0.1485), onPaper(0.205, 0.1485));
  await step(3);
  expect(current().info.imprints).toHaveLength(6);
  await page.locator('#new').click();
  await step(4);
  expect(current().info.imprints).toEqual([]);
  await page.locator('#undo').click();
  await expect(count).toHaveText('3 / 4');
  expect(current().info.imprints).toHaveLength(6);
});

test('explicit construction and clamp remain optional on a blank square', async ({ page }) => {
  const { current, drag, to, step } = await freeStudio(page);
  await page.locator('#guide').click();
  await page.locator('#through').click();
  await drag(to(3, 100), to(197, 100));
  await step(1);
  expect(current().info.panels).toHaveLength(2);
  await page.locator('#pin').click();
  await page.locator('#clamp').click();
  await page.mouse.click(...to(80, 35));
  await step(2);
  const fixed = current().info.fixed;
  expect(fixed.length).toBeGreaterThan(4);
  await page.locator('#guide').click();
  await page.locator('#align').click();
  await drag(to(3, 150), to(197, 150));
  await step(3);
  expect(current().info.panels).toHaveLength(3);
  expect(current().info.fixed).toEqual(fixed);
  await page.locator('#showPins').click();
  await page.locator('#anchors button').click();
  await step(4);
  expect(current().info.fixed).toHaveLength(0);
});

async function tuckSides(page: Page) {
  const studio = await freeStudio(page);
  const { current, step, drag, to, xy, actual } = studio;
  const click = (name: string) => page.locator(`#${name}`).click();
  const blank = current().mesh;
  expect(current().info.imprints).toEqual([]);
  await drag(to(1, 1), to(180, 185), true);
  expect(current().mesh.positions).toEqual(blank.positions);
  await drag(to(1, 1), to(198, 198));
  await step(1);
  expect(current().info.held).toMatchObject({
    op: 'point',
    at: [0, 0],
    target: [0.2, 0.2],
    progress: 1,
  });
  expect(current().mesh.positions.length).toBeGreaterThan(blank.positions.length);
  expect(current().info.imprints).toEqual([]);
  await drag(to(2, 198), to(198, 2));
  await step(2);
  await click('unfold');
  await step(3);
  expect(current().info.panels).toHaveLength(2);
  expect(current().info.spread).toBe(true);
  await drag(to(1, 199), to(199, 1));
  await step(4);
  await drag(to(1, 1), to(199, 199));
  await step(5);
  await click('unfold');
  await step(6);
  expect(current().info.panels).toHaveLength(4);
  await click('flip');
  await step(7);
  expect(current().info.back).toBe(true);
  await drag(to(100, 199), to(100, 1));
  await step(8);
  await drag(to(2, 100), to(198, 100));
  await step(9);
  await click('unfold');
  await step(10);
  await click('flip');
  await step(11);
  expect(current().info.panels).toHaveLength(6);
  expect(current().info.imprints.some((s) => s.kind === 'mountain')).toBe(true);
  await click('pin');
  await click('clamp');
  await page.mouse.click(...to(100, 32));
  await step(12);
  await expect(page.locator('#clamp')).toHaveAttribute('aria-pressed', 'true');
  await click('pull');
  expect(current().info.fixed.length).toBeGreaterThan(1);
  await drag(xy(actual(0, 100)), to(65, 30));
  await step(13);
  await drag(xy(actual(200, 100)), to(132, 25));
  await step(14);
  expect(actual(100, 200).z).toBeGreaterThan(0.05);
  return { ...studio, click, blank };
}

for (const width of [960, 1280]) {
  test(`join and release one spot on a four-layer sheet at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 960 ? 619 : 800 });
    const { current, step, to } = await freeStudio(page);
    // Load a repeatable four-layer overlap to exercise only the Layer tool.
    const ops = [
      { op: 'turn', a: [0, 0.1], b: [0.2, 0.1], points: [[0, 0.2]], angle: Math.PI, scope: 'flap' },
      {
        op: 'turn',
        a: [0, 0],
        b: [0.2, 0],
        points: [[0.2, 0]],
        angle: Math.PI,
        scope: 'stack',
        match: true,
      },
    ];
    await page.locator('#file').setInputFiles({
      name: 'overlap.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 2, paper: 'square', ops, cursor: 2 })),
    });
    await step(2);
    const start = current();
    const spot = page.locator('#spot');
    const layer = page.locator('#pick');
    const tap = async (u: number, v: number) => {
      await expect(layer).toHaveAttribute('aria-pressed', 'true');
      await page.mouse.click(...to(u, v));
    };
    // The packet bows in the middle. Only its inner two layers touch
    // here. The sides of the same packet support all four.
    await layer.click();
    await tap(42, 63);
    await expect(page.locator('#layer')).toHaveText('Layer 1 / 4');
    await expect(spot).toBeHidden();
    await page.locator('#next').click();
    await expect(spot).toHaveText('Merge here · 2');
    await page.locator('#unlock').click();
    await layer.click();
    await tap(17, 78);
    await expect(spot).toHaveText('Merge here · 4');
    await expect(page.locator('#merge')).toBeHidden();
    await spot.click();
    await step(3);
    const first = current().info.bonds;
    expect(first).toHaveLength(3);
    expect(first?.every((link) => link.spot && link.site === first[0]?.site)).toBe(true);
    expect(current().mesh.positions).toEqual(start.mesh.positions);
    expect(current().state.document?.ops.at(-1)).toEqual({
      op: 'merge',
      stack: true,
      spot: true,
      points: [first?.[0]?.a, ...(first?.map((bond) => bond.b) ?? [])],
    });
    await tap(82, 39);
    await expect(page.locator('#splitStack')).toBeVisible();
    await expect(spot).toHaveText('Merge here · 4');
    await page.locator('#next').click();
    await page.locator('#toggleFace').click();
    await expect(spot).toHaveText('Merge here · 2');
    await expect(page.locator('#merge')).toBeHidden();
    const toolbar = await page.locator('.context').boundingBox();
    expect(toolbar?.height).toBeLessThan(64);
    await spot.click();
    await step(4);
    const links = current().info.bonds;
    expect(links).toHaveLength(4);
    await tap(18, 79);
    await expect(spot).toHaveText('Split here');
    await expect(page.locator('#split')).toBeHidden();
    await expect(page.locator('#splitStack')).toBeHidden();
    await spot.click();
    await step(5);
    expect(current().state.document?.ops.at(-1)).toMatchObject({
      op: 'split',
      spot: true,
      span: true,
      points: [first?.[0]?.a, ...(first?.map((t) => t.b) ?? [])],
    });
    expect(current().info.bonds).toEqual(links?.slice(-1));
    await expect(layer).toHaveAttribute('aria-pressed', 'true');
    expect(current().mesh.positions).toEqual(start.mesh.positions);
    await page.locator('#undo').click();
    await expect.poll(() => current().info.bonds).toEqual(links);
    await page.locator('#redo').click();
    await step(5);
    expect(current().info.bonds).toEqual(links?.slice(-1));
    // Joining and releasing material points must not release a finger.
    await page.locator('#hold').click();
    await page.mouse.click(...to(25, 30));
    await step(6);
    const held = current().info.grips;
    expect(held).toHaveLength(1);
    await layer.click();
    await tap(17, 78);
    await expect(spot).toHaveText('Merge here · 4');
    await spot.click();
    await step(7);
    expect(current().info.grips).toEqual(held);
    await tap(18, 79);
    await expect(spot).toHaveText('Split here');
    await expect(page.locator('#letGo')).toBeHidden();
    const gap = page.locator('#joinGap');
    await expect(gap).toHaveValue('0');
    await gap.selectOption('2');
    await tap(17, 78);
    await expect(gap).toHaveValue('2');
    const packet = current().info.bonds?.slice(-3) ?? [];
    await spot.click();
    await step(8);
    await expect(layer).toHaveAttribute('aria-pressed', 'true');
    expect(current().info.grips).toEqual(held);
    expect(current().info.bonds).toEqual([links?.at(-1), packet[0], packet[2]]);
    expect(current().state.document?.ops.at(-1)).toMatchObject({
      op: 'split',
      spot: true,
      span: true,
      points: [packet[1]?.a, packet[1]?.b],
    });
    await tap(17, 78);
    await expect(gap).toBeHidden();
    await expect(page.locator('#layer')).toHaveText('Join 1 / 2');
    await tap(17, 78);
    await expect(page.locator('#layer')).toHaveText('Join 2 / 2');
    await page.mouse.wheel(0, -40);
    await expect(page.locator('#layer')).toBeHidden();
    await expect(spot).toHaveText('Split here');
    await spot.click();
    await step(9);
    expect(current().info.bonds).toEqual([links?.at(-1), packet[0]]);
    await page.locator('#undo').click();
    await expect.poll(() => current().info.bonds).toHaveLength(3);
    await page.locator('#redo').click();
    await step(9);
    await tap(17, 78);
    await spot.click();
    await step(10);
    expect(current().info.grips).toEqual(held);
    expect(current().info.bonds).toEqual(links?.slice(-1));
  });
}

test('press a selected flap, merge two layers, reopen and split without moving the paper', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 960, height: 619 });
  const { current, step, drag, to, xy, actual, click } = await tuckSides(page);
  const {
    state: { document: tucks },
    info: { fixed },
  } = current();
  if (!tucks) throw Error('Missing history');
  expect(tucks.ops.filter((o) => o.op === 'unfold').every((o) => o.quality)).toBe(true);
  const top = xy(actual(100, 167));
  await click('pick');
  await page.mouse.click(...top);
  await expect(page.locator('#press')).toBeVisible();
  await click('lower');
  await step(15);
  const stack = current();
  expect(stack.state.document?.ops.at(-1)).toMatchObject({
    op: 'lower',
    adaptive: true,
    dense: true,
    quality: true,
  });
  expect(Math.max(...stack.mesh.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(0.026);
  expect(stack.info.fixed).toEqual(fixed);
  await click('pick');
  await page.mouse.click(...to(62, 22));
  await expect(page.locator('#layer')).toHaveText('Layer 1 / 4');
  await expect(page.locator('#merge')).toBeDisabled();
  // Repeating a click toggles the hit, even with three hidden layers below.
  await page.mouse.click(...to(62, 22));
  await expect(page.locator('#lock')).toBeHidden();
  await page.mouse.click(...to(62, 22));
  await page.keyboard.down('Shift');
  await page.mouse.click(...to(62, 22));
  await page.keyboard.up('Shift');
  await expect(page.locator('#layer')).toHaveText('Layer 2 / 4');
  await expect(page.locator('#merge')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lock')).toBeHidden();
  await expect(page.locator('#split')).toBeHidden();
  await click('pick');
  await page.mouse.click(...to(62, 22));
  await click('next');
  await expect(page.locator('#layer')).toHaveText('Layer 2 / 4');
  await click('toggleFace');
  await expect(page.locator('#selectionCount')).toContainText('2 selected');
  await expect(page.locator('#count')).toHaveText('15 / 15');
  await click('merge');
  await step(16);
  const pairs = current().info.bonds;
  expect(pairs).toHaveLength(1);
  expect(pairs?.[0]?.a).not.toEqual(pairs?.[0]?.b);
  expect(current().state.document?.ops.at(-1)).toEqual({
    op: 'merge',
    stack: true,
    points: expect.arrayContaining([pairs?.[0]?.a, pairs?.[0]?.b]),
  });
  await expect(page.locator('#lock')).toBeHidden();
  await expect(page.locator('#unfold')).toBeDisabled();
  expect(current().info.stacks?.[0]).toHaveLength(2);
  await click('pin');
  await expect(page.locator('#split')).toBeHidden();
  await click('pull');
  await drag(to(62, 22), to(62, 35));
  await step(17);
  const grip = current().state.document?.ops.at(-1);
  expect(grip?.op).toBe('pull');
  expect(grip).not.toHaveProperty('others');
  expect(current().info.bonds).toEqual(pairs);
  const download = page.waitForEvent('download');
  await click('save');
  const path = await (await download).path();
  await click('new');
  await step(18);
  await expect(page.locator('#split')).toBeHidden();
  await page.locator('#file').setInputFiles(path);
  await step(17);
  expect(current().info.bonds).toEqual(pairs);
  // Locate a saved material hit on the moved sheet, independent of tessellation.
  const {
    mesh: moved,
    info: { panels },
  } = current();
  const beforeSplit = moved.positions;
  const pick = pairs?.[0]?.a;
  if (!pick) throw Error('Missing bond');
  const panel = panels.findIndex((p) => contains(p, pick));
  const location = new LayerPick(moved, panels).path(panel, pick, pick)[0];
  if (!location) throw Error('Cannot locate merged face');
  const selectPair = async () => {
    await click('pick');
    await page.mouse.click(...xy(location));
    await expect(page.locator('#split')).toBeVisible();
    await expect(page.locator('#splitStack')).toBeHidden();
  };
  await expect(page.locator('#split')).toBeHidden();
  await selectPair();
  await click('split');
  await step(18);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'split',
    group: false,
    points: [expect.any(Array)],
  });
  expect(current().info.bonds).toEqual([]);
  expect(current().mesh.positions).toEqual(beforeSplit);
  await click('undo');
  await expect(page.locator('#count')).toHaveText('17 / 18');
  expect(current().info.bonds).toEqual(pairs);
  await expect(page.locator('#split')).toBeHidden();
  await selectPair();
  await click('redo');
  await step(18);
  await expect(page.locator('#split')).toBeHidden();
  await click('pull');
  await drag(to(62, 35), to(62, 45));
  await step(19);
  expect(current().state.document?.ops.at(-1)).not.toHaveProperty('others');
  await expect(page.locator('#lock')).toBeHidden();
  // Replay the same two tucks with two raised supports and a table clamp.
  const pins = [
    { op: 'anchor', at: [0.1, 0.17], panel: false },
    { op: 'anchor', at: [0.03, 0.13], panel: false },
  ];
  await page.locator('#file').setInputFiles({
    name: 'pins.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...tucks, ops: [...tucks.ops, ...pins], cursor: 16 })),
  });
  await step(16);
  await expect(page.locator('#pinCount')).toContainText('2 raised');
  await click('showPins');
  await click('clearRaised');
  await step(17);
  expect(current().info.anchors).toEqual(stack.info.anchors);
  await click('brush');
  await expect(page.locator('#localPress')).toHaveAttribute('aria-pressed', 'true');
  await click('flapPress');
  await page.mouse.click(...top);
  await step(18);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'lower', adaptive: true });
  expect(current().mesh.positions).toEqual(stack.mesh.positions);
  // A single operation binds the entire stack. Detaching one face must
  // preserve every connection that does not touch that material face.
  await click('pick');
  await page.mouse.click(...to(62, 22));
  for (let depth = 2; depth <= 4; depth++) {
    await click('next');
    await click('toggleFace');
    await expect(page.locator('#selectionCount')).toContainText(`${depth} selected`);
  }
  await click('merge');
  await step(19);
  const merged = current();
  const tree = merged.info.bonds ?? [];
  expect(tree).toHaveLength(3);
  expect(merged.info.stacks?.[0]).toHaveLength(4);
  await click('pick');
  await page.mouse.click(...to(62, 22));
  await expect(page.locator('#splitStack')).toBeVisible();
  await click('split');
  await step(20);
  const split = current().state.document?.ops.at(-1);
  if (split?.op !== 'split' || !('points' in split) || !split.points[0])
    throw Error('Missing face split');
  expect(split.group).toBe(false);
  expect(split.points).toHaveLength(1);
  const at = split.points[0];
  const face = merged.info.panels.find((poly) => contains(poly, at));
  if (!face) throw Error('Unknown split face');
  const untouched = tree.filter(({ a, b }) => !contains(face, a) && !contains(face, b));
  expect(untouched.length).toBeLessThan(tree.length);
  expect(untouched.length).toBeGreaterThan(0);
  expect(current().info.bonds).toEqual(untouched);
  expect(current().mesh.positions).toEqual(merged.mesh.positions);
  const n = current().mesh.positions.length;
  await click('wire');
  await click('refine');
  await step(21);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'refine',
    quality: true,
    balanced: true,
  });
  expect(current().mesh.positions.length).toBeGreaterThan(n);
  expect(current().info.bonds).toEqual(untouched);
  await click('undo');
  await expect(page.locator('#count')).toHaveText('20 / 21');
  expect(current().mesh.positions).toHaveLength(n);
  await click('undo');
  await expect(page.locator('#count')).toHaveText('19 / 21');
  expect(current().info.bonds).toEqual(tree);
  // Next is inspection only. A hidden member must be selected before Split.
  await click('pick');
  await page.mouse.click(...to(62, 22));
  await click('next');
  await expect(page.locator('#split')).toBeHidden();
  await expect(page.locator('#splitStack')).toBeHidden();
  await click('toggleFace');
  await click('splitStack');
  await step(20);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'split',
    group: true,
    points: [expect.any(Array)],
  });
  expect(current().info.bonds).toEqual([]);
  expect(current().info.stacks).toEqual([]);
  expect(current().mesh.positions).toEqual(merged.mesh.positions);
});

test('fold a blank sheet into four layers using only mouse gestures', async ({ page }) => {
  test.slow();
  const { current, step, drag, to, xy, actual, click, blank } = await tuckSides(page);
  await drag(xy(actual(100, 200)), to(100, 2));
  await step(15);
  await click('press');
  await step(16);
  const folded = current();
  expect(folded.state.document?.ops.at(-1)).toMatchObject({
    op: 'press',
    adaptive: true,
    balanced: true,
  });
  expect(folded.mesh.uvs.length).toBeGreaterThan(blank.uvs.length * 2);
  expect(folded.info.scores).toEqual([]);
  expect(folded.info.contacts).toBeGreaterThan(0);
  expect(folded.state.document?.ops.map((o) => o.op)).toEqual([
    'point',
    'sweep',
    'unfold',
    'point',
    'sweep',
    'unfold',
    'flip',
    'edge',
    'sweep',
    'unfold',
    'flip',
    'anchor',
    'pull',
    'pull',
    'pull',
    'press',
  ]);
  expect(Math.max(...folded.mesh.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(0.025);
  await click('pick');
  await page.mouse.click(...to(62, 22));
  await expect(page.locator('#layer')).toHaveText('Layer 1 / 4');
  await click('undo');
  await expect(page.locator('#count')).toHaveText('15 / 16');
  await click('redo');
  await step(16);
  expect(current().mesh.positions).toEqual(folded.mesh.positions);
  const download = page.waitForEvent('download');
  await click('save');
  const path = await (await download).path();
  await click('new');
  await step(17);
  await page.locator('#file').setInputFiles(path);
  await step(16);
  expect(current().mesh.positions).toEqual(folded.mesh.positions);

  // Add a second hidden clamp. The exposed layer can still be pulled
  // just inside the left slope where its nearest vertex is constrained.
  const stacked = JSON.parse(await readFile(path, 'utf8'));
  stacked.ops.push({ op: 'anchor', at: [0.012, 0.11], panel: true });
  stacked.cursor++;
  await page.locator('#file').setInputFiles({
    name: 'stack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(stacked)),
  });
  await step(17);
  const before = current();
  expect(before.info.anchors).toHaveLength(2);
  const locked = before.info.fixed.map(([x, y]) => actual(1000 * x, 1000 * y));
  await click('pull');
  const spot = xy(new Vector3(0.057, 0.049, 0.009));
  await drag(spot, [spot[0] + 5, spot[1] - 18]);
  await step(18);
  const last = current().state.document?.ops.at(-1);
  if (last?.op !== 'pull') throw new Error('The exposed layer did not move');
  expect(last.at[1]).toBeGreaterThan(0.13);
  const i = nearestVertex(before.mesh.uvs, last.at);
  expect(
    before.info.fixed.some(
      ([u, v]) =>
        Math.hypot(u - (before.mesh.uvs[2 * i] ?? 1), v - (before.mesh.uvs[2 * i + 1] ?? 1)) < 5e-8,
    ),
  ).toBe(true);
  expect(before.info.fixed.map(([x, y]) => actual(1000 * x, 1000 * y))).toEqual(locked);
});
test('a compact desktop leaves the entire folded rim accessible', async ({ page }) => {
  await page.setViewportSize({ width: 1156, height: 612 });
  const { drag, to, step, current } = await freeStudio(page);
  await drag(to(3, 2), to(195, 197));
  await step(1);
  await drag(to(0, 200), to(200, 0));
  await step(2);
  expect(current().info.imprints.length).toBeGreaterThan(0);
  await page.locator('#unfold').click();
  await step(3);
  expect(current().info.panels).toHaveLength(2);
  await drag(to(0, 200), to(200, 0));
  await step(4);
  expect(current().info.held?.op).toBe('point');
});
test('restore a fully clamped partial stroke and press the rest without losing memory', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 619 });
  const { step, current, drag, to } = await freeStudio(page);
  const doc = {
    version: 2,
    paper: 'square',
    cursor: 3,
    ops: [
      { op: 'edge', at: [0, 0.1], target: [0.2, 0.1], progress: 1 },
      {
        op: 'sweep',
        path: [
          [0.1, 0.002],
          [0.1, 0.096],
        ],
        release: true,
      },
      { op: 'anchor', at: [0.172, 0.025], panel: true },
    ],
  };
  await page.locator('#file').setInputFiles({
    name: 'old.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await step(3);
  expect(current().info.fixed).toHaveLength(49);
  const old = current().info.imprints;
  await page.locator('#clearPins').click();
  await step(4);
  expect(current().info.fixed).toHaveLength(0);
  await page.locator('#resume').click();
  await step(5);
  expect(current().info.imprints).toEqual(old);
  await drag(to(100, 95), to(100, 199));
  await step(6);
  expect(current().info.imprints).toHaveLength(6);
  await page.locator('#unfold').click();
  await step(7);
  expect(current().info.panels).toHaveLength(2);
  await drag(to(100, 198), to(100, 2));
  await step(8);
  await drag(to(198, 100), to(2, 100));
  await step(9);
  const marks = current().info.imprints;
  expect(marks).toHaveLength(18);
  expect(marks.every(({ a, b }) => a[0] === b[0] || a[1] === b[1])).toBe(true);
});
test('pin near a corner on a refined sheet and move a free point', async ({ page }) => {
  const { step, current, to, drag, count } = await freeStudio(page);
  await page.locator('#wire').click();
  await page.locator('#refine').click();
  await step(1);
  await page.locator('#refine').click();
  await step(2);
  expect(current().mesh.positions.length / 3).toBeGreaterThan(180);
  await page.locator('#pin').click();
  await page.mouse.click(...to(100.5, 100.3));
  await step(3);
  const pin = current().info.fixed[0];
  if (!pin) throw new Error('Missing pin');
  expect(Math.hypot(pin[0] - 0.1005, pin[1] - 0.1003)).toBeLessThan(0.002);
  await page.locator('#pull').click();
  await drag(to(177, 164), to(155, 137));
  await step(4);
  expect(current().info.fixed).toEqual([pin]);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'pull', interactive: true });
  const pose = current().mesh.positions;
  await page.locator('#undo').click();
  await expect(count).toHaveText('3 / 4');
  await page.locator('#redo').click();
  await step(4);
  expect(current().mesh.positions).toEqual(pose);
});

test('pin multiple points without silently releasing a nearby lock', async ({ page }) => {
  const { step, current, to, count } = await freeStudio(page);
  await page.locator('#pin').click();
  await page.mouse.click(...to(100, 100));
  await step(1);
  const first = current().info.anchors[0];
  const [x, y] = to(100, 100);
  await page.mouse.click(x + 10, y);
  await expect(page.locator('#toast')).toContainText('centre of the lock');
  await expect(count).toHaveText('1 / 1');
  await page.keyboard.down('Alt');
  await page.mouse.click(x + 10, y + 1);
  await page.keyboard.up('Alt');
  await step(2);
  expect(current().info.anchors).toHaveLength(2);
  expect(current().info.anchors[0]).toEqual(first);
  await page.locator('#undo').click();
  await expect(count).toHaveText('1 / 2');
  // Both picks used to toggle the same coarse node. The new material
  // sample should survive going back to the first lock to release it.
  await page.mouse.click(...to(110, 103));
  await step(2);
  expect(current().info.fixed).toHaveLength(2);
  expect(current().info.anchors[0]).toEqual(first);
  const second = current().info.anchors[1];
  expect(second?.at[0]).toBeCloseTo(0.11, 3);
  expect(second?.at[1]).toBeCloseTo(0.103, 3);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'anchor',
    panel: false,
    exact: true,
  });
  await page.mouse.click(...to(100, 100));
  await step(3);
  expect(current().info.anchors).toEqual([second]);
  expect(current().state.document?.ops.at(-1)).not.toHaveProperty('exact');
  expect(current().info.fixed).toHaveLength(1);
  await page.locator('#clearPins').click();
  await step(4);
  expect(current().info.fixed).toHaveLength(0);
  await page.locator('#undo').click();
  await expect(count).toHaveText('3 / 4');
  expect(current().info.fixed).toHaveLength(1);
  await page.locator('#grab').click();
  await page.mouse.click(...to(110, 103));
  await step(4);
  expect(current().info.anchors).toEqual([]);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'anchor', at: second?.at });
});
test('lift, spread and press a free corner on a hand-folded stack without scoring', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1200, height: 820 });
  const { current, step, click, drag, actual, xy } = await tuckSides(page);
  const tip = () => actual(0, 200);
  await click('pick');
  await page.mouse.click(...xy(actual(100, 167)));
  await click('lower');
  await step(15);
  const base = current().info;
  expect(base.lips?.length).toBeGreaterThanOrEqual(2);
  const a = xy(tip());
  await drag(a, [a[0] + 86, a[1] - 105]);
  await step(16);
  expect(current().info.hand?.lift).toBe(1);
  expect(tip().z).toBeGreaterThan(0.083);
  expect(current().info.imprints).toEqual(base.imprints);
  const raised = xy(tip());
  await drag(raised, [raised[0] + 111, raised[1] + 64]);
  await step(17);
  expect(current().info.hand?.spread).toBe(1);
  expect(actual(59, 200).distanceTo(actual(0, 141))).toBeGreaterThan(0.045);
  expect(current().info.imprints).toEqual(base.imprints);
  await click('lower');
  await step(18);
  const final = current();
  expect(final.info.hand).toBeNull();
  expect(final.info.imprints.length).toBeGreaterThan(base.imprints.length);
  expect(final.info.scores).toEqual([]);
  expect(final.info.panels.length).toBeGreaterThan(base.panels.length);
  expect(final.state.document?.ops.some((o) => ['angle', 'mark', 'score'].includes(o.op))).toBe(
    false,
  );
  expect(actual(59, 200).x - actual(0, 141).x).toBeGreaterThan(0.07);
  expect(tip().y).toBeLessThan(-0.03);
  expect(Math.max(...final.mesh.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(0.016);
  await click('undo');
  await expect(page.locator('#count')).toHaveText('17 / 18');
  await click('redo');
  await step(18);
  expect(current().mesh.positions).toEqual(final.mesh.positions);
});

test('lift a pocket on the hand-folded base, align both sides and squash it', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1200, height: 820 });
  const { current, step, click, drag, actual, xy, pull } = await tuckSides(page);
  const apex = () => actual(100, 100);
  const rim = () => actual(100, 200);
  const tip = () => actual(0, 200);
  const middle = (a: Vector3, b: Vector3) => xy(a.lerp(b, 0.5));
  const centre = (a: Vector3, b: Vector3, c: Vector3) => xy(a.add(b).add(c).divideScalar(3));
  const clear = () => page.keyboard.press('Escape');
  await click('pick');
  await page.mouse.click(...xy(actual(100, 167)));
  await click('lower');
  await step(15);
  await clear();
  await click('pick');
  await page.mouse.click(...centre(apex(), rim(), tip()));
  await click('guide');
  await page.locator('#mountain').check();
  await drag(xy(apex()), xy(rim()));
  await step(16);
  await clear();
  await click('pin');
  await click('clamp');
  await page.mouse.click(...centre(apex(), rim(), actual(200, 200)));
  await step(17);
  await click('pull');
  await pull(0, 200, 21, -15);
  await step(18);
  await page.keyboard.press('a');
  await page.mouse.click(...middle(apex(), rim()));
  await expect(page.locator('#degrees')).toHaveValue('-18');
  await page.mouse.wheel(0, 720);
  await step(19);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'angle', angle: -Math.PI / 2 });
  expect(tip().z).toBeGreaterThan(0.09);
  for (const n of [20, 21]) {
    await clear();
    const side = n === 20 ? rim() : actual(0, 100);
    await click('pick');
    await page.mouse.click(...centre(apex(), tip(), side));
    if (n === 21) await click('next');
    await click('guide');
    await page.locator('#mountain').uncheck();
    await click('align');
    await drag(middle(apex(), tip()), middle(apex(), side));
    await step(n);
    expect(current().state.document?.ops.at(-1)).toMatchObject({
      op: 'mark',
      guide: 'align',
      kind: 'valley',
    });
  }
  await clear();
  await click('angle');
  await page.mouse.click(...xy(apex().lerp(tip(), 0.68)));
  await click('zero');
  await step(22);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'angle',
    a: [0, 0.2],
    b: [0.1, 0.1],
    angle: 0,
  });
  await clear();
  await click('clearPins');
  await step(23);
  await click('press');
  await step(24);
  const last = current();
  expect(last.state.document?.ops.at(-1)).toMatchObject({
    op: 'press',
    adaptive: true,
    balanced: true,
  });
  expect(Math.max(...last.mesh.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(0.016);
  expect(tip().y).toBeLessThan(-0.03);
  expect(Math.abs(tip().x - 0.1)).toBeLessThan(0.01);
  // The two sides of the opened pocket now straddle its centre.
  expect(actual(59, 200).x - actual(0, 141).x).toBeGreaterThan(0.075);
  expect(last.info.anchors).toEqual([]);
  expect(last.info.creases?.some((c) => c.pressed && c.rest === 0)).toBe(true);
});
test('a corner lands on a pressed line even with a small pointer error', async ({ page }) => {
  const { step, current, to, drag } = await freeStudio(page);
  await drag(to(1, 100), to(199, 100));
  await step(1);
  await page.locator('#fullBend').click();
  await step(2);
  await page.locator('#unfold').click();
  await step(3);
  const memory = current().info.imprints;
  expect(memory.length).toBeGreaterThan(0);
  await drag(to(199, 199), to(102, 29));
  await step(4);
  const held = current().info.held;
  if (held?.op !== 'point') throw new Error('Missing corner grip');
  expect(held.target[0]).toBeCloseTo(0.1, 8);
  expect(Math.hypot(held.target[0], 0.2 - held.target[1])).toBeCloseTo(0.2, 8);
  // Adaptive pickup can split old edges without changing the crease.
  const parts = current().info.imprints;
  expect(
    parts.every(
      (p) => p.kind === 'valley' && Math.abs(p.a[0] - 0.1) < 1e-8 && Math.abs(p.b[0] - 0.1) < 1e-8,
    ),
  ).toBe(true);
  const span = (parts: typeof memory) =>
    parts.reduce((sum, p) => sum + Math.abs(p.b[1] - p.a[1]), 0);
  expect(span(parts)).toBeCloseTo(span(memory), 8);
});

test('refold across three old creases, pause, then press from the other end', async ({ page }) => {
  test.slow();
  const { step, current, to, drag } = await freeStudio(page);
  const click = (name: string) => page.locator(`#${name}`).click();
  for (const [index, [a, b]] of [
    [to(1, 1), to(199, 199)],
    [to(1, 199), to(199, 1)],
    [to(100, 199), to(100, 1)],
  ].entries()) {
    if (!a || !b) throw new Error('Missing registration');
    await drag(a, b);
    await step(3 * index + 1);
    await expect(page.locator('#fullBend')).toBeVisible();
    await click('fullBend');
    await step(3 * index + 2);
    expect(current().info.held).toBeNull();
    await click('unfold');
    await step(3 * index + 3);
  }
  expect(current().info.panels).toHaveLength(6);
  const memory = current().info.imprints;
  expect(memory.every((c) => c.kind === 'valley')).toBe(true);
  await drag(to(1, 100), to(198, 100));
  await step(10);
  expect(current().info.held?.op).toBe('edge');
  expect(current().info.imprints).toEqual(memory);
  // Both paths miss the folded silhouette by more than the old 17 pixels.
  await drag(to(115, 4), to(116, 91));
  await step(11);
  const halfway = current();
  expect(halfway.info.held).toBeTruthy();
  expect(halfway.info.imprints.length).toBeGreaterThan(memory.length);
  await expect(page.locator('#brush')).toHaveAttribute('aria-pressed', 'true');
  const pending = page.waitForEvent('download');
  await click('save');
  const file = await (await pending).path();
  await click('release');
  await step(12);
  await page.locator('#file').setInputFiles(file);
  await step(11);
  await drag(to(86, 196), to(83, 101));
  await step(12);
  expect(current().info.held).toBeNull();
  await click('unfold');
  await step(13);
  expect(current().info.panels).toHaveLength(8);
  expect(current().info.imprints.every((c) => c.kind === 'valley')).toBe(true);
});

test('one held drag can leave the bend and return without drawing across the gap', async ({
  page,
}) => {
  const { drag, to, current, step } = await freeStudio(page);
  await drag(to(1, 98), to(198, 98));
  await step(1);
  await page.mouse.move(...to(112, 4));
  await page.mouse.down();
  for (const [u, v] of [
    [114, 43],
    [157, 43],
    [159, 157],
    [112, 157],
    [106, 197],
  ] as const)
    await page.mouse.move(...to(u, v), { steps: 7 });
  await page.mouse.up();
  await step(2);
  const partial = current();
  expect(partial.info.held?.progress).toBe(1);
  const stroke = partial.state.document?.ops.at(-1);
  if (stroke?.op !== 'sweep') throw Error('Missing sweep');
  expect(stroke.breaks).toHaveLength(1);
  expect(partial.info.imprints).toHaveLength(4);
  expect(partial.info.imprints.every(({ a, b }) => Math.abs((a[1] + b[1]) / 2 - 0.1) > 0.03)).toBe(
    true,
  );
  await page.locator('#fullBend').click();
  await step(3);
  expect(current().info.imprints).toHaveLength(6);
  expect(current().info.held).toBeNull();
});

test('a window interruption saves the held pass while Escape only cancels the current pass', async ({
  page,
}) => {
  const { drag, to, current, step, count } = await freeStudio(page);
  await drag(to(1, 98), to(198, 98));
  await step(1);
  await page.mouse.move(...to(138, 6));
  await page.mouse.down();
  await page.mouse.move(...to(108, 38), { steps: 10 });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up();
  await step(2);
  const partial = current();
  expect(partial.info.held?.progress).toBe(1);
  expect(partial.info.ridge?.some((s) => s.pressed)).toBe(true);
  expect(partial.info.ridge?.some((s) => !s.pressed)).toBe(true);
  await expect(page.locator('#fullBend')).toHaveText('Finish crease');
  await page.mouse.move(...to(112, 196));
  await page.mouse.down();
  await page.mouse.move(...to(115, 120), { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(count).toHaveText('2 / 2');
  await page.setViewportSize({ width: 320, height: 730 });
  const controls = await page.locator('.context').boundingBox();
  expect(controls?.height).toBeLessThan(54);
  await page.locator('#keep').check();
  await page.locator('#fullBend').click();
  await step(3);
  expect(current().info.held?.progress).toBe(1);
  expect(current().info.ridge?.every((s) => s.pressed)).toBe(true);
  await expect(page.locator('#fullBend')).toBeHidden();
  await page.locator('#release').click();
  await step(4);
  expect(current().info.held).toBeNull();
});

test('paint a mesh stroke and steer two hands independently without setting a crease', async ({
  page,
}) => {
  const { step, current, to, drag, xy, actual } = await freeStudio(page);
  const initial = current().mesh.positions.length;
  await page.keyboard.press('m');
  await expect(page.locator('#brushRadius')).toBeVisible();
  await page.locator('#brushRadius').press('ArrowRight');
  await drag(to(53, 50), to(101, 57));
  await step(1);
  expect(current().mesh.positions.length).toBeGreaterThan(initial);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'refine',
    balanced: true,
    quality: true,
    relax: true,
    radius: 0.023,
  });
  await page.keyboard.press('h');
  await page.mouse.click(...to(46, 133));
  await step(2);
  const fixed = current().info.grips?.[0];
  if (!fixed) throw new Error('Missing first grip');
  const first = () => actual(fixed[0] * 1000, fixed[1] * 1000);
  const anchor = first();
  await drag(to(139, 147), to(112, 148));
  await step(3);
  expect(first()).toEqual(anchor);
  expect(current().info.grips).toHaveLength(2);
  expect(current().info.anchors).toEqual([]);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'hold', interactive: true });
  const moving = current().info.grips?.[1];
  if (!moving) throw new Error('Missing second grip');
  const second = () => actual(moving[0] * 1000, moving[1] * 1000);
  const raised = second();
  expect(raised.z).toBeGreaterThan(0.004);
  await drag(xy(first()), to(65, 153));
  await step(4);
  expect(second()).toEqual(raised);
  expect(first().distanceTo(anchor)).toBeGreaterThan(0.004);
  await page.mouse.click(...xy(second()));
  await step(5);
  expect(current().info.grips).toEqual([fixed]);
  await page.locator('#letGo').click();
  await step(6);
  expect(current().info.grips).toEqual([]);
  expect(current().info.imprints).toEqual([]);
});

test('drag numbered hands to separate pins above and below the sheet', async ({ page }) => {
  const { step, to, commands } = await freeStudio(page);
  await page.locator('#pin').click();
  await page.mouse.click(...to(110, 45));
  await step(1);
  await page.mouse.click(...to(110, 155));
  await step(2);
  await page.locator('#hold').click();
  await page.mouse.click(...to(45, 45));
  await step(3);
  await page.mouse.click(...to(45, 155));
  await step(4);
  await page.locator('#together').check();
  await page.locator('#handAction').selectOption('arc');
  for (const [i, v] of [45, 155].entries()) {
    const box = await page.locator(`[data-hand="${i + 1}"]`).boundingBox();
    if (!box) throw new Error('Missing grip');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(...to(110, v), { steps: 5 });
    if (i) await page.keyboard.down('Shift');
    await page.mouse.up();
    if (i) await page.keyboard.up('Shift');
    await expect(page.locator('#addStep')).toBeDisabled();
  }
  await expect(page.locator('#toast')).toContainText('below the table');
  const first = await page.locator('[data-hand="1"]').boundingBox();
  if (!first) throw new Error('Missing first finger');
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Alt');
  await expect(page.locator('#toast')).toContainText('Finger 1 reaches its waypoint at 58%');
  expect(commands.filter((c) => c === 'commit')).toHaveLength(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('#count')).toHaveText('4 / 4');
});

test('Grip stack lasts for one coordinated move and returns when editing that move', async ({
  page,
}) => {
  const { step, current, to, drag, commands } = await freeStudio(page);
  const together = page.locator('#together');
  const grip = page.getByRole('checkbox', { name: 'Grip stack' });
  const action = page.locator('#handAction');
  await page.locator('#hold').click();
  await page.mouse.click(...to(55, 100));
  await step(1);
  await together.check();
  await expect(grip).toBeHidden();
  await together.uncheck();
  await page.mouse.click(...to(150, 100));
  await step(2);
  const sent = commands.length;
  await expect(grip).toBeHidden();
  await together.check();
  await expect(grip).toBeVisible();
  await expect(grip).not.toBeChecked();
  await expect(grip).toHaveAccessibleDescription(/20 mm/);
  await grip.check();
  await action.selectOption('pinch');
  await expect(grip).toBeHidden();
  await action.selectOption('arc');
  await expect(grip).not.toBeChecked();
  await action.selectOption('targets');
  for (const i of [1, 2]) {
    const box = await page.locator(`[data-hand="${i}"]`).boundingBox();
    if (!box) throw new Error('Missing grip');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await drag([x, y], [x + 10, y + 3]);
  }
  await grip.check();
  expect(commands).toHaveLength(sent);
  await grip.press('Enter');
  await step(3);
  const move = current().state.document?.ops.at(-1);
  if (move?.op !== 'move') throw new Error('Expected a coordinated move');
  expect(move).toMatchObject({ stackGrip: true, swept: true, glide: true, forceOnly: true });
  expect(move.path[0]).toHaveLength(2);
  await expect(grip).not.toBeChecked();

  await page.locator('#undo').click();
  await expect(page.locator('#count')).toHaveText('2 / 3');
  await page.locator('#recent').click();
  await page.locator('#previewFold').click();
  await expect(grip).toBeChecked();
  await grip.uncheck();
  await page.locator('#moveTogether').click();
  await step(3);
  const edited = current().state.document?.ops.at(-1);
  expect(edited).not.toHaveProperty('stackGrip');
  expect(edited).toMatchObject({ op: 'move', path: move.path });
});

test('arc mode keeps one hand still and records an editable move', async ({ page }) => {
  const { step, to, current } = await freeStudio(page);
  await page.locator('#hold').click();
  await page.mouse.click(...to(55, 100));
  await step(1);
  await page.mouse.click(...to(150, 100));
  await step(2);
  await page.locator('#together').check();
  await page.locator('#handAction').selectOption('arc');
  const box = await page.locator('[data-hand="2"]').boundingBox();
  if (!box) throw new Error('Hidden hand');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const drag = async (dx: number, wheel: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + 3);
    await page.mouse.wheel(0, wheel);
    await page.mouse.move(x + dx, y + 4);
    await page.mouse.up();
  };
  await drag(-7, -250);
  await page.getByRole('button', { name: 'Set waypoint' }).click();
  await drag(-18, -40);
  await page.locator('#moveTogether').click();
  await step(3);
  const move = current().state.document?.ops.at(-1);
  if (move?.op !== 'move') throw new Error('Missing move');
  expect(move.path).toHaveLength(10);
  expect(move.path[4]?.[1]?.[2]).toBeGreaterThan(0.006);
  expect(move.path.every((frame) => frame[0]?.every((v) => v === 0))).toBe(true);
  expect(current().info.grips).toHaveLength(2);
});

test('stage several fingers, press one down and keep the other hand', async ({ page }) => {
  const { current, step, to, actual, xy } = await freeStudio(page);
  await page.locator('#hold').click();
  for (const [i, u] of [46, 110, 164].entries()) {
    await page.mouse.click(...to(u, 119));
    await step(i + 1);
  }
  const hands = current().info.grips;
  if (!hands?.[0] || !hands[1]) throw new Error('Missing hands');
  const first = hands[0],
    second = hands[1];
  const point = (p: [number, number]) => actual(p[0] * 1000, p[1] * 1000);
  const before = point(second);
  await page.locator('#together').check();
  const mark = page.locator('[data-hand="2"]');
  const box = await mark.boundingBox();
  if (!box) throw new Error('Hidden finger');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 12, y + 6);
  await page.mouse.wheel(0, -520);
  await page.mouse.move(x - 14, y + 6);
  await page.mouse.up();
  expect(current().state.document?.cursor).toBe(3);
  await page.locator('#moveTogether').click();
  await step(4);
  expect(current().state.document?.ops.at(-1)?.op).toBe('move');
  expect(point(second).z - before.z).toBeGreaterThan(0.002);
  const anchor = point(first);
  await page.locator('#brush').click();
  await page.mouse.click(...xy(point(second)));
  await step(5);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'dab',
    balanced: true,
    isotropic: true,
  });
  expect(current().info.grips).toEqual(hands);
  expect(point(first)).toEqual(anchor);
  await page.locator('#lower').click();
  await step(6);
  expect(current().info.grips).toEqual([]);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'seat',
    touch: 'firm',
    verified: true,
    transmit: true,
    rework: true,
  });
  expect(current().state.document?.ops.at(-1)).not.toHaveProperty('balanced');
  await page.locator('#flip').click();
  await step(7);
  expect(current().info.back).toBe(true);
  await page.locator('#undo').click();
  await expect(page.locator('#count')).toHaveText('6 / 7');
  expect(current().info.back).toBe(false);
});

test('a saved viewpoint survives loading without changing solver history', async ({ page }) => {
  const { current } = await freeStudio(page);
  const projection = page.locator('#projection');
  await projection.click();
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const file = await (await pending).path();
  expect(JSON.parse(await readFile(file, 'utf8')).view.perspective).toBe(true);
  await page.locator('#reset').click();
  await expect(projection).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#file').setInputFiles(file);
  await expect(projection).toHaveAttribute('aria-pressed', 'true');
  expect(current().state.document?.ops).toEqual([]);
  expect(current().state.document).not.toHaveProperty('view');
});

test('refinement endpoints survive a change of layer tool but not cancellation', async ({
  page,
}) => {
  const { step, to, current } = await freeStudio(page);
  await page.keyboard.press('m');
  await page.locator('#refineLine').click();
  await page.mouse.click(...to(120, 135));
  await page.keyboard.press('Escape');
  await page.mouse.click(...to(15, 53));
  expect(current().state.document?.cursor).toBe(0);
  await page.locator('#pick').click();
  await page.mouse.click(...to(111, 111));
  await page.keyboard.press('m');
  await page.mouse.click(...to(146, 96));
  await step(1);
  const op = current().state.document?.ops.at(-1);
  if (op?.op !== 'subdivide') throw new Error('Missing line');
  expect(op.a[0]).toBeCloseTo(0.015, 3);
  expect(op.b[0]).toBeCloseTo(0.146, 3);
  expect(current().info.imprints).toEqual([]);
});

test('sample an uncreased line, lift and put the same sheet back down', async ({ page }) => {
  const { step, current, to, drag } = await freeStudio(page);
  const original = current().mesh.positions;
  await page.keyboard.press('m');
  await page.locator('#refineLine').click();
  await drag(to(15, 53), to(146, 96));
  await step(1);
  const sampled = current().mesh.positions;
  expect(sampled.length).toBeGreaterThan(original.length);
  expect(current().info.imprints).toEqual([]);
  expect(current().state.document?.ops.at(-1)?.op).toBe('subdivide');
  await page.keyboard.press('h');
  await page.locator('#heightMenuButton').click();
  await page.locator('#carryHeight').fill('45');
  await page.locator('#carryApply').click();
  await step(2);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'carry', height: 0.045 });
  const lifted = current().mesh.positions;
  for (let i = 2; i < lifted.length; i += 3) expect(lifted[i]).toBeCloseTo(0.045, 6);
  await page.locator('#heightMenuButton').click();
  await page.locator('#carryTable').click();
  await step(3);
  expect(current().mesh.positions).toEqual(sampled);
  expect(current().info.scores).toEqual([]);
});

test('steer soft fingers through two steps and pinch a pair on the sheet', async ({ page }) => {
  const { step, current, to } = await freeStudio(page);
  await page.locator('#hold').click();
  for (const [i, u] of [70, 98, 164].entries()) {
    await page.mouse.click(...to(u, 105));
    await step(i + 1);
  }
  await page.locator('#together').check();
  await page.locator('#touch').selectOption('soft');
  async function lift(n: number) {
    const box = await page.locator(`[data-hand="${n}"]`).boundingBox();
    if (!box) throw new Error('Missing contact');
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 4, y - 3);
    await page.mouse.wheel(0, -320);
    await page.mouse.move(x + 5, y - 3);
    await page.mouse.up();
  }
  await lift(1);
  await page.locator('#addStep').click();
  await lift(3);
  expect(current().state.document?.cursor).toBe(3);
  await page.locator('#moveTogether').click();
  await step(4);
  const op = current().state.document?.ops.at(-1);
  if (op?.op !== 'move') throw new Error('Expected a simultaneous move');
  expect(op.touch).toBe('soft');
  expect(op.path).toHaveLength(2);
  await page.locator('#undo').click();
  await expect(page.locator('#count')).toHaveText('3 / 4');
  await page.locator('#recent').click();
  await page.locator('#previewFold').click();
  await expect(page.locator('#addStep')).toHaveText('Add step · 1');
  await page.locator('#moveTogether').click();
  await step(4);
  expect(current().state.document?.ops.at(-1)).toEqual(op);
  await page.locator('#together').check();
  await page.locator('#handAction').selectOption('pinch');
  await expect(page.locator('#pinch')).toBeDisabled();
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  await page.locator('#pinchGap').fill('0.5');
  await page.locator('#pinch').click();
  await step(5);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'pinch', gap: 0.0005 });
  expect(current().info.grips).toEqual([]);
  await page.locator('#undo').click();
  await expect.poll(() => current().info.grips?.length).toBe(3);
  await page.locator('#recent').click();
  await page.locator('#previewFold').click();
  await expect(page.locator('#pinch')).toBeEnabled();
  await expect(page.locator('#pinchGap')).toHaveValue('0.5');
  await page.locator('#together').uncheck();
  await page.locator('#touch').selectOption('soft');
  await page.locator('#lower').click();
  await step(5);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'seat',
    touch: 'soft',
    verified: true,
    transmit: true,
    rework: true,
  });
  expect(current().info.grips).toEqual([]);
});

test('press a point of free paper, cancel a brush pass and replay the local action', async ({
  page,
}) => {
  const { step, current, xy, actual, commands } = await freeStudio(page);
  await page.locator('#hold').click();
  await page.locator('#heightMenuButton').click();
  await page.locator('#carryHeight').fill('15');
  await page.locator('#carryApply').click();
  await step(1);
  const initial = current().mesh.positions;
  await page.locator('#brush').click();
  await expect(page.locator('#localPress')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#brushRadius')).toBeVisible();
  const [x, y] = xy(actual(100, 100));
  const sent = commands.length;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 23, y + 7);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(commands).toHaveLength(sent);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + 1);
  await page.mouse.up();
  await step(2);
  const op = current().state.document?.ops.at(-1);
  expect(op).toMatchObject({ op: 'dab', balanced: true, radius: 0.022 });
  if (op?.op !== 'dab') throw new Error('Missing local press');
  expect(op.path).toHaveLength(1);
  expect(op.path[0]?.[0]).toBeCloseTo(0.1, 2);
  expect(op.path[0]?.[1]).toBeCloseTo(0.1, 2);
  expect(actual(100, 100).z).toBeLessThan(0.014);
  const pressed = current().mesh.positions;
  await page.locator('#undo').click();
  await expect.poll(() => current().state.document?.cursor).toBe(1);
  expect(current().mesh.positions).toEqual(initial);
  await page.locator('#redo').click();
  await step(2);
  expect(current().mesh.positions).toEqual(pressed);
});

test('Pin can reach and release the rear layer under a front lock', async ({ page }) => {
  const { step, current, commands, drag, to } = await freeStudio(page);
  await drag(to(100, 199), to(100, 1));
  await step(1);
  await page.locator('#fullBend').click();
  await step(2);
  await page.locator('#pin').click();
  const [x, y] = to(71, 45);
  await page.mouse.click(x, y);
  await step(3);
  const first = current().info.anchors[0];
  if (!first) throw Error('Missing first pin');
  const inspect = async () => {
    await page.mouse.move(x, y);
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, 100);
    await expect(page.locator('#holdDepth')).toContainText('Layer 2 / 2 · Click to pin or release');
    await page.keyboard.up('Alt');
  };
  const count = commands.length;
  await inspect();
  await page.keyboard.press('Escape');
  await expect(page.locator('#holdDepth')).toBeHidden();
  await inspect();
  expect(commands).toHaveLength(count);
  await page.mouse.click(x, y);
  await step(4);
  const anchors = current().info.anchors;
  expect(anchors).toHaveLength(2);
  expect(anchors[0]).toEqual(first);
  if (!anchors[1]) throw Error('Missing rear point');
  expect(Math.abs(anchors[1].at[1] - first.at[1])).toBeGreaterThan(0.08);
  await inspect();
  await page.mouse.click(x, y);
  await step(5);
  expect(current().info.anchors).toEqual([first]);
  await page.mouse.click(x, y);
  await step(6);
  expect(current().info.anchors).toHaveLength(0);
});

test('Hold reaches a second layer directly under the first finger', async ({ page }) => {
  const { step, current, commands, drag, to } = await freeStudio(page);
  await drag(to(100, 199), to(100, 1));
  await step(1);
  await page.locator('#fullBend').click();
  await step(2);
  await page.keyboard.press('h');
  await page.mouse.click(...to(71, 45));
  await step(3);
  const first = current().info.grips?.[0];
  if (!first) throw Error('Missing first grip');
  const badge = page.locator('[data-hand="1"]');
  await expect(badge).toBeVisible();
  const box = await badge.boundingBox();
  if (!box) throw Error('Missing front badge');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const depth = page.locator('#holdDepth');
  const inspect = async () => {
    await page.mouse.move(x, y);
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, 100);
    await expect(depth).toContainText('Layer 2 / 2');
    await page.keyboard.up('Alt');
  };
  const before = commands.length;
  await inspect();
  await page.keyboard.press('Escape');
  await expect(depth).toBeHidden();
  await expect(page.locator('#hold')).toHaveAttribute('aria-pressed', 'true');
  await inspect();
  expect(commands).toHaveLength(before);
  await page.mouse.click(x + 1, y);
  await step(4);
  await expect(depth).toBeHidden();
  const hands = current().info.grips;
  expect(hands).toHaveLength(2);
  expect(hands?.[0]).toEqual(first);
  if (!hands?.[1]) throw Error('Missing rear grip');
  expect(Math.abs(hands[1][1] - first[1])).toBeGreaterThan(0.08);
  // The displaced rear badge is reachable at its contact only after
  // explicitly selecting its depth. The front hand remains untouched.
  await inspect();
  await page.mouse.click(x, y);
  await step(5);
  expect(current().info.grips).toEqual([first]);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -240);
  await page.keyboard.up('Alt');
  await page.mouse.move(x + 8, y);
  await page.mouse.up();
  await step(6);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'hold', interactive: true });
  expect(current().info.grips).toEqual([first]);
  await expect(depth).toBeHidden();
});

test('move one support without losing the other pin or the fingertip', async ({ page }) => {
  const { step, current, to } = await freeStudio(page);
  await page.locator('#pin').click();
  await page.mouse.click(...to(36, 85));
  await step(1);
  await page.mouse.click(...to(164, 90));
  await step(2);
  const other = current().info.anchors[1];
  await page.locator('#hold').click();
  await page.mouse.click(...to(199, 199));
  await step(3);
  const grips = current().info.grips;
  expect(grips).toHaveLength(1);
  const before = current().mesh.positions.slice();
  await page.locator('#pin').click();
  await expect(page.locator('#span')).toBeHidden();
  await page.mouse.click(...to(36, 85));
  await step(4);
  expect(current().info.grips).toEqual(grips);
  expect(current().info.anchors).toEqual([other]);
  expect(current().mesh.positions).toEqual(before);
  await expect(page.locator('#pin')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...to(55, 46));
  await step(5);
  expect(current().info.grips).toEqual(grips);
  expect(current().info.anchors).toHaveLength(2);
  expect(current().mesh.positions.slice(0, before.length)).toEqual(before);
  await page.locator('#undo').click();
  await expect(page.locator('#count')).toHaveText('4 / 5');
  expect(current().info.anchors).toEqual([other]);
  expect(current().info.grips).toEqual(grips);
});

test('a press inside a coarse triangle and a refinement stroke both preserve the fingers', async ({
  page,
}) => {
  const { step, current, to, drag, actual, xy } = await freeStudio(page);
  await page.keyboard.press('h');
  await page.mouse.click(...to(1, 1));
  await step(1);
  await page.mouse.click(...to(199, 1));
  await step(2);
  const pair = current().info.grips;
  expect(pair).toHaveLength(2);
  const old = current().mesh.positions.length;
  await page.locator('#brush').click();
  const radius = page.locator('#brushRadius');
  await radius.press('End');
  await expect(radius).toHaveValue('80');
  await radius.press('Home');
  await expect(radius).toHaveValue('4');
  await page.mouse.click(...to(116.67, 116.67));
  await step(3);
  expect(current().info.grips).toEqual(pair);
  expect(current().mesh.positions.length).toBeGreaterThan(old);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'dab',
    isotropic: true,
    radius: 0.004,
  });
  await page.keyboard.press('m');
  await expect(page.locator('#refineLine')).toBeVisible();
  await drag(to(54, 68), to(84, 94));
  await step(4);
  expect(current().info.grips).toEqual(pair);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'refine', isotropic: true });
  const previous = current().mesh.positions.slice();
  await page.locator('#refineLine').click();
  await drag(to(15, 53), to(146, 96));
  await step(5);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'subdivide', sites: true });
  expect(current().info.grips).toEqual(pair);
  expect(current().mesh.positions.length).toBeGreaterThan(previous.length);
  expect(current().mesh.positions.slice(0, previous.length)).toEqual(previous);
  await expect(page.locator('#refineLine')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('m');
  await expect(page.locator('#hold')).toHaveAttribute('aria-pressed', 'true');
  const first = actual(0, 0);
  const p = xy(actual(200, 0));
  await drag(p, [p[0] - 18, p[1] - 10]);
  await step(6);
  expect(current().info.grips).toEqual(pair);
  expect(actual(0, 0)).toEqual(first);
});

test('one absolute jump revisits a long history without replaying intermediate frames', async ({
  page,
}) => {
  const { step, count, current, commands } = await freeStudio(page);
  const ops = Array.from({ length: 36 }, () => ({ op: 'flip' }));
  await page.locator('#file').setInputFiles({
    name: 'reversible.origami.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 2, paper: 'square', ops, cursor: ops.length })),
  });
  await step(36);
  const end = current().mesh.positions;
  await page.locator('#recent').click();
  const range = page.locator('#historyPosition');
  await expect(range).toBeVisible();
  const n = commands.length;
  await range.press('Home');
  await expect(count).toHaveText('0 / 36');
  await expect.poll(() => current().state.document?.cursor).toBe(0);
  await page.locator('#nextStep').click();
  await expect.poll(() => current().state.document?.cursor).toBe(1);
  await page.locator('#history [data-step="4"]').click();
  await expect.poll(() => current().state.document?.cursor).toBe(4);
  await range.press('End');
  await step(36);
  expect(commands.slice(n)).toEqual(['seek', 'redo', 'seek', 'seek']);
  expect(current().mesh.positions).toEqual(end);
});

test('single-finger Steps cancel to direct dragging and Pinch requires two contacts', async ({
  page,
}) => {
  const { current, step, to, commands, drag } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  await el('hold').click();
  await expect(el('togetherRow')).toBeHidden();
  await page.mouse.click(...to(75, 90));
  await step(1);
  const first = current().info.grips;
  const badge = page.locator('[data-hand="1"]');
  await expect(badge).toBeVisible();
  const box = await badge.boundingBox();
  if (!box) throw Error('Missing grip');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const sent = commands.length;
  const path = page.getByRole('checkbox', { name: 'Path', exact: true });
  await path.check();
  await expect(el('handAction').locator('option')).toHaveText(['Steps', 'Arc']);
  await expect(el('lower')).toBeHidden();
  await expect(el('letGo')).toBeHidden();
  await drag([x, y], [x + 15, y - 8]);
  await el('addStep').click();
  await expect(el('addStep')).toHaveText('Add step · 1');
  await page.keyboard.press('Escape');
  await expect(path).not.toBeChecked();
  await expect(el('lower')).toBeVisible();
  await expect(el('letGo')).toBeVisible();
  expect(commands).toHaveLength(sent);
  expect(current().info.grips).toEqual(first);
  await drag([x, y], [x + 15, y - 8]);
  await step(2);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'hold', interactive: true });
  expect(current().info.grips).toEqual(first);
  await page.mouse.click(...to(141, 107));
  await step(3);
  await page.getByRole('checkbox', { name: 'Together', exact: true }).check();
  await el('handAction').selectOption('pinch');
  await expect(el('pinch')).toBeVisible();
  await el('undo').click();
  await expect(el('count')).toHaveText('2 / 3');
  await expect(path).not.toBeChecked();
  await path.check();
  await expect(el('handAction').locator('option')).toHaveText(['Steps', 'Arc']);
  await expect(el('addStep')).toHaveText('Add step');
  await expect(el('pinch')).toBeHidden();
});

test('single-finger Arc survives save, reload, history adjustment and press down', async ({
  page,
}) => {
  const { step, current, to } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  await el('hold').click();
  await page.mouse.click(...to(135, 100));
  await step(1);
  const hands = current().info.grips;
  const path = page.getByRole('checkbox', { name: 'Path', exact: true });
  await path.check();
  await el('touch').selectOption('soft');
  await el('handAction').selectOption('arc');
  const box = await page.locator('[data-hand="1"]').boundingBox();
  if (!box) throw new Error('Missing grip');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  async function aim(dx: number, wheel: number) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + 3);
    await page.mouse.wheel(0, wheel);
    await page.mouse.move(x + dx, y + 4);
    await page.mouse.up();
  }
  await aim(-8, -250);
  await page.getByRole('button', { name: 'Set waypoint' }).click();
  await aim(-20, -40);
  await page.keyboard.press('Enter');
  await step(2);
  const op = current().state.document?.ops.at(-1);
  if (op?.op !== 'move') throw new Error('Missing planned arc');
  expect(op.path).toHaveLength(10);
  expect(op.path.every((frame) => frame.length === 1)).toBe(true);
  expect(op.path[4]?.[0]?.[2]).toBeGreaterThan(0.006);
  expect(op.touch).toBe('soft');
  expect(current().info.grips).toEqual(hands);
  await expect(path).not.toBeChecked();
  await expect(el('lower')).toBeEnabled();
  const pending = page.waitForEvent('download');
  await el('save').click();
  const file = await (await pending).path();
  await el('touch').selectOption('firm');
  await path.check();
  await el('file').setInputFiles(file);
  await expect(path).not.toBeChecked();
  await expect(el('touch')).toHaveValue('soft');
  await el('undo').click();
  await expect(el('count')).toHaveText('1 / 2');
  await el('recent').click();
  await el('previewFold').click();
  await expect(path).toBeChecked();
  await expect(el('addStep')).toHaveText('Add step · 9');
  await el('moveTogether').click();
  await step(2);
  expect(current().state.document?.ops.at(-1)).toEqual(op);
  await el('lower').click();
  await step(3);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'seat',
    touch: 'soft',
    verified: true,
    transmit: true,
    rework: true,
  });
  expect(current().info.grips).toEqual([]);
});

test('Squeeze follows a chosen depth under the top sheet for the entire stroke', async ({
  page,
}) => {
  const strokes: { op: string; path: number[][] }[] = [];
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const { op } = JSON.parse(payload);
      if (op?.op === 'squeeze') strokes.push(op);
    }),
  );
  const { step, current, drag, to } = await freeStudio(page);
  await drag(to(100, 199), to(100, 1));
  await step(1);
  await page.locator('#fullBend').click();
  await step(2);
  await page.keyboard.press('h');
  await page.mouse.click(...to(71, 45));
  await step(3);
  const front = current().info.grips?.[0];
  if (!front) throw Error('Missing grip');
  await page.locator('#brush').click();
  await page.locator('#squeeze').check();
  const depth = page.locator('#holdDepth');
  await page.mouse.move(...to(100, 45));
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, 100);
  await expect(depth).toContainText('Layer 2 / 2');
  await page.keyboard.up('Alt');
  await drag(to(100, 45), to(127, 45));
  await expect(depth).toBeHidden();
  await expect.poll(() => strokes.length).toBe(1);
  // Flat material rejects pressure. The submitted stroke must still
  // traverse only the deeper material and must not stop at the first hit.
  const path = strokes[0]?.path ?? [];
  expect(path.length).toBeGreaterThan(4);
  expect(path.every((p) => Math.abs((p[1] ?? front[1]) - front[1]) > 0.08)).toBe(true);
  expect(current().state.document?.cursor).toBe(3);
});

test('Squeeze a raised bend without releasing the paper', async ({ page }) => {
  const { step, current, commands, xy, actual } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  const sheet = {
    version: 2,
    paper: 'square',
    cursor: 6,
    ops: [
      { op: 'carry', height: 0.06 },
      ...[
        [1 / 30, 0],
        [1 / 30, 0.2],
        [1 / 15, 0.1],
      ].map((at) => ({ op: 'anchor', at, panel: false })),
      { op: 'hold', at: [0.2, 0.1], path: [[0, 0, 0]], interactive: true },
      { op: 'move', path: [[[-0.045, 0, 0.077]], [[-0.13, 0, 0.055]]], touch: 'feather' },
    ],
  };
  await el('file').setInputFiles({
    name: 'raised.origami.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await step(6);
  const before = current();
  await el('brush').click();
  await el('squeeze').check();
  await expect(el('lower')).toBeHidden();
  await expect(el('keep')).toBeHidden();
  const sent = commands.length;
  const target = xy(actual(133, 0).lerp(actual(133, 33), 0.5));
  await page.mouse.move(...target);
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(commands).toHaveLength(sent);
  await page.mouse.click(...target);
  await step(7);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'squeeze',
    radius: 0.022,
    bounded: true,
  });
  expect(current().info.imprints.length).toBeGreaterThan(0);
  expect(current().info.grips).toEqual(before.info.grips);
  expect(current().info.anchors).toEqual(before.info.anchors);
  await expect(el('squeeze')).toBeChecked();
  await el('undo').click();
  await expect(el('count')).toHaveText('6 / 7');
  expect(current().mesh.positions).toEqual(before.mesh.positions);
  expect(current().info.imprints).toEqual([]);
});

test('Press stack cancels without releasing and commits one reversible pass with the pin intact', async ({
  page,
}) => {
  const { step, current, to, commands, drag } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  await el('brush').click();
  await expect(el('stackRow')).toBeHidden();
  await el('pin').click();
  await page.mouse.click(...to(35, 100));
  await step(1);
  const pins = current().info.anchors;
  await el('hold').click();
  await page.mouse.move(...to(100, 100));
  await page.mouse.down();
  await page.mouse.wheel(0, -75);
  await page.mouse.move(...to(103, 100));
  await page.mouse.up();
  await step(2);
  const grips = current().info.grips;
  expect(grips).toHaveLength(1);
  const before = current().mesh.positions;
  const sent = commands.length;
  await el('brush').click();
  await expect(el('pressStack')).not.toBeChecked();
  await el('pressStack').check();
  await expect(el('lower')).toBeHidden();
  await expect(el('touch')).toBeHidden();
  await expect(el('letGo')).toBeHidden();
  for (const cancel of ['Escape', 'blur']) {
    await page.mouse.move(...to(88, 100));
    await page.mouse.down();
    await page.mouse.move(...to(111, 100));
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    expect(commands).toHaveLength(sent);
    expect(current().info.grips).toEqual(grips);
    await expect(el('pressStack')).toBeChecked();
  }
  await el('keep').check();
  await drag(to(88, 100), to(111, 100));
  await step(3);
  expect(current().state.document?.ops.at(-1)).toMatchObject({ op: 'iron', keep: true });
  expect(current().info.anchors).toEqual(pins);
  expect(current().info.grips).toEqual(grips);
  await expect(el('pressStack')).toBeChecked();
  await expect(el('keep')).toBeChecked();
  await el('keep').uncheck();
  await drag(to(88, 100), to(111, 100));
  await step(4);
  const op = current().state.document?.ops.at(-1);
  if (op?.op !== 'iron') throw Error('Missing stack press');
  expect(op.path.length).toBeGreaterThan(1);
  expect(op.radius).toBe(0.022);
  expect(current().info.anchors).toEqual(pins);
  expect(current().info.grips).toEqual([]);
  await el('undo').click();
  await expect(el('count')).toHaveText('3 / 4');
  expect(current().info.grips).toEqual(grips);
  await el('undo').click();
  await expect(el('count')).toHaveText('2 / 4');
  await expect(el('hold')).toHaveAttribute('aria-pressed', 'true');
  expect(current().info.grips).toEqual(grips);
  expect(current().info.anchors).toEqual(pins);
  expect(current().mesh.positions).toEqual(before);
});

test('one pinned arc samples a free oblique bend without setting a crease', async ({ page }) => {
  const { step, current } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing paper view');
  const scale = Math.min(0.76 * box.width, 0.8 * box.height, box.height - 140) / 200;
  const at = (a: number, b: number) =>
    [
      box.x + box.width / 2 + (a - 100) * scale,
      box.y + box.height / 2 + (100 - b) * scale,
    ] as const;
  await el('view-orientation').click();
  await el('view-front').click();
  await el('pin').click();
  await page.mouse.click(...at(190, 190));
  await step(1);
  await el('hold').click();
  await page.mouse.click(...at(0.45, 0.45));
  await step(2);
  const before = current();
  await el('together').check();
  await el('handAction').selectOption('arc');
  await el('touch').selectOption('feather');
  const hand = await page.locator('[data-hand="1"]').boundingBox();
  if (!hand) throw new Error('Missing hand');
  const x = Math.round(hand.x + hand.width / 2),
    y = Math.round(hand.y + hand.height / 2);
  for (const t of [0.5, 1]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 160 * t * scale, y - 80 * t * scale, { steps: 4 });
    if (t === 0.5) await page.mouse.wheel(0, -89 * 25);
    await page.mouse.up();
    if (t === 0.5) await el('addStep').click();
  }
  await el('moveTogether').click();
  await step(3);
  const moved = current();
  expect(moved.state.document?.ops.at(-1)).toMatchObject({
    op: 'move',
    swept: true,
    glide: true,
    forceOnly: true,
    narrow: true,
    adaptive: true,
    steady: true,
  });
  expect(moved.info.imprints).toEqual([]);
  expect(moved.info.anchors).toEqual(before.info.anchors);
  expect(moved.mesh.uvs.length).toBeGreaterThan(before.mesh.uvs.length);
  await el('undo').click();
  await expect(el('count')).toHaveText('2 / 3');
  expect(current().mesh.uvs).toEqual(before.mesh.uvs);
  await el('redo').click();
  await step(3);
  expect(current().mesh.positions).toEqual(moved.mesh.positions);
});

test('aim at a pin from Hold and press the resulting free bend without drawing a crease', async ({
  page,
}) => {
  const { step, current, to, actual } = await freeStudio(page);
  const el = (id: string) => page.locator(`#${id}`);
  await el('pin').click();
  await page.mouse.click(...to(199.8, 70));
  await step(1);
  const pins = current().info.anchors;
  await el('hold').click();
  await page.mouse.click(...to(0.3, 0.3));
  await step(2);
  await page.mouse.click(...to(199.8, 70));
  await expect(el('handAction')).toHaveValue('arc');
  await expect(el('addStep')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(el('together')).not.toBeChecked();
  expect(current().state.document?.cursor).toBe(2);
  await page.mouse.click(...to(199.8, 70));
  await page.keyboard.press('Enter');
  await step(3);
  expect(current().state.document?.ops.at(-1)).toMatchObject({
    op: 'move',
    forceOnly: true,
    narrow: true,
    adaptive: true,
  });
  expect(current().info.imprints).toEqual([]);
  expect(current().info.anchors).toEqual(pins);
  expect(actual(0, 0).distanceTo(actual(200, 70))).toBeLessThan(0.012);
  await el('lower').click();
  await step(4);
  expect(current().info.anchors).toEqual(pins);
  expect(current().info.grips).toEqual([]);
  expect(current().info.imprints.length).toBeGreaterThan(5);
  expect(current().state.residual).toBeLessThan(1e-4);
  expect(actual(0, 0).distanceTo(actual(200, 70))).toBeLessThan(0.006);
  await el('undo').click();
  await expect(el('count')).toHaveText('3 / 4');
  expect(current().info.imprints).toEqual([]);
  expect(current().info.grips).toHaveLength(1);
});
