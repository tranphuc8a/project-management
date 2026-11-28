import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// E2E runs against an isolated API + Vite pair so tests never touch the developer's real data.
const webPort = Number(process.env.DWP_WEB_PORT ?? 5186);
const apiPort = Number(process.env.DWP_PORT ?? 7806);
const baseURL = `http://127.0.0.1:${webPort}`;
const channel = process.env.PLAYWRIGHT_CHANNEL === 'chrome' ? 'chrome' : undefined;
// Created once in the launcher process; Playwright workers inherit it through the environment.
process.env.DWP_E2E_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'dwp-e2e-data-'));
const serverEnv = {
  DWP_PORT: String(apiPort),
  DWP_WEB_PORT: String(webPort),
  DWP_DATA_DIR: process.env.DWP_E2E_DATA_DIR,
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  // One shared API + database: specs (e.g. config restore) must never overlap.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...(channel ? { channel } : {}),
    baseURL,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npx tsx apps/server/src/main.ts',
      cwd: join(import.meta.dirname, '..', '..'),
      url: `http://127.0.0.1:${apiPort}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: serverEnv,
    },
    {
      // DWP_E2E_PREVIEW=1 serves the production bundle (run `npm run build -w @dwp/web` first);
      // performance.spec.ts asserts SC-008 against it.
      command: process.env.DWP_E2E_PREVIEW
        ? `npx vite preview --host 127.0.0.1 --port ${webPort} --strictPort`
        : `npm run dev --workspace @dwp/web -- --port ${webPort}`,
      cwd: process.env.DWP_E2E_PREVIEW
        ? import.meta.dirname
        : join(import.meta.dirname, '..', '..'),
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: serverEnv,
    },
  ],
});
