import { defineConfig } from '@playwright/test';

const webPort = Number(process.env.DWP_WEB_PORT ?? 5180);
const baseURL = `http://127.0.0.1:${webPort}`;
const channel = process.env.PLAYWRIGHT_CHANNEL === 'chrome' ? 'chrome' : undefined;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...(channel ? { channel } : {}),
    baseURL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev --workspace @dwp/web -- --port ${webPort}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
