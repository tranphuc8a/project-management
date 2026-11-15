import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { createGitFixture } from "../helpers/git-fixture.js";
import { GitRunner, GitUnavailableError } from "../../src/git/runner.js";
import { GitService } from "../../src/git/service.js";
import type { ProcessHost } from "../../src/host/types.js";

describe("Reading repositories with real Git (US4)", { timeout: 60_000 }, () => {
  const f = createGitFixture();
  afterAll(() => f.cleanup());

  it("reports staged, unstaged, untracked and renamed files exactly as Git does (SC-007)", async () => {
    const { dir, projectId } = f.repository("status");
    f.commit(dir, "a.txt", "one\n", "first");
    f.commit(dir, "b.txt", "bee\n", "second");
    f.write(dir, "a.txt", "one\ntwo\n"); // unstaged change
    f.write(dir, "new.txt", "staged\n");
    f.git(dir, "add", "new.txt"); // staged addition
    f.git(dir, "mv", "b.txt", "renamed b.txt"); // staged rename, with a space in the name
    f.write(dir, "notes/untracked.md", "hi\n");

    const status = await f.service.status(projectId);
    expect(status).toMatchObject({ branch: "main", upstream: null, ahead: 0, behind: 0, operation: null });
    expect(status.head).toMatch(/^[0-9a-f]{40}$/);
    const byPath = Object.fromEntries(status.files.map((file) => [file.path, file]));
    expect(byPath["a.txt"]).toMatchObject({ index: ".", worktree: "M", conflicted: false });
    expect(byPath["new.txt"]).toMatchObject({ index: "A", worktree: "." });
    expect(byPath["renamed b.txt"]).toMatchObject({ index: "R", origPath: "b.txt" });
    expect(byPath["notes/"]).toMatchObject({ index: "?", worktree: "?" });
    expect(status.files).toHaveLength(4);
  });

  it("reports an unborn branch, a detached HEAD, and ahead/behind its upstream", async () => {
    const unborn = f.repository("unborn");
    expect(await f.service.status(unborn.projectId)).toMatchObject({ branch: "main", head: null, files: [] });
    expect(await f.service.log(unborn.projectId)).toEqual({ commits: [], hasMore: false });

    const remote = f.bare("upstream.git");
    const seed = f.clone(remote, "seed");
    f.commit(seed.dir, "base.txt", "base\n", "base");
    f.git(seed.dir, "push", "-q", "origin", "main");
    const mine = f.clone(remote, "mine");
    f.commit(mine.dir, "mine.txt", "mine\n", "mine");
    f.commit(seed.dir, "theirs.txt", "theirs\n", "theirs");
    f.git(seed.dir, "push", "-q", "origin", "main");
    f.git(mine.dir, "fetch", "-q");
    expect(await f.service.status(mine.projectId)).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 1, behind: 1 });

    f.git(mine.dir, "checkout", "-q", "--detach");
    expect((await f.service.status(mine.projectId)).branch).toBeNull();
  });

  it("flags a conflicted merge and the operation in progress", async () => {
    const { dir, projectId } = f.repository("conflict");
    f.commit(dir, "file.txt", "base\n", "base");
    f.git(dir, "checkout", "-q", "-b", "other");
    f.commit(dir, "file.txt", "other\n", "other side");
    f.git(dir, "checkout", "-q", "main");
    f.commit(dir, "file.txt", "main\n", "main side");
    expect(() => f.git(dir, "merge", "other")).toThrow();

    const status = await f.service.status(projectId);
    expect(status.operation).toBe("merge");
    expect(status.files).toEqual([expect.objectContaining({ path: "file.txt", conflicted: true })]);
  });

  it("pages history newest first, with parents, refs, and a merge's two parents", async () => {
    const { dir, projectId } = f.repository("history");
    const first = f.commit(dir, "f.txt", "1\n", "one");
    f.git(dir, "checkout", "-q", "-b", "side");
    const side = f.commit(dir, "s.txt", "s\n", "side work");
    f.git(dir, "checkout", "-q", "main");
    f.commit(dir, "f.txt", "2\n", "two");
    f.git(dir, "merge", "-q", "--no-edit", "side");

    const page = await f.service.log(projectId, 0, 2);
    expect(page.hasMore).toBe(true);
    expect(page.commits).toHaveLength(2);
    expect(page.commits[0].parents).toHaveLength(2);
    expect(page.commits[0].refs.join(" ")).toContain("main");
    const rest = await f.service.log(projectId, 2, 10);
    expect(rest.hasMore).toBe(false);
    expect([...page.commits, ...rest.commits].map((c) => c.sha)).toEqual(expect.arrayContaining([first, side]));
  });

  it("shows a commit's details, changed files and per-file diffs, including binary files", async () => {
    const { dir, projectId } = f.repository("details");
    f.commit(dir, "keep.txt", "a\nb\nc\n", "base");
    f.write(dir, "keep.txt", "a\nB\nc\nd\n");
    f.write(dir, "image.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
    f.git(dir, "add", "-A");
    f.git(dir, "commit", "-q", "-m", "change things", "-m", "Second paragraph.");
    const sha = f.git(dir, "rev-parse", "HEAD").trim();

    const detail = await f.service.commit(projectId, sha);
    expect(detail.subject).toBe("change things");
    expect(detail.body).toContain("Second paragraph.");
    expect(detail.files).toEqual(
      expect.arrayContaining([
        { path: "keep.txt", status: "M", additions: 2, deletions: 1, binary: false },
        { path: "image.bin", status: "A", additions: null, deletions: null, binary: true },
      ]),
    );
    const diff = await f.service.commitDiff(projectId, sha, "keep.txt");
    expect(diff.hunks[0].lines.map((l) => `${l.kind}:${l.text}`)).toEqual(["context:a", "remove:b", "add:B", "context:c", "add:d"]);
    expect((await f.service.commitDiff(projectId, sha, "image.bin")).binary).toBe(true);
    await expect(f.service.commit(projectId, "0123456789abcdef")).rejects.toThrow("not found");
  });

  it("diffs unstaged, staged and untracked changes, and cuts very large diffs", async () => {
    const { dir, projectId } = f.repository("diffs");
    f.commit(dir, "big.txt", "", "empty");
    f.write(dir, "big.txt", Array.from({ length: 12_000 }, (_, i) => `line ${i}`).join("\n"));
    f.write(dir, "staged.txt", "staged\n");
    f.git(dir, "add", "staged.txt");
    f.write(dir, "fresh.txt", "brand new\n");

    const big = await f.service.diff(projectId, "worktree", "big.txt");
    expect(big.truncated).toBe(true);
    expect(big.hunks[0].lines.length).toBeLessThanOrEqual(10_000);
    expect((await f.service.diff(projectId, "staged", "staged.txt")).hunks[0].lines).toEqual([
      { kind: "add", newNo: 1, text: "staged" },
    ]);
    expect((await f.service.diff(projectId, "worktree", "fresh.txt")).hunks[0].lines[0]).toMatchObject({
      kind: "add",
      text: "brand new",
    });
    await expect(f.service.diff(projectId, "worktree", "../outside.txt")).rejects.toThrow("inside the repository");
  });

  it("explains a folder that is not a repository, and a machine without Git (FR-026)", async () => {
    const dir = path.join(f.root, "plain-folder");
    fs.mkdirSync(dir);
    const plain = f.projects.create({ name: "plain", workingDirectory: dir });
    await expect(f.service.status(plain.id)).rejects.toMatchObject({ reason: "not-a-repository" });

    const noGit = { findExecutable: () => null, spawn: () => { throw new Error("unused"); }, terminate: async () => {} };
    const service = new GitService(new GitRunner(noGit as unknown as ProcessHost), f.projects);
    const error = await service.status(plain.id).catch((e) => e);
    expect(error).toBeInstanceOf(GitUnavailableError);
    expect(error.reason).toBe("git-missing");
  });

  it("shows the first page of a 10,000-commit history within 2 seconds (SC-009)", async () => {
    const { dir, projectId } = f.repository("big-history");
    // fast-import builds the history in one go instead of 10,000 commit processes.
    const stream: string[] = [];
    for (let i = 1; i <= 10_000; i++) {
      const content = `${i}\n`;
      stream.push(
        "commit refs/heads/main",
        `committer Test <t@example.com> ${1_700_000_000 + i} +0000`,
        `data ${`commit ${i}`.length}`,
        `commit ${i}`,
        `M 644 inline file.txt`,
        `data ${content.length}`,
        content,
      );
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream.join("\n") + "\n" });

    const started = Date.now();
    const page = await f.service.log(projectId, 0, 100);
    const elapsed = Date.now() - started;
    console.log(`first history page of 10,000 commits: ${elapsed} ms`);
    expect(page.commits).toHaveLength(100);
    expect(page.commits[0].subject).toBe("commit 10000");
    expect(elapsed).toBeLessThan(2_000);
  }, 120_000);
});
