import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  hasConflictMarkers,
  parseBranches,
  parseCommitFiles,
  parseDiff,
  parseLog,
  parseRemotes,
  parseStashes,
  parseStatus,
} from "../../src/git/parsers.js";
import { GitArgumentError, commitId, folderName, plainValue, repoPath } from "../../src/git/validate.js";

describe("git status --porcelain=v2 -z --branch", () => {
  it("reads branch headers and every kind of entry, including a rename's original path", () => {
    const output = [
      "# branch.oid 1111111111111111111111111111111111111111",
      "# branch.head feature/x",
      "# branch.upstream origin/feature/x",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb src/app file.ts",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new name.txt",
      "old name.txt",
      "u UU N... 100644 100644 100644 100644 a b c conflicted.txt",
      "? untracked dir/",
      "",
    ].join("\0");
    expect(parseStatus(output)).toEqual({
      branch: {
        branch: "feature/x",
        head: "1111111111111111111111111111111111111111",
        upstream: "origin/feature/x",
        ahead: 2,
        behind: 1,
      },
      files: [
        { path: "src/app file.ts", index: ".", worktree: "M", conflicted: false },
        { path: "new name.txt", origPath: "old name.txt", index: "R", worktree: ".", conflicted: false },
        { path: "conflicted.txt", index: "U", worktree: "U", conflicted: true },
        { path: "untracked dir/", index: "?", worktree: "?", conflicted: false },
      ],
    });
  });

  it("recognizes an unborn branch and a detached HEAD", () => {
    expect(parseStatus("# branch.oid (initial)\0# branch.head main\0").branch).toMatchObject({ head: null, branch: "main" });
    expect(parseStatus("# branch.oid abc\0# branch.head (detached)\0").branch).toMatchObject({ head: "abc", branch: null });
  });
});

describe("history and commits", () => {
  it("parses log records, parents and refs", () => {
    const record = (fields: string[]) => fields.join("\0") + "\x1e";
    const output =
      record(["c2", "c1 b1", "Ann", "ann@x", "2026-11-15T10:00:00+07:00", "Merge branch 'b'", "HEAD -> main, tag: v1"]) +
      "\n" +
      record(["c1", "", "Bob", "bob@x", "2026-11-14T10:00:00+07:00", "first", ""]);
    expect(parseLog(output)).toEqual([
      expect.objectContaining({ sha: "c2", parents: ["c1", "b1"], refs: ["HEAD -> main", "tag: v1"], subject: "Merge branch 'b'" }),
      expect.objectContaining({ sha: "c1", parents: [], refs: [] }),
    ]);
  });

  it("combines name-status and numstat, for renames and binary files", () => {
    const nameStatus = ["M", "a.ts", "R087", "old.ts", "new.ts", "A", "logo.png", ""].join("\0");
    const numstat = ["3\t1\ta.ts", "1\t1\t", "old.ts", "new.ts", "-\t-\tlogo.png", ""].join("\0");
    expect(parseCommitFiles(nameStatus, numstat)).toEqual([
      { path: "a.ts", status: "M", additions: 3, deletions: 1, binary: false },
      { path: "new.ts", origPath: "old.ts", status: "R", additions: 1, deletions: 1, binary: false },
      { path: "logo.png", status: "A", additions: null, deletions: null, binary: true },
    ]);
  });
});

describe("unified diff", () => {
  it("numbers lines on both sides and skips 'No newline' markers", () => {
    const output = [
      "diff --git a/f.txt b/f.txt",
      "index 1..2 100644",
      "--- a/f.txt",
      "+++ b/f.txt",
      "@@ -1,2 +1,2 @@ section",
      " same",
      "-old",
      "\\ No newline at end of file",
      "+new",
      "\\ No newline at end of file",
    ].join("\n");
    expect(parseDiff(output, "f.txt")).toEqual({
      path: "f.txt",
      binary: false,
      truncated: false,
      hunks: [
        {
          header: "@@ -1,2 +1,2 @@ section",
          oldStart: 1,
          newStart: 1,
          lines: [
            { kind: "context", oldNo: 1, newNo: 1, text: "same" },
            { kind: "remove", oldNo: 2, text: "old" },
            { kind: "add", newNo: 2, text: "new" },
          ],
        },
      ],
    });
  });

  it("reports binary files and renames", () => {
    expect(parseDiff("diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n", "i.png").binary).toBe(true);
    const renamed = parseDiff("diff --git a/a b/b\nsimilarity index 90%\nrename from a\nrename to b\n", "b");
    expect(renamed.origPath).toBe("a");
  });
});

describe("branches, stashes, remotes, conflict markers", () => {
  it("parses branches with tracking state, skipping a remote's HEAD", () => {
    const line = (...fields: string[]) => fields.join("\0");
    const output = [
      line("refs/heads/main", "main", "aaa", "origin/main", "ahead 2, behind 3", "*"),
      line("refs/heads/topic", "topic", "bbb", "", "", " "),
      line("refs/remotes/origin/HEAD", "origin", "aaa", "", "", " "),
      line("refs/remotes/origin/main", "origin/main", "ccc", "", "", " "),
    ].join("\n");
    expect(parseBranches(output)).toEqual([
      { name: "main", remote: false, sha: "aaa", upstream: "origin/main", ahead: 2, behind: 3, current: true },
      { name: "topic", remote: false, sha: "bbb", upstream: null, ahead: 0, behind: 0, current: false },
      { name: "origin/main", remote: true, sha: "ccc", upstream: null, ahead: 0, behind: 0, current: false },
    ]);
  });

  it("parses stashes and remotes", () => {
    expect(parseStashes("stash@{1}\0On main: before lunch\x002026-11-15T12:00:00+07:00\n")).toEqual([
      { index: 1, message: "On main: before lunch", branch: "main", createdAt: "2026-11-15T12:00:00+07:00" },
    ]);
    expect(parseRemotes("origin\thttps://a/x.git (fetch)\norigin\thttps://a/x.git (push)\n")).toEqual([
      { name: "origin", fetchUrl: "https://a/x.git", pushUrl: "https://a/x.git" },
    ]);
  });

  it("detects conflict markers only as whole-line markers", () => {
    expect(hasConflictMarkers("a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> other\n")).toBe(true);
    expect(hasConflictMarkers("const arrow = '<<<<<<<' + '=======';\n")).toBe(false);
  });
});

describe("argument validation (FR-039)", () => {
  const root = path.resolve("/repo");

  it("keeps paths inside the repository", () => {
    expect(repoPath(root, "src/a.ts")).toBe("src/a.ts");
    for (const bad of ["../x", "/etc/passwd", "C:\\Windows", "a\0b", ""]) {
      expect(() => repoPath(root, bad)).toThrow(GitArgumentError);
    }
  });

  it("refuses values Git could read as options, multi-line values, and bad ids and folder names", () => {
    expect(() => plainValue("--upload-pack=x", "URL")).toThrow('must not start with "-"');
    expect(() => plainValue("main\n--force", "Branch")).toThrow("single line");
    expect(commitId("a1b2c3d")).toBe("a1b2c3d");
    expect(() => commitId("HEAD; rm -rf")).toThrow(GitArgumentError);
    expect(folderName("my-repo")).toBe("my-repo");
    for (const bad of ["..", "a/b", "a\\b", "-x"]) expect(() => folderName(bad)).toThrow(GitArgumentError);
  });
});
