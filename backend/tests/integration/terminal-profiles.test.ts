import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { registerProjectRoutes } from "../../src/projects/routes.js";
import { TerminalProfileRepository } from "../../src/terminal-profiles/repository.js";
import { registerTerminalProfileRoutes } from "../../src/terminal-profiles/routes.js";
import type { HostAdapters, TerminalShellId } from "../../src/host/types.js";

function stubHost(available: Set<TerminalShellId>): HostAdapters {
  return {
    shell: {
      detectPlatform: () => "windows",
      isShellAvailable: (shell: TerminalShellId) => available.has(shell),
    },
    fs: { resolveConfigDir: () => "" },
    process: { capability: "process-exec-inspect-terminate" },
    pty: { capability: "pty-session" },
    ports: { capability: "port-inspection" },
  };
}

describe("Terminal Profiles API", () => {
  let app: FastifyInstance;
  let db: DatabaseSync;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    app = Fastify();
    registerProjectRoutes(app, new ProjectRepository(db));
    registerTerminalProfileRoutes(
      app,
      new TerminalProfileRepository(db),
      stubHost(new Set(["powershell"])),
    );
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it("creates, reads, updates, and deletes a terminal profile", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/terminal-profiles",
      payload: { name: "Default", shell: "powershell", arguments: [], envVars: {} },
    });
    expect(create.statusCode).toBe(201);
    const id = create.json().id;

    const update = await app.inject({
      method: "PUT",
      url: `/api/terminal-profiles/${id}`,
      payload: { theme: "dark" },
    });
    expect(update.json().theme).toBe("dark");

    const del = await app.inject({ method: "DELETE", url: `/api/terminal-profiles/${id}` });
    expect(del.statusCode).toBe(204);
  });

  it("reports shellAvailable true for an available shell and false for an unavailable one", async () => {
    const available = await app.inject({
      method: "POST",
      url: "/api/terminal-profiles",
      payload: { name: "Available", shell: "powershell", arguments: [], envVars: {} },
    });
    const unavailable = await app.inject({
      method: "POST",
      url: "/api/terminal-profiles",
      payload: { name: "Unavailable", shell: "zsh", arguments: [], envVars: {} },
    });
    expect(available.json().shellAvailable).toBe(true);
    expect(unavailable.json().shellAvailable).toBe(false);
  });

  it("deletes the terminal profile when its associated project is deleted", async () => {
    const project = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: { name: "proj-with-terminal" },
    });
    const projectId = project.json().id;

    const profile = await app.inject({
      method: "POST",
      url: "/api/terminal-profiles",
      payload: { name: "Project shell", shell: "powershell", arguments: [], envVars: {}, projectId },
    });
    const profileId = profile.json().id;

    await app.inject({ method: "DELETE", url: `/api/projects/${projectId}` });

    const get = await app.inject({ method: "GET", url: `/api/terminal-profiles/${profileId}` });
    expect(get.statusCode).toBe(404);
  });
});
