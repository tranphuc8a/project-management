import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { registerProjectRoutes } from "../../src/projects/routes.js";

const __filename = fileURLToPath(import.meta.url);

describe("POST /api/import/detect", () => {
  let app: FastifyInstance;
  let db: DatabaseSync;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    app = Fastify();
    registerProjectRoutes(app, new ProjectRepository(db));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it("returns 400 for a nonexistent path", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/import/detect",
      payload: { directoryPath: "C:\\definitely\\does\\not\\exist\\anywhere" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatch(/does not exist/i);
  });

  it("returns 400 when the path is a file, not a directory", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/import/detect",
      payload: { directoryPath: __filename },
    });
    expect(response.statusCode).toBe(400);
  });
});
