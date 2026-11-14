import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { ConfigRepository } from "../../src/config/repository.js";
import { registerConfigRoutes } from "../../src/api/config.js";

function buildApp(dir: string): { app: FastifyInstance; ready: Promise<void> } {
  const app = Fastify();
  const repository = new ConfigRepository({ resolveConfigDir: () => dir });
  registerConfigRoutes(app, repository);
  // Mirrors src/server.ts: the repository's SQLite handle is released when the
  // app closes, so a test's app.close() never leaves a locked file behind
  // (Windows refuses to delete a directory containing an open-handle file).
  app.addHook("onClose", async () => repository.close());
  return { app, ready: app.ready() };
}

describe("GET/PUT /api/config", () => {
  let app: FastifyInstance;
  let dir: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-config-api-"));
    const built = buildApp(dir);
    app = built.app;
    await built.ready;
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("creates and returns the default row on an empty database", async () => {
    const response = await app.inject({ method: "GET", url: "/api/config" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ sidebarCollapsed: false, bottomPanelSize: 240 });
  });

  it("rejects a negative bottomPanelSize with 400", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/api/config",
      payload: { bottomPanelSize: -5 },
    });
    expect(response.statusCode).toBe(400);
  });

  it("round-trips sidebarCollapsed and bottomPanelSize across 5 simulated restarts", async () => {
    for (let cycle = 0; cycle < 5; cycle++) {
      const put = await app.inject({
        method: "PUT",
        url: "/api/config",
        payload: { sidebarCollapsed: cycle % 2 === 0, bottomPanelSize: 200 + cycle },
      });
      expect(put.statusCode).toBe(200);

      // Simulate a backend restart: fresh Fastify + repository instance against the same db dir.
      await app.close();
      const built = buildApp(dir);
      app = built.app;
      await built.ready;

      const get = await app.inject({ method: "GET", url: "/api/config" });
      expect(get.json()).toMatchObject({
        sidebarCollapsed: cycle % 2 === 0,
        bottomPanelSize: 200 + cycle,
      });
    }
  });
});
