import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectGit } from "../../src/projects/detection/git.js";

// Fixture .git/HEAD and .git/config are written at test time (not committed
// as a literal `.git` directory) so git tooling never has to reason about a
// nested `.git` folder inside this repository's own fixtures.
describe("detectGit", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-git-fixture-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns null when there is no .git directory", () => {
    expect(detectGit(dir)).toBeNull();
  });

  it("reads the current branch and origin remote URL", () => {
    const gitDir = path.join(dir, ".git");
    fs.mkdirSync(gitDir);
    fs.writeFileSync(path.join(gitDir, "HEAD"), "ref: refs/heads/feature/my-branch\n");
    fs.writeFileSync(
      path.join(gitDir, "config"),
      [
        "[core]",
        "\trepositoryformatversion = 0",
        '[remote "origin"]',
        "\turl = https://github.com/me/sample.git",
        "\tfetch = +refs/heads/*:refs/remotes/origin/*",
        '[branch "feature/my-branch"]',
        "\tremote = origin",
      ].join("\n"),
    );

    expect(detectGit(dir)).toEqual({
      defaultBranch: "feature/my-branch",
      gitRemoteUrl: "https://github.com/me/sample.git",
    });
  });

  it("reports no branch name for a detached HEAD", () => {
    const gitDir = path.join(dir, ".git");
    fs.mkdirSync(gitDir);
    fs.writeFileSync(path.join(gitDir, "HEAD"), "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2\n");

    expect(detectGit(dir)).toEqual({ defaultBranch: null, gitRemoteUrl: null });
  });
});
