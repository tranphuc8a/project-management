import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { GitRunner } from "../../src/git/runner.js";
import { GitService } from "../../src/git/service.js";
import { host } from "../../src/host/index.js";
import type { ServerEvent } from "../../src/ws/hub.js";

/**
 * Real repositories in a temporary folder, with Git isolated from the machine's
 * own configuration (no global or system config: no signing, hooks, identity or
 * credential helpers leak in). Set before anything runs Git — the service's
 * runner copies this process's environment for every command.
 */
export function createGitFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-git-"));
  const emptyConfig = path.join(root, "empty.gitconfig");
  fs.writeFileSync(emptyConfig, "");
  process.env.GIT_CONFIG_GLOBAL = emptyConfig;
  process.env.GIT_CONFIG_NOSYSTEM = "1";

  const db = new DatabaseSync(":memory:");
  runMigrations(db);
  const projects = new ProjectRepository(db);
  const events: ServerEvent[] = [];
  const service = new GitService(new GitRunner(host.process), projects, (event) => events.push(event));

  function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  }

  function identity(dir: string) {
    git(dir, "config", "user.name", "Test Author");
    git(dir, "config", "user.email", "author@example.com");
    git(dir, "config", "commit.gpgsign", "false");
    git(dir, "config", "core.autocrlf", "false");
  }

  /** A new repository (branch "main") registered as a project; returns its folder and project id. */
  function repository(name: string): { dir: string; projectId: number } {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    identity(dir);
    return { dir, projectId: projects.create({ name, workingDirectory: dir }).id };
  }

  function write(dir: string, file: string, content: string | Buffer) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }

  function commit(dir: string, file: string, content: string, message: string): string {
    write(dir, file, content);
    git(dir, "add", "--", file);
    git(dir, "commit", "-q", "-m", message);
    return git(dir, "rev-parse", "HEAD").trim();
  }

  function bare(name: string): string {
    const dir = path.join(root, name);
    git(root, "init", "-q", "--bare", "-b", "main", dir);
    return dir;
  }

  /** A clone of `remote` registered as a project, with an identity to commit with. */
  function clone(remote: string, name: string): { dir: string; projectId: number } {
    const dir = path.join(root, name);
    git(root, "clone", "-q", remote, dir);
    identity(dir);
    return { dir, projectId: projects.create({ name, workingDirectory: dir }).id };
  }

  function cleanup() {
    host.process.dispose();
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      // A temporary folder Windows still holds open; it does not affect any result.
      console.warn(`Could not remove ${root}: ${(error as Error).message}`);
    }
  }

  return { root, projects, service, events, git, repository, write, commit, bare, clone, cleanup };
}

export type GitFixture = ReturnType<typeof createGitFixture>;
