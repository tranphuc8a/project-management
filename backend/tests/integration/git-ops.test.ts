import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createGitFixture } from "../helpers/git-fixture.js";
import { ConfirmationRequiredError, OperationInProgressError, type GitOperation } from "../../src/git/service.js";
import { waitFor } from "../helpers/engine-fixture.js";

// Each step runs several real `git` processes; on Windows that takes seconds per test.
describe("Everyday Git operations with real Git (US5)", { timeout: 60_000 }, () => {
  const f = createGitFixture();
  const servers: Array<net.Server | http.Server> = [];
  afterAll(() => {
    servers.forEach((s) => s.close());
    f.cleanup();
  });

  /** Long operations report their end as an event. */
  async function finished(operationId: string): Promise<GitOperation> {
    let done: GitOperation | undefined;
    await waitFor(
      () => {
        done = f.events
          .map((e) => e.operation as GitOperation | undefined)
          .find((op) => op?.id === operationId && op.state === "finished");
        return done !== undefined;
      },
      30_000,
      `operation ${operationId}`,
    );
    return done!;
  }

  /** A remote everyone can push to and clone from. */
  function sharedRemote(name: string) {
    const remote = f.bare(`${name}.git`);
    const seed = f.clone(remote, `${name}-seed`);
    f.commit(seed.dir, "README.md", "hello\n", "initial");
    f.git(seed.dir, "push", "-q", "origin", "main");
    return { remote, seed };
  }

  it("stages, unstages and commits exactly what was staged", async () => {
    const { dir, projectId } = f.repository("commit");
    f.commit(dir, "base.txt", "base\n", "base");
    f.write(dir, "a.txt", "A\n");
    f.write(dir, "b.txt", "B\n");

    await f.service.stage(projectId, ["a.txt", "b.txt"]);
    const unstaged = await f.service.unstage(projectId, ["b.txt"]);
    expect(unstaged.status.files.find((x) => x.path === "b.txt")).toMatchObject({ index: "?" });
    const { operation, status } = await f.service.commitChanges(projectId, "add a only");
    expect(operation.outcome).toBe("succeeded");
    expect(f.git(dir, "show", "--name-only", "--format=%s", "HEAD").trim().split("\n")).toEqual(["add a only", "", "a.txt"]);
    expect(status.files.map((x) => x.path)).toEqual(["b.txt"]);
  });

  it("pushes to a remote and pulls a commit made in another clone", async () => {
    const { remote } = sharedRemote("sync");
    const mine = f.clone(remote, "sync-mine");
    const theirs = f.clone(remote, "sync-theirs");

    f.commit(mine.dir, "mine.txt", "mine\n", "from mine");
    expect((await finished(await f.service.push(mine.projectId, {}))).outcome).toBe("succeeded");
    expect(f.git(remote, "log", "-1", "--format=%s", "main").trim()).toBe("from mine");

    expect((await finished(await f.service.pull(theirs.projectId))).outcome).toBe("succeeded");
    expect(fs.readFileSync(path.join(theirs.dir, "mine.txt"), "utf8")).toBe("mine\n");
  });

  it("never forces: a rejected push fails with Git's message and the remote is untouched", async () => {
    const { remote } = sharedRemote("reject");
    const a = f.clone(remote, "reject-a");
    const b = f.clone(remote, "reject-b");
    f.commit(b.dir, "b.txt", "b\n", "b wins");
    f.git(b.dir, "push", "-q", "origin", "main");
    f.commit(a.dir, "a.txt", "a\n", "a is behind");

    const result = await finished(await f.service.push(a.projectId, {}));
    expect(result.outcome).toBe("failed");
    expect(result.output).toMatch(/rejected|fetch first/);
    expect(f.git(remote, "log", "-1", "--format=%s", "main").trim()).toBe("b wins");
  });

  it("leaves local changes alone when switching branches would overwrite them (FR-035)", async () => {
    const { dir, projectId } = f.repository("switch");
    f.commit(dir, "file.txt", "main\n", "main");
    f.git(dir, "checkout", "-q", "-b", "other");
    f.commit(dir, "file.txt", "other\n", "other");
    f.git(dir, "checkout", "-q", "main");
    f.write(dir, "file.txt", "my unsaved work\n");

    const { operation } = await f.service.checkout(projectId, { branch: "other" });
    expect(operation.outcome).toBe("failed");
    expect(fs.readFileSync(path.join(dir, "file.txt"), "utf8")).toBe("my unsaved work\n");
    expect((await f.service.status(projectId)).branch).toBe("main");
  });

  it("creates and switches branches; deleting one always needs confirmation, naming commits only it has", async () => {
    const { dir, projectId } = f.repository("branches");
    f.commit(dir, "f.txt", "1\n", "base");
    await f.service.createBranch(projectId, "feature/x", undefined, true);
    expect((await f.service.status(projectId)).branch).toBe("feature/x");
    f.commit(dir, "g.txt", "2\n", "only on feature");
    await f.service.checkout(projectId, { branch: "main" });

    const refused = await f.service.deleteBranch(projectId, "feature/x", false).catch((e) => e);
    expect(refused).toBeInstanceOf(ConfirmationRequiredError);
    expect(refused.willLose.branch).toBe("feature/x");
    expect(refused.willLose.commits.map((c: { subject: string }) => c.subject)).toEqual(["only on feature"]);
    expect(f.git(dir, "branch", "--list", "feature/x").trim()).not.toBe("");

    await f.service.deleteBranch(projectId, "feature/x", true);
    expect(f.git(dir, "branch", "--list", "feature/x").trim()).toBe("");

    // Fully merged: still confirmed, but nothing is listed as lost.
    await f.service.createBranch(projectId, "merged", undefined, false);
    const merged = await f.service.deleteBranch(projectId, "merged", false).catch((e) => e);
    expect(merged.willLose).toEqual({ branch: "merged", commits: [] });
    expect((await f.service.deleteBranch(projectId, "merged", true)).operation.outcome).toBe("succeeded");
  });

  it("stashes and re-applies changes; dropping a stash needs confirmation", async () => {
    const { dir, projectId } = f.repository("stash");
    f.commit(dir, "f.txt", "clean\n", "base");
    f.write(dir, "f.txt", "work in progress\n");
    await f.service.stashPush(projectId, "wip", false);
    expect(fs.readFileSync(path.join(dir, "f.txt"), "utf8")).toBe("clean\n");
    expect(await f.service.stashes(projectId)).toEqual([expect.objectContaining({ index: 0, branch: "main" })]);

    await f.service.stashApply(projectId, 0, false);
    expect(fs.readFileSync(path.join(dir, "f.txt"), "utf8")).toBe("work in progress\n");
    const refused = await f.service.stashDrop(projectId, 0, false).catch((e) => e);
    expect(refused).toBeInstanceOf(ConfirmationRequiredError);
    expect(refused.willLose.stash.message).toContain("wip");
    await f.service.stashDrop(projectId, 0, true);
    expect(await f.service.stashes(projectId)).toEqual([]);
  });

  it("adds, renames, re-points and (with confirmation) removes remotes", async () => {
    const { projectId } = f.repository("remotes");
    await f.service.addRemote(projectId, "upstream", "https://example.com/a.git");
    await f.service.updateRemote(projectId, "upstream", { newName: "source", url: "https://example.com/b.git" });
    expect(await f.service.remotes(projectId)).toEqual([
      { name: "source", fetchUrl: "https://example.com/b.git", pushUrl: "https://example.com/b.git" },
    ]);
    await expect(f.service.removeRemote(projectId, "source", false)).rejects.toBeInstanceOf(ConfirmationRequiredError);
    await f.service.removeRemote(projectId, "source", true);
    expect(await f.service.remotes(projectId)).toEqual([]);
  });

  it("clones into a new folder, and refuses a folder that already has files", async () => {
    const { remote } = sharedRemote("clone");
    const parent = path.join(f.root, "clones");
    fs.mkdirSync(parent);
    const operation = await finished(await f.service.clone({ url: remote, parentDirectory: parent, folderName: "copy" }));
    expect(operation).toMatchObject({ outcome: "succeeded", clonedPath: path.join(parent, "copy") });
    expect(fs.readFileSync(path.join(parent, "copy", "README.md"), "utf8")).toBe("hello\n");

    await expect(f.service.clone({ url: remote, parentDirectory: parent, folderName: "copy" })).rejects.toThrow(
      "already exists",
    );
    await expect(f.service.clone({ url: "--upload-pack=evil", parentDirectory: parent, folderName: "x" })).rejects.toThrow(
      'must not start with "-"',
    );
  }, 60_000);

  it("runs one operation per repository at a time, and cancels a fetch that hangs", async () => {
    // A server that accepts the connection and never answers (Git's side is killed, hence the reset).
    const silent = net.createServer((socket) => socket.on("error", () => {}));
    servers.push(silent);
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { dir, projectId } = f.repository("hang");
    f.commit(dir, "f.txt", "x\n", "base");
    f.git(dir, "remote", "add", "origin", `http://127.0.0.1:${(silent.address() as net.AddressInfo).port}/repo.git`);

    const id = await f.service.fetch(projectId, "origin");
    await expect(f.service.stage(projectId, ["f.txt"])).rejects.toBeInstanceOf(OperationInProgressError);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(f.service.cancel(id)).toBe(true);
    expect((await finished(id)).outcome).toBe("cancelled");
    // Free again afterwards.
    expect((await f.service.stage(projectId, ["f.txt"])).operation.outcome).toBe("succeeded");
  }, 60_000);

  it("fails at once, without prompting, when a remote wants credentials it does not have (FR-038)", async () => {
    const locked = http.createServer((_req, res) => {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"' });
      res.end();
    });
    servers.push(locked);
    await new Promise<void>((resolve) => locked.listen(0, "127.0.0.1", resolve));
    const { dir, projectId } = f.repository("locked");
    f.commit(dir, "f.txt", "x\n", "base");
    f.git(dir, "remote", "add", "origin", `http://127.0.0.1:${(locked.address() as net.AddressInfo).port}/repo.git`);

    const started = Date.now();
    const operation = await finished(await f.service.fetch(projectId, "origin"));
    expect(operation.outcome).toBe("failed");
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 60_000);

  it("masks a credential embedded in a remote URL: in the remote list, the output, and the events (Constitution V)", async () => {
    const { dir, projectId } = f.repository("secret-remote");
    f.commit(dir, "f.txt", "x\n", "base");
    // Nothing listens on port 9: Git fails at once and prints the URL.
    f.git(dir, "remote", "add", "origin", "http://ann:s3cr3t-token@127.0.0.1:9/repo.git");
    expect((await f.service.remotes(projectId))[0].fetchUrl).toBe("http://ann:***@127.0.0.1:9/repo.git");

    const operation = await finished(await f.service.fetch(projectId, "origin"));
    expect(operation.outcome).toBe("failed");
    const streamed = f.events.filter((e) => e.type === "git.output").map((e) => String(e.text)).join("");
    for (const text of [operation.output, streamed, JSON.stringify(f.events)]) expect(text).not.toContain("s3cr3t-token");
  });

  it("refuses arguments Git could read as options, and paths outside the repository (FR-039)", async () => {
    const { dir, projectId } = f.repository("injection");
    f.commit(dir, "f.txt", "x\n", "base");
    await expect(f.service.createBranch(projectId, "-D", undefined, false)).rejects.toThrow('must not start with "-"');
    await expect(f.service.createBranch(projectId, "bad..name", undefined, false)).rejects.toThrow("not a valid branch name");
    await expect(f.service.stage(projectId, ["../outside.txt"])).rejects.toThrow("inside the repository");
    await expect(f.service.merge(projectId, "--abort")).rejects.toThrow('must not start with "-"');
  });
});
