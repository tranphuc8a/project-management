/**
 * Parsers for Git's machine-readable output (research.md "Git: CLI"): NUL- and
 * record-separated formats only, never translated human messages.
 */

export interface StatusFile {
  path: string;
  /** For renames and copies: the path before. */
  origPath?: string;
  /** Index (staged) state: Git's X letter — "." unchanged, "M", "A", "D", "R", "C", "T"; "?" untracked. */
  index: string;
  /** Working-tree (unstaged) state: Git's Y letter, same alphabet. */
  worktree: string;
  conflicted: boolean;
}

export interface BranchStatus {
  /** null when HEAD is detached. */
  branch: string | null;
  /** null on an unborn branch (no commits yet). */
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

/** `git status --porcelain=v2 -z --branch`. */
export function parseStatus(output: string): { branch: BranchStatus; files: StatusFile[] } {
  const branch: BranchStatus = { branch: null, head: null, upstream: null, ahead: 0, behind: 0 };
  const files: StatusFile[] = [];
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record === "") continue;
    if (record.startsWith("# ")) {
      const [key, ...rest] = record.slice(2).split(" ");
      const value = rest.join(" ");
      if (key === "branch.oid") branch.head = value === "(initial)" ? null : value;
      else if (key === "branch.head") branch.branch = value === "(detached)" ? null : value;
      else if (key === "branch.upstream") branch.upstream = value;
      else if (key === "branch.ab") {
        const match = /^\+(\d+) -(\d+)$/.exec(value);
        if (match) [branch.ahead, branch.behind] = [Number(match[1]), Number(match[2])];
      }
      continue;
    }
    const kind = record[0];
    if (kind === "1") {
      // 1 XY sub mH mI mW hH hI path
      const fields = record.split(" ");
      files.push(entry(fields[1], fields.slice(8).join(" ")));
    } else if (kind === "2") {
      // 2 XY sub mH mI mW hH hI Xscore path, then the original path as the next record.
      const fields = record.split(" ");
      files.push({ ...entry(fields[1], fields.slice(9).join(" ")), origPath: records[++i] });
    } else if (kind === "u") {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const fields = record.split(" ");
      files.push({ ...entry(fields[1], fields.slice(10).join(" ")), conflicted: true });
    } else if (kind === "?") {
      files.push({ path: record.slice(2), index: "?", worktree: "?", conflicted: false });
    }
  }
  return { branch, files };
}

function entry(xy: string, path: string): StatusFile {
  return { path, index: xy[0], worktree: xy[1], conflicted: false };
}

export interface Commit {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  subject: string;
  refs: string[];
}

/** Field and record separators for `--format`. */
export const LOG_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%s%x00%D%x1e";

export function parseLog(output: string): Commit[] {
  return output
    .split("\x1e")
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record.length > 0)
    .map((record) => {
      const [sha, parents, authorName, authorEmail, authorDate, subject, refs] = record.split("\0");
      return {
        sha,
        parents: parents ? parents.split(" ") : [],
        authorName,
        authorEmail,
        authorDate,
        subject,
        refs: refs ? refs.split(", ").filter(Boolean) : [],
      };
    });
}

export interface CommitDetail extends Commit {
  body: string;
  committerName: string;
  committerEmail: string;
  committerDate: string;
  files: CommitFile[];
}

