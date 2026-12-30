import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { Plane, Vector3 } from 'three';
import { HEIGHT, nearestVertex, WIDTH } from '../src/geometry';
import { decodeMesh, type FrameState, type Mesh } from '../src/protocol';

interface Response {
  command: string;
  state: FrameState;
  mesh: Mesh;
}

// Observe the real transport. A moving grab marker alone does not imply a deformed sheet.
async function studio(page: Page) {
  const frames: Response[] = [];
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws') return;
    const commands = new Map<number, string>();
    let state: FrameState | undefined;
    socket.on('framesent', ({ payload }) => {
      const { id, type } = JSON.parse(payload.toString());
      commands.set(id, type);
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') {
        const event = JSON.parse(payload);
        if (event.type === 'state') state = event;
        return;
      }
      const mesh = decodeMesh(new Uint8Array(payload).buffer);
      if (!state || state.id !== mesh.id) throw new Error('Unpaired mesh response');
      frames.push({ command: commands.get(mesh.id) ?? 'initial', state, mesh });
      state = undefined;
    });
  });
  await page.goto('/');
  await expect(page.locator('#count')).toHaveText('2 / 2');
  await expect(page.locator('#number')).toHaveValue('35');
  await expect(page.locator('#bend')).toHaveAttribute('aria-pressed', 'true');
  return frames;
}

function latest(frames: Response[]) {
  const frame = frames.at(-1);
  if (!frame) throw new Error('Expected a Julia mesh');
  return frame;
}

// A rigid tilt changes Z but all points would still lie on the plane of three corners.
function warp(mesh: Mesh) {
  const corner = (u: number, v: number) =>
    new Vector3().fromArray(mesh.positions, 3 * nearestVertex(mesh.uvs, [u, v]));
  const plane = new Plane().setFromCoplanarPoints(
    corner(0, 0),
    corner(WIDTH, 0),
    corner(0, HEIGHT),
  );
  let distance = 0;
  const p = new Vector3();
  for (let i = 0; i < mesh.positions.length; i += 3) {
    distance = Math.max(distance, Math.abs(plane.distanceToPoint(p.fromArray(mesh.positions, i))));
  }
  return distance;
}

async function lift(page: Page, frames: Response[]) {
  // The viewport centre lies on the stationary panel of the 35° sample and on the flat sheet.
  await page.locator('canvas').hover();
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  await page.mouse.down();
  for (const offset of [30, 60, 90]) {
    const before = frames.length;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - offset);
    await expect.poll(() => frames.length).toBeGreaterThan(before);
    expect(latest(frames).command).toBe('bend');
    expect(latest(frames).state.preview).toBe(true);
  }
}

async function relaxed(frames: Response[], original: Mesh) {
  await expect
    .poll(() => {
      const frame = latest(frames);
      return frame.command === 'relax' && !frame.state.preview;
    })
    .toBe(true);
  const motion = frames.filter((f) => f.command === 'relax' && f.state.preview);
  expect(motion.length).toBeGreaterThan(1);
  expect(latest(motion).mesh.positions).not.toEqual(motion[0]?.mesh.positions);
  expect(latest(frames).mesh.positions).toEqual(original.positions);
}

test('a temporary bend curves the flat sheet and springs back without editing history', async ({
  page,
}) => {
  const frames = await studio(page);
  const wire = page.locator('#wire');
  const initial = await wire.getAttribute('aria-pressed');
  await wire.click();
  await expect(wire).toHaveAttribute('aria-pressed', String(initial !== 'true'));
  await wire.click();
  await expect(wire).toHaveAttribute('aria-pressed', String(initial === 'true'));
  await page.locator('#clear').click();
  await expect(page.locator('#count')).toHaveText('3 / 3');
  const flat = latest(frames);
  expect(flat.state.crease).toBeNull();
  expect(warp(flat.mesh)).toBeLessThan(1e-7);
  await lift(page, frames);
  expect(warp(latest(frames).mesh)).toBeGreaterThan(1e-4);
  await page.mouse.up();
  await relaxed(frames, flat.mesh);
  expect(latest(frames).state.document).toEqual(flat.state.document);
  await expect(page.locator('#count')).toHaveText('3 / 3');
});

test('a held bend survives a fresh session, animated release, undo and redo', async ({ page }) => {
  const frames = await studio(page);
  const count = page.locator('#count');
  const original = latest(frames).mesh;
  await page.locator('#hold').click();
  await expect(page.locator('#hold')).toHaveAttribute('aria-pressed', 'true');
  await lift(page, frames);
  await page.mouse.up();
  await expect(count).toHaveText('3 / 3');
  const held = latest(frames);
  expect(held.mesh.positions).not.toEqual(original.positions);
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  const path = await (await download).path();
  const doc = JSON.parse(await readFile(path, 'utf8'));
  expect(doc.ops.at(-1).op).toBe('bend');
  expect(doc.ops.at(-1).path.length).toBeGreaterThan(1);
  await page.reload();
  await expect(count).toHaveText('2 / 2');
  await page.locator('#file').setInputFiles(path);
  await expect(count).toHaveText('3 / 3');
  expect(latest(frames).mesh.positions).toEqual(held.mesh.positions);
  await page.locator('#release').click();
  await relaxed(frames, original);
  await expect(count).toHaveText('4 / 4');
  expect(latest(frames).state.document?.ops.at(-1)).toEqual({ op: 'release' });
  await page.locator('#undo').click();
  await expect(count).toHaveText('3 / 4');
  expect(latest(frames).mesh.positions).toEqual(held.mesh.positions);
  await page.locator('#redo').click();
  await expect(count).toHaveText('4 / 4');
  expect(latest(frames).mesh.positions).toEqual(original.positions);
});
