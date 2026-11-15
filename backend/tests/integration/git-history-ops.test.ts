import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createGitFixture } from "../helpers/git-fixture.js";
import { ConfirmationRequiredError, type GitOperation } from "../../src/git/service.js";
import { waitFor } from "../helpers/engine-fixture.js";

describe("Rewriting and combining history with real Git (US6)", { timeout: 60_000 }, () => {
  const f = createGitFixture();
  afterAll(() => f.cleanup());

  const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
  const head = (dir: string) => f.git(dir, "rev-parse", "HEAD").trim();

  /** main and other both change file.txt from the same base. */
  function diverged(name: string) {
    const repo = f.repository(name);
    f.commit(repo.dir, "file.txt", "base\n", "base");
    f.git(repo.dir, "checkout", "-q", "-b", "other");
    f.commit(repo.dir, "file.txt", "other\n", "other side");
    f.git(repo.dir, "checkout", "-q", "main");
    f.commit(repo.dir, "file.txt", "main\n", "main side");
    return repo;
  }

  it("merges a branch cleanly, into a merge commit", async () => {
    const { dir, projectId } = f.repository("merge-clean");
    f.commit(dir, "a.txt", "a\n", "base");
    f.git(dir, "checkout", "-q", "-b", "feature");
    f.commit(dir, "b.txt", "b\n", "feature work");
    f.git(dir, "checkout", "-q", "main");
    f.commit(dir, "c.txt", "c\n", "main work");

    const { operation } = await f.service.merge(projectId, "feature");
    expect(operation.outcome).toBe("succeeded");
    expect((await f.service.log(projectId, 0, 1)).commits[0].parents).toHaveLength(2);
    expect(read(dir, "b.txt")).toBe("b\n");
  });

  it("stops a conflicting merge with the files listed; Abort puts everything back", async () => {
    const { dir, projectId } = diverged("merge-abort");
    const before = head(dir);
    const { operation, status } = await f.service.merge(projectId, "other");
    expect(operation.outcome).toBe("conflicts");
    expect(operation.conflicts).toEqual(["file.txt"]);
    expect(status.operation).toBe("merge");

    await f.service.abortOperation(projectId);
    expect(head(dir)).toBe(before);
    expect(read(dir, "file.txt")).toBe("main\n");
    expect((await f.service.status(projectId)).operation).toBeNull();
  });

  it("continues a merge once its conflicts are resolved; markers left in a file need confirmation", async () => {
    const { dir, projectId } = diverged("merge-continue");
    await f.service.merge(projectId, "other");

    const refused = await f.service.markResolved(projectId, ["file.txt"], false).catch((e) => e);
    expect(refused).toBeInstanceOf(ConfirmationRequiredError);
    expect(refused.willLose.files).toEqual(["file.txt"]);

    f.write(dir, "file.txt", "resolved\n");
    await f.service.markResolved(projectId, ["file.txt"], false);
    const { operation } = await f.service.continueOperation(projectId);
    expect(operation.outcome).toBe("succeeded");
    expect((await f.service.log(projectId, 0, 1)).commits[0].parents).toHaveLength(2);
    expect(read(dir, "file.txt")).toBe("resolved\n");
  });

  it("rebases cleanly, and aborts a conflicting rebase", async () => {
    const clean = f.repository("rebase-clean");
    f.commit(clean.dir, "a.txt", "a\n", "base");
    f.git(clean.dir, "checkout", "-q", "-b", "feature");
    f.commit(clean.dir, "b.txt", "b\n", "feature work");
    f.git(clean.dir, "checkout", "-q", "main");
    f.commit(clean.dir, "c.txt", "c\n", "main work");
    f.git(clean.dir, "checkout", "-q", "feature");
    expect((await f.service.rebase(clean.projectId, "main")).operation.outcome).toBe("succeeded");
    const subjects = (await f.service.log(clean.projectId, 0, 10, "feature")).commits.map((c) => c.subject);
    expect(subjects).toEqual(["feature work", "main work", "base"]);

    const { dir, projectId } = diverged("rebase-abort");
    f.git(dir, "checkout", "-q", "other");
    const before = head(dir);
    const result = await f.service.rebase(projectId, "main");
    expect(result.operation.outcome).toBe("conflicts");
    expect(result.status.operation).toBe("rebase");
    await f.service.abortOperation(projectId);
    expect(head(dir)).toBe(before);
    expect((await f.service.status(projectId)).branch).toBe("other");
  });

  it("cherry-picks and reverts commits", async () => {
    const { dir, projectId } = f.repository("pick");
    f.commit(dir, "a.txt", "a\n", "base");
    f.git(dir, "checkout", "-q", "-b", "side");
    const picked = f.commit(dir, "side.txt", "side\n", "to pick");
    f.git(dir, "checkout", "-q", "main");

    expect((await f.service.cherryPick(projectId, picked)).operation.outcome).toBe("succeeded");
    expect(read(dir, "side.txt")).toBe("side\n");
    const pickedOnMain = head(dir);
    expect((await f.service.revert(projectId, pickedOnMain)).operation.outcome).toBe("succeeded");
    expect(fs.existsSync(path.join(dir, "side.txt"))).toBe(false);
    expect((await f.service.log(projectId, 0, 1)).commits[0].subject).toMatch(/^Revert "to pick"/);
  });

  it("lists the changes a hard reset would discard, and does nothing until confirmed (SC-008)", async () => {
    const { dir, projectId } = f.repository("reset-hard");
    const first = f.commit(dir, "a.txt", "1\n", "one");
    f.write(dir, "a.txt", "precious unsaved work\n");

    const refused = await f.service.reset(projectId, "hard", first, false).catch((e) => e);
    expect(refused).toBeInstanceOf(ConfirmationRequiredError);
    expect(refused.willLose.files).toEqual(["a.txt"]);
    expect(read(dir, "a.txt")).toBe("precious unsaved work\n");

    await f.service.reset(projectId, "hard", first, true);
    expect(read(dir, "a.txt")).toBe("1\n");
  });

  it("lists commits a reset would leave unreachable; a soft reset keeps the changes staged", async () => {
    const { dir, projectId } = f.repository("reset-soft");
    const first = f.commit(dir, "a.txt", "1\n", "one");
    f.commit(dir, "a.txt", "2\n", "two");

    const refused = await f.service.reset(projectId, "soft", first, false).catch((e) => e);
    expect(refused.willLose.commits.map((c: { subject: string }) => c.subject)).toEqual(["two"]);

    // A commit another branch still has is not lost by moving this one.
    f.git(dir, "branch", "keep");
    const { operation, status } = await f.service.reset(projectId, "soft", first, false);
    expect(operation.outcome).toBe("succeeded");
    expect(status.files).toEqual([expect.objectContaining({ path: "a.txt", index: "M" })]);
  });

  it("force-pushes only with a lease: Git refuses if the remote moved after confirmation (SC-008)", async () => {
    const remote = f.bare("lease.git");
    const seed = f.clone(remote, "lease-seed");
    f.commit(seed.dir, "base.txt", "base\n", "base");
    f.git(seed.dir, "push", "-q", "origin", "main");
    const mine = f.clone(remote, "lease-mine");
    const theirs = f.clone(remote, "lease-theirs");

    f.commit(mine.dir, "mine.txt", "mine\n", "mine");
    // Someone else pushes after my last fetch: my view of the remote is now stale.
    f.commit(theirs.dir, "theirs.txt", "theirs\n", "theirs");
    f.git(theirs.dir, "push", "-q", "origin", "main");

    const refused = await f.service.push(mine.projectId, { force: true }).catch((e) => e);
    expect(refused).toBeInstanceOf(ConfirmationRequiredError);
    const expectedRemoteSha = refused.willLose.expectedRemoteSha as string;

    const id = await f.service.push(mine.projectId, { force: { expectedRemoteSha }, confirm: true });
    let done: GitOperation | undefined;
    await waitFor(
      () => (done = f.events.map((e) => e.operation as GitOperation).find((op) => op?.id === id && op.state === "finished")) !== undefined,
      30_000,
      "push finished",
    );
    expect(done!.outcome).toBe("failed");
    expect(f.git(remote, "log", "-1", "--format=%s", "main").trim()).toBe("theirs");
  });
});
