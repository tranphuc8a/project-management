import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { registerProjectRoutes } from "../../src/projects/routes.js";

describe("Projects API", () => {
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

  it("creates, reads, updates, and deletes a project", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: { name: "my-api", description: "a service" },
    });
    expect(create.statusCode).toBe(201);
    const project = create.json();
    expect(project.name).toBe("my-api");

    const get = await app.inject({ method: "GET", url: `/api/projects/${project.id}` });
    expect(get.json().description).toBe("a service");

    const update = await app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}`,
      payload: { defaultPort: 8080 },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ name: "my-api", defaultPort: 8080 });

    const del = await app.inject({ method: "DELETE", url: `/api/projects/${project.id}` });
    expect(del.statusCode).toBe(204);

    const getAfterDelete = await app.inject({ method: "GET", url: `/api/projects/${project.id}` });
    expect(getAfterDelete.statusCode).toBe(404);
  });

  it("returns 409 on a duplicate project name", async () => {
    await app.inject({ method: "POST", url: "/api/projects", payload: { name: "dup" } });
    const second = await app.inject({ method: "POST", url: "/api/projects", payload: { name: "dup" } });
    expect(second.statusCode).toBe(409);
  });

  it("returns 404 for a missing project id", async () => {
    const response = await app.inject({ method: "GET", url: "/api/projects/9999" });
    expect(response.statusCode).toBe(404);
  });

  it("lists all projects", async () => {
    await app.inject({ method: "POST", url: "/api/projects", payload: { name: "proj-a" } });
    await app.inject({ method: "POST", url: "/api/projects", payload: { name: "proj-b" } });
    const list = await app.inject({ method: "GET", url: "/api/projects" });
    expect(list.json()).toHaveLength(2);
  });
});