export interface CommitFile {
  path: string;
  origPath?: string;
  status: string;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

export const DETAIL_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%D%x00%s%x00%B";

export function parseCommitHeader(output: string): Omit<CommitDetail, "files"> {
  const [sha, parents, authorName, authorEmail, authorDate, committerName, committerEmail, committerDate, refs, subject, ...body] =
    output.split("\0");
  return {
    sha,
    parents: parents ? parents.split(" ") : [],
    authorName,
    authorEmail,
    authorDate,
    committerName,
    committerEmail,
    committerDate,
    refs: refs ? refs.split(", ").filter(Boolean) : [],
    subject,
    body: body.join("\0").trimEnd(),
  };
}

/** `git diff-tree -z --name-status` and `--numstat` for the same commit, combined. */
export function parseCommitFiles(nameStatus: string, numstat: string): CommitFile[] {
  const counts = new Map<string, { additions: number | null; deletions: number | null; binary: boolean }>();
  const n = numstat.split("\0");
  for (let i = 0; i < n.length; i++) {
    if (!n[i]) continue;
    const [added, deleted, path] = n[i].split("\t");
    // A rename prints an empty path, then the old and new paths as separate fields.
    const finalPath = path === "" ? n[(i += 2)] : path;
    const binary = added === "-" && deleted === "-";
    counts.set(finalPath, {
      additions: binary ? null : Number(added),
      deletions: binary ? null : Number(deleted),
      binary,
    });
  }
  const files: CommitFile[] = [];
  const s = nameStatus.split("\0");
  for (let i = 0; i < s.length; i++) {
    const status = s[i];
    if (!status) continue;
    if (status.startsWith("R") || status.startsWith("C")) {
      const origPath = s[++i];
      const path = s[++i];
      files.push({ path, origPath, status: status[0], ...(counts.get(path) ?? none()) });
    } else {
      const path = s[++i];
      files.push({ path, status, ...(counts.get(path) ?? none()) });
    }
  }
  return files;
}

function none() {
  return { additions: null, deletions: null, binary: false };
}

export interface DiffLine {
  kind: "context" | "add" | "remove";
  oldNo?: number;
  newNo?: number;
  text: string;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  origPath?: string;
  binary: boolean;
  /** Longer than the limits below: only the beginning is included. */
  truncated: boolean;
  hunks: DiffHunk[];
}

export const MAX_DIFF_LINES = 10_000;

/** One file's unified diff (`git diff --no-color --no-ext-diff -- <path>`). */
export function parseDiff(output: string, path: string, outputWasCut = false): FileDiff {
  const diff: FileDiff = { path, binary: false, truncated: outputWasCut, hunks: [] };
  let hunk: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let lineCount = 0;
  for (const raw of output.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (hunk === null || line.startsWith("diff --git ")) {
      if (line.startsWith("rename from ")) diff.origPath = line.slice("rename from ".length);
      if (line.startsWith("Binary files ") || line === "GIT binary patch") diff.binary = true;
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      hunk = { header: line, oldStart: oldNo, newStart: newNo, lines: [] };
      diff.hunks.push(hunk);
      continue;
    }
    if (!hunk || line.startsWith("\\")) continue; // "\ No newline at end of file"
    if (++lineCount > MAX_DIFF_LINES) {
      diff.truncated = true;
      break;
    }
    if (line.startsWith("+")) hunk.lines.push({ kind: "add", newNo: newNo++, text: line.slice(1) });
    else if (line.startsWith("-")) hunk.lines.push({ kind: "remove", oldNo: oldNo++, text: line.slice(1) });
    else if (line.startsWith(" ")) hunk.lines.push({ kind: "context", oldNo: oldNo++, newNo: newNo++, text: line.slice(1) });
  }
  return diff;
}

export interface Branch {
  name: string;
  remote: boolean;
  sha: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  current: boolean;
}

export const BRANCH_FORMAT = "%(refname)%00%(refname:short)%00%(objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)";

/** `git for-each-ref --format=<BRANCH_FORMAT> refs/heads refs/remotes`. */
export function parseBranches(output: string): Branch[] {
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\0"))
    .filter(([ref]) => !ref.endsWith("/HEAD"))
    .map(([ref, name, sha, upstream, track, head]) => ({
      name,
      remote: ref.startsWith("refs/remotes/"),
      sha,
      upstream: upstream || null,
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
      behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
      current: head === "*",
    }));
}

export interface Stash {
  index: number;
  message: string;
  branch: string | null;
  createdAt: string;
}

export const STASH_FORMAT = "%gd%x00%gs%x00%cI";

/** `git stash list --format=<STASH_FORMAT>`. */
export function parseStashes(output: string): Stash[] {
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [selector, subject, createdAt] = line.split("\0");
      // "WIP on main: 1a2b3c message" or "On main: message"
      const branch = /^(?:WIP on|On) ([^:]+):/.exec(subject)?.[1] ?? null;
      return { index: Number(/\{(\d+)\}/.exec(selector)?.[1] ?? 0), message: subject, branch, createdAt };
    });
}

export interface Remote {
  name: string;
  fetchUrl: string | null;
  pushUrl: string | null;
}

/** `git remote -v`: "origin\thttps://… (fetch)". */
export function parseRemotes(output: string): Remote[] {
  const remotes = new Map<string, Remote>();
  for (const line of output.split("\n")) {
    const match = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line.trim());
    if (!match) continue;
    const [, name, url, kind] = match;
    const remote = remotes.get(name) ?? { name, fetchUrl: null, pushUrl: null };
    if (kind === "fetch") remote.fetchUrl = url;
    else remote.pushUrl = url;
    remotes.set(name, remote);
  }
  return [...remotes.values()];
}

/** Lines Git writes into a file it could not merge. */
export function hasConflictMarkers(content: string): boolean {
  return /^(<{7}|>{7})( |$)/m.test(content) && /^={7}$/m.test(content);
}
