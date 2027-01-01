import { expect, test } from '@playwright/test';
import { Vector3 } from 'three';
import { PaperCamera } from '../src/camera';
import type { Delta } from '../src/protocol';

test('a refused arc can be reshaped and retried without picking up the fingers again', async ({
  page,
}) => {
  const attempts: Delta[][][] = [];
  await page.routeWebSocket('**/ws', (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((payload) => {
      const command = typeof payload === 'string' ? JSON.parse(payload) : null;
      if (command?.type === 'commit' && command.op.op === 'move') {
        attempts.push(command.op.path);
        // Omit a grip in transit once. The real server rejects it deterministically
        // without relying on a particular material strength or mesh resolution.
        if (attempts.length === 1) {
          command.op.path = command.op.path.map((frame: Delta[]) => frame.slice(0, 1));
          server.send(JSON.stringify(command));
          return;
        }
      }
      server.send(payload);
    });
  });
  await page.goto('/');
  const count = page.locator('#count');
  await expect(count).toHaveText('0 / 0');
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
  camera.resize(box.width, box.height);
  await page.locator('#hold').click();
  for (const [i, u] of [0.055, 0.15].entries()) {
    const p = new Vector3(u, 0.1, 0).project(camera);
    await page.mouse.click(
      box.x + ((1 + p.x) * box.width) / 2,
      box.y + ((1 - p.y) * box.height) / 2,
    );
    await expect(count).toHaveText(`${i + 1} / ${i + 1}`);
  }
  await page.locator('#together').check();
  await page.locator('#handAction').selectOption('arc');
  const badge = await page.locator('[data-hand="2"]').boundingBox();
  if (!badge) throw new Error('Missing second fingertip');
  const x = badge.x + badge.width / 2,
    y = badge.y + badge.height / 2;
  async function drag(a: number, b: number, dx: number, dy: number, wheel = 0) {
    await page.mouse.move(x + a, y + b);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    if (wheel) await page.mouse.wheel(0, wheel);
    await page.mouse.up();
  }
  await drag(0, 0, -22, -24, -250);
  await page.locator('#addStep').click();
  await drag(0, 0, -62, 10);
  await page.locator('#moveTogether').click();
  await expect(page.locator('#toast')).toContainText('one target for each held point');
  await expect(count).toHaveText('2 / 2');
  await expect(page.locator('#addStep')).toHaveText('Waypoint set');
  await drag(-22, -24, -28, -11);
  await drag(-62, 10, -46, 3);
  await page.locator('#moveTogether').click();
  await expect(count).toHaveText('3 / 3');
  expect(attempts).toHaveLength(2);
  const [failed, accepted] = attempts;
  expect(accepted).toHaveLength(10);
  expect(accepted?.[4]?.[1]).not.toEqual(failed?.[4]?.[1]);
  expect(accepted?.[9]?.[1]).not.toEqual(failed?.[9]?.[1]);
  expect(accepted?.every((f) => f[0]?.every((v) => v === 0))).toBe(true);
  await expect(page.locator('#addStep')).toHaveText('Set waypoint');
  await page.locator('#undo').click();
  await expect(count).toHaveText('2 / 3');
  await page.locator('#moveTogether').click();
  await expect(page.locator('#toast')).toContainText('Set one waypoint');
  expect(attempts).toHaveLength(2);
});
