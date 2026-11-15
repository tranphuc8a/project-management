import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { EnvironmentRepository } from "../../src/environments/repository.js";
import { resolveEnvironment } from "../../src/environments/resolve.js";

describe("resolveEnvironment", () => {
  let db: DatabaseSync;
  let projects: ProjectRepository;
  let envs: EnvironmentRepository;
  let projectId: number;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    projects = new ProjectRepository(db);
    envs = new EnvironmentRepository(db);
    projectId = projects.create({ name: "resolve-test" }).id;
  });

  it("precedence: system < project default < active profile < override", () => {
    process.env.DWP_TEST_KEY = "from-system";
    envs.replaceProjectDefaultVariables(projectId, [
      { key: "DWP_TEST_KEY", value: "from-project", isRequired: false, isSecret: false },
    ]);

    let result = resolveEnvironment(envs, projectId);
    expect(result.effective.find((v) => v.key === "DWP_TEST_KEY")).toMatchObject({
      value: "from-project",
      source: "project",
    });

    const profile = envs.createProfile(projectId, "Development", "development");
    envs.replaceProfileVariables(profile.id, [
      { key: "DWP_TEST_KEY", value: "from-profile", isRequired: false, isSecret: false },
    ]);
    envs.setActiveProfile(projectId, profile.id);

    result = resolveEnvironment(envs, projectId);
    expect(result.effective.find((v) => v.key === "DWP_TEST_KEY")).toMatchObject({
      value: "from-profile",
      source: "profile",
    });

    result = resolveEnvironment(envs, projectId, { DWP_TEST_KEY: "from-override" });
    expect(result.effective.find((v) => v.key === "DWP_TEST_KEY")).toMatchObject({
      value: "from-override",
      source: "override",
    });

    delete process.env.DWP_TEST_KEY;
  });

  it("flags a missing required project-default variable", () => {
    envs.replaceProjectDefaultVariables(projectId, [
      { key: "REQUIRED_KEY", value: "", isRequired: true, isSecret: false },
    ]);

    let result = resolveEnvironment(envs, projectId);
    expect(result.missingRequired).toEqual(["REQUIRED_KEY"]);

    const profile = envs.createProfile(projectId, "Development", "development");
    envs.replaceProfileVariables(profile.id, [
      { key: "REQUIRED_KEY", value: "now-set", isRequired: false, isSecret: false },
    ]);
    envs.setActiveProfile(projectId, profile.id);

    result = resolveEnvironment(envs, projectId);
    expect(result.missingRequired).toEqual([]);
  });
});
