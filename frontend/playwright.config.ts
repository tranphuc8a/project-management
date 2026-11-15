import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

// The tests run against their own backend and frontend — separate ports and a
// separate data folder — so they never touch a developer's running dev servers,
// real projects, or saved settings (such as a resized bottom panel), and those
// never change what the tests see.
const BACKEND_PORT = 4327;
const FRONTEND_PORT = 5183;
const DATA_DIR = path.join(os.tmpdir(), "dwp-e2e-data");

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
  },
  webServer: [
    {
      command: "npm run dev",
      cwd: "../backend",
      url: `http://127.0.0.1:${BACKEND_PORT}/api/system/info`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        PORT: String(BACKEND_PORT),
        DWP_DATA_DIR: DATA_DIR,
        ALLOWED_ORIGINS: `http://127.0.0.1:${FRONTEND_PORT},http://localhost:${FRONTEND_PORT}`,
      },
    },
    {
      command: "npm run dev",
      url: `http://127.0.0.1:${FRONTEND_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        DWP_FRONTEND_PORT: String(FRONTEND_PORT),
        DWP_BACKEND_PORT: String(BACKEND_PORT),
      },
    },
  ],
});
