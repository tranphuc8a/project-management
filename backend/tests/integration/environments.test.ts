import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { registerProjectRoutes } from "../../src/projects/routes.js";
import { EnvironmentRepository } from "../../src/environments/repository.js";
import { registerEnvironmentRoutes } from "../../src/environments/routes.js";

describe("Environment profiles & variables API", () => {
  let app: FastifyInstance;
  let db: DatabaseSync;
  let projectId: number;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    app = Fastify();
    const projectRepository = new ProjectRepository(db);
    registerProjectRoutes(app, projectRepository);
    registerEnvironmentRoutes(app, new EnvironmentRepository(db), projectRepository);
    await app.ready();

    const project = await app.inject({ method: "POST", url: "/api/projects", payload: { name: "env-test" } });
    projectId = project.json().id;
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it("creates and lists profiles", async () => {
    await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Development", kind: "development" },
    });
    const list = await app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/environment/profiles`,
    });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0]).toMatchObject({ name: "Development", isActive: false });
  });

  it("masks secret variables by default, unmasks with reveal=true, and exports unmasked", async () => {
    const profileRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Development", kind: "development" },
    });
    const profileId = profileRes.json().id;

    await app.inject({
      method: "PUT",
      url: `/api/environment/profiles/${profileId}/variables`,
      payload: [{ key: "DB_PASSWORD", value: "s3cret", isRequired: false, isSecret: true }],
    });

    const masked = await app.inject({
      method: "GET",
      url: `/api/environment/profiles/${profileId}/variables`,
    });
    expect(masked.json()[0].value).toBe("••••••••");

    const revealed = await app.inject({
      method: "GET",
      url: `/api/environment/profiles/${profileId}/variables?reveal=true`,
    });
    expect(revealed.json()[0].value).toBe("s3cret");

    const exported = await app.inject({
      method: "GET",
      url: `/api/environment/profiles/${profileId}/variables/export`,
    });
    expect(exported.body).toContain("DB_PASSWORD=s3cret");
  });

  it("clears the project's active pointer when the active profile is deleted", async () => {
    const profileRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Development", kind: "development" },
    });
    const profileId = profileRes.json().id;

    await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/active`,
      payload: { profileId },
    });

    const del = await app.inject({
      method: "DELETE",
      url: `/api/environment/profiles/${profileId}`,
    });
    expect(del.json()).toMatchObject({ deleted: true, wasActive: true });

    const project = await app.inject({ method: "GET", url: `/api/projects/${projectId}` });
    expect(project.json().defaultEnvironmentProfileId).toBeNull();
  });

  it("leaves every profile's variables unchanged across 5 active-profile switches", async () => {
    const devRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Development", kind: "development" },
    });
    const prodRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Production", kind: "production" },
    });
    const devId = devRes.json().id;
    const prodId = prodRes.json().id;

    await app.inject({
      method: "PUT",
      url: `/api/environment/profiles/${devId}/variables`,
      payload: [{ key: "ENV", value: "dev", isRequired: false, isSecret: false }],
    });
    await app.inject({
      method: "PUT",
      url: `/api/environment/profiles/${prodId}/variables`,
      payload: [{ key: "ENV", value: "prod", isRequired: false, isSecret: false }],
    });

    for (let i = 0; i < 5; i++) {
      const target = i % 2 === 0 ? devId : prodId;
      await app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/environment/active`,
        payload: { profileId: target },
      });

      const devVars = await app.inject({
        method: "GET",
        url: `/api/environment/profiles/${devId}/variables`,
      });
      const prodVars = await app.inject({
        method: "GET",
        url: `/api/environment/profiles/${prodId}/variables`,
      });
      expect(devVars.json()).toEqual([
        { key: "ENV", value: "dev", isRequired: false, isSecret: false },
      ]);
      expect(prodVars.json()).toEqual([
        { key: "ENV", value: "prod", isRequired: false, isSecret: false },
      ]);
    }
  });

  it("reports .env import conflicts without writing anything", async () => {
    const profileRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/environment/profiles`,
      payload: { name: "Development", kind: "development" },
    });
    const profileId = profileRes.json().id;

    await app.inject({
      method: "PUT",
      url: `/api/environment/profiles/${profileId}/variables`,
      payload: [{ key: "API_URL", value: "http://localhost:3000", isRequired: false, isSecret: false }],
    });

    const importRes = await app.inject({
      method: "POST",
      url: `/api/environment/profiles/${profileId}/variables/import`,
      payload: { dotenvText: "API_URL=http://localhost:4000\nNEW_KEY=hello" },
    });
    expect(importRes.json()).toEqual({
      conflicts: [{ key: "API_URL", existingValue: "http://localhost:3000", incomingValue: "http://localhost:4000" }],
      additions: [{ key: "NEW_KEY", value: "hello" }],
    });

    const stillOriginal = await app.inject({
      method: "GET",
      url: `/api/environment/profiles/${profileId}/variables`,
    });
    expect(stillOriginal.json()).toEqual([
      { key: "API_URL", value: "http://localhost:3000", isRequired: false, isSecret: false },
    ]);
  });
});
