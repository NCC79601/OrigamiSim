import { expect, type Page, test } from '@playwright/test';
import type { FoldDocument } from '../src/protocol';

const initialTilt = 0.43;
const drag = 380;

async function orbitBelow(page: Page) {
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('Missing viewport');
  const x = box.x + box.width * 0.12;
  const y = box.y + (box.height + drag) / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - drag, { steps: 8 });
  await page.mouse.up();
}

// Sample the composited image so depth testing, materials and any grid overlay all contribute.
async function sample(page: Page, tilt: number) {
  const png = await page.locator('canvas').screenshot({ scale: 'css' });
  return page.evaluate(
    async ({ base64, tilt }) => {
      const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const { width: w, height: h } = image;
      const surface = document.createElement('canvas');
      surface.width = w;
      surface.height = h;
      const ctx = surface.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Missing 2D canvas');
      ctx.drawImage(image, 0, 0);
      image.close();

      const scale = Math.min((0.8 * h) / 0.297, (0.76 * w) / 0.21);
      const c = Math.cos(0.105),
        s = Math.sin(0.105);
      // Project points on the stationary panel. The same rays also hit the folded
      // flap in the overlap region. A patch median suppresses grain and grid lines.
      const blue = (u: number, v: number) => {
        const x = Math.round(w / 2 + scale * (c * (u - 0.105) + s * (v - 0.1485)));
        const y = Math.round(h / 2 - scale * Math.cos(tilt) * (c * (v - 0.1485) - s * (u - 0.105)));
        const pixels = ctx.getImageData(x - 5, y - 5, 11, 11).data;
        const excess: number[] = [];
        for (let i = 0; i < pixels.length; i += 4)
          excess.push((pixels[i + 2] ?? 0) - (pixels[i] ?? 0));
        return excess.sort((a, b) => a - b)[60] ?? Number.NaN;
      };
      // A crease at 180 mm leaves roughly 63 mm of the stationary panel exposed.
      return [0.045, 0.105, 0.165].map((u) => ({
        exposed: blue(u, 0.032),
        overlap: blue(u, 0.115),
      }));
    },
    { base64: png.toString('base64'), tilt },
  );
}

for (const degrees of [175, -175]) {
  test(`occlusion at ${degrees}° follows the camera with and without mesh lines`, async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#count')).toHaveText('2 / 2');
    const document: FoldDocument = {
      version: 1,
      paper: 'a4',
      cursor: 1,
      ops: [{ op: 'crease', a: [0, 0.18], b: [0.21, 0.18], angle: degrees * (Math.PI / 180) }],
    };
    await page.locator('#file').setInputFiles({
      name: 'horizontal.origami.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(document)),
    });
    await expect(page.locator('#number')).toHaveValue(String(degrees));

    for (const below of [false, true]) {
      if (below) await orbitBelow(page);
      const tilt = initialTilt + (below ? 0.006 * drag : 0);
      for (const wire of [false, true]) {
        const toggle = page.locator('#wire');
        if ((await toggle.getAttribute('aria-pressed')) !== String(wire)) await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', String(wire));
        // The exposed strip changes from white to blue below the sheet.
        // The overlap changes which panel is visible, but keeps its face colour.
        for (const { exposed, overlap } of await sample(page, tilt)) {
          if (below) expect(exposed).toBeGreaterThan(40);
          else expect(exposed).toBeLessThan(20);
          const movingPanelVisible = below ? degrees < 0 : degrees > 0;
          if (movingPanelVisible) {
            expect(below ? exposed - overlap : overlap - exposed).toBeGreaterThan(25);
          } else {
            expect(Math.abs(exposed - overlap)).toBeLessThan(15);
          }
        }
      }
    }
  });
}
