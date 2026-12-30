import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:18765';
const chrome = process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app');
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 45000,
  expect: { timeout: 15000 },
  webServer: {
    command: `julia --project=.. -e 'using OrigamiSim; serve(;port=18765, static_dir=abspath(get(ENV, "ORIGAMI_WEB_DIST", "dist")))'`,
    url: baseURL,
    timeout: 120000,
  },
  use: {
    baseURL,
    viewport: { width: 1280, height: 800 },
    ...(chrome ? { channel: 'chrome' } : {}),
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
});
