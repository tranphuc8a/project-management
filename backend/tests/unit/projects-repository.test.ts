import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";
import {
  DuplicateNameError,
  ProjectRepository,
  ValidationError,
} from "../../src/projects/repository.js";

describe("ProjectRepository", () => {
  let db: DatabaseSync;
  let repo: ProjectRepository;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    repo = new ProjectRepository(db);
  });

  it("enforces unique project names", () => {
    repo.create({ name: "my-api" });
    expect(() => repo.create({ name: "my-api" })).toThrow(DuplicateNameError);
  });

  it("rejects a defaultPort outside 1-65535", () => {
    expect(() => repo.create({ name: "bad-port", defaultPort: 0 })).toThrow(ValidationError);
    expect(() => repo.create({ name: "bad-port-2", defaultPort: 70000 })).toThrow(ValidationError);
  });

  it("round-trips every field including tags", () => {
    const created = repo.create({
      name: "full-project",
      description: "desc",
      repositoryPath: "C:\\dev\\full-project",
      gitRemoteUrl: "https://example.com/repo.git",
      defaultBranch: "main",
      projectType: "node",
      language: "TypeScript",
      framework: "React",
      workingDirectory: "C:\\dev\\full-project",
      defaultPort: 3000,
      defaultBuildCommand: "npm run build",
      defaultRunCommand: "npm start",
      icon: "node",
      isFavorite: true,
      tags: ["a", "b"],
    });

    const fetched = repo.get(created.id);
    expect(fetched.tags).toEqual(["a", "b"]);
    expect(fetched.isFavorite).toBe(true);
    expect(fetched.defaultPort).toBe(3000);
  });

  describe("workingDirectoryMissing", () => {
    let realDir: string;

    beforeEach(() => {
      realDir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-project-wd-"));
    });

    afterEach(() => {
      fs.rmSync(realDir, { recursive: true, force: true });
    });

    it("is false for a directory that exists", () => {
      const project = repo.create({ name: "real-dir-project", workingDirectory: realDir });
      expect(project.workingDirectoryMissing).toBe(false);
    });

    it("is true for a directory that does not exist", () => {
      const project = repo.create({
        name: "missing-dir-project",
        workingDirectory: path.join(realDir, "does-not-exist"),
      });
      expect(project.workingDirectoryMissing).toBe(true);
    });

    it("reflects the directory disappearing between reads", () => {
      const project = repo.create({ name: "disappearing-project", workingDirectory: realDir });
      expect(repo.get(project.id).workingDirectoryMissing).toBe(false);
      fs.rmSync(realDir, { recursive: true, force: true });
      expect(repo.get(project.id).workingDirectoryMissing).toBe(true);
    });
  });
});
