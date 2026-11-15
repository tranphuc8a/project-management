import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ProjectRepository } from "../projects/repository.js";
import type { ServerEvent } from "../ws/hub.js";
import { redactSecrets } from "../security/redact.js";
import { GitUnavailableError, type GitResult, type GitRunner } from "./runner.js";
import {
  BRANCH_FORMAT,
  DETAIL_FORMAT,
  LOG_FORMAT,
  STASH_FORMAT,
  hasConflictMarkers,
  parseBranches,
  parseCommitFiles,
  parseCommitHeader,
  parseDiff,
  parseLog,
  parseRemotes,
  parseStashes,
  parseStatus,
  type Branch,
  type BranchStatus,
  type Commit,
  type CommitDetail,
  type FileDiff,
  type Remote,
  type Stash,
  type StatusFile,
} from "./parsers.js";
import { GitArgumentError, commitId, folderName, plainValue, repoPath, repoPaths } from "./validate.js";

export type InProgress = "merge" | "rebase" | "cherry-pick" | "revert" | null;

export interface RepositoryStatus extends BranchStatus {
  root: string;
  operation: InProgress;
  files: StatusFile[];
}

/** What a destructive operation would discard — shown to the developer before it runs (FR-036). */
export interface WillLose {
  files?: string[];
  commits?: Commit[];
  branch?: string;
  stash?: Stash;
  remote?: string;
  /** For a force push: the remote commit the push may replace, and nothing newer. */
  expectedRemoteSha?: string;
}

export type OperationOutcome = "succeeded" | "failed" | "conflicts" | "cancelled";

export interface GitOperation {
  id: string;
  projectId: number | null;
  kind: string;
  state: "running" | "finished";
  outcome: OperationOutcome | null;
  /** Git's own output (the tail), including its progress lines. */
  output: string;
  conflicts: string[];
  /** For a clone: where the repository now is, to offer it for import. */
  clonedPath?: string;
  startedAt: string;
  endedAt: string | null;
}

export class ConfirmationRequiredError extends Error {
  constructor(readonly willLose: WillLose) {
    super("This would discard work; confirm to continue");
  }
}

export class OperationInProgressError extends Error {
  constructor(readonly operation: GitOperation) {
    super(`A Git ${operation.kind} is already running on this repository`);
  }
}

export class GitNotFoundError extends Error {}

const OUTPUT_TAIL_CHARS = 200_000;
const RECENT_OPERATIONS = 20;
const DIFF_OUTPUT_LIMIT = 1024 * 1024;
const MAX_LOG_PAGE = 200;

interface Repo {
  root: string;
  gitDir: string;
  /** Lock key: one operation per repository at a time (FR-037). */
  key: string;
}

interface LiveOperation extends GitOperation {
  key: string;
  cancel?: () => void;
}

/**
 * Repository state and operations for a project (spec.md US4–US6). Git does the
 * work; this decides what to run, refuses what would discard work without a
 * confirmation naming it, and runs at most one operation per repository.
 */
export class GitService {
  private readonly running = new Map<string, LiveOperation>();
  private readonly recent = new Map<string, LiveOperation[]>();
  private readonly byId = new Map<string, LiveOperation>();
  /** Resolved repositories, per project folder: saves a Git call on every request. */
  private readonly resolved = new Map<number, { dir: string; repo: Repo }>();

  constructor(
    private readonly runner: GitRunner,
    private readonly projects: ProjectRepository,
    private readonly emit: (event: ServerEvent) => void = () => {},
  ) {}

  // ------------------------------------------------------------------ reading

  async status(projectId: number): Promise<RepositoryStatus> {
    return this.statusOf(await this.repo(projectId));
  }

  async log(projectId: number, skip = 0, limit = 100, ref?: string): Promise<{ commits: Commit[]; hasMore: boolean }> {
    const repo = await this.repo(projectId);
    const page = Math.min(Math.max(limit, 1), MAX_LOG_PAGE);
    const revisions = ref ? [plainValue(ref, "Ref")] : ["--branches", "--remotes", "--tags", "HEAD"];
    const result = await this.read(repo, [
      "log",
      "--topo-order",
      `--format=${LOG_FORMAT}`,
      `--skip=${Math.max(skip, 0)}`,
      `-n${page + 1}`,
      ...revisions,
      "--",
    ]);
    // An unborn branch has no history yet; Git reports that as an error.
    if (result.exitCode !== 0) return { commits: [], hasMore: false };
    const commits = parseLog(result.stdout);
    return { commits: commits.slice(0, page), hasMore: commits.length > page };
  }

  async commit(projectId: number, sha: string): Promise<CommitDetail> {
    const repo = await this.repo(projectId);
    const id = commitId(sha);
    const header = await this.read(repo, ["show", "-s", `--format=${DETAIL_FORMAT}`, id, "--"]);
    if (header.exitCode !== 0) throw new GitNotFoundError(`Commit ${id} not found`);
    const detail = parseCommitHeader(header.stdout);
    const range = detail.parents.length > 0 ? [detail.parents[0], detail.sha] : ["--root", detail.sha];
    const [nameStatus, numstat] = await Promise.all([
      this.read(repo, ["diff-tree", "-r", "-M", "-z", "--no-commit-id", "--name-status", ...range]),
      this.read(repo, ["diff-tree", "-r", "-M", "-z", "--no-commit-id", "--numstat", ...range]),
    ]);
    return { ...detail, files: parseCommitFiles(nameStatus.stdout, numstat.stdout) };
  }

  async diff(projectId: number, scope: "worktree" | "staged", file: unknown): Promise<FileDiff> {
    const repo = await this.repo(projectId);
    const filePath = repoPath(repo.root, file);
    const status = await this.statusOf(repo);
    const untracked = status.files.some((f) => f.path === filePath && f.index === "?");
    const args =
      scope === "worktree" && untracked
        ? ["diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", filePath]
        : ["diff", "--no-color", "--no-ext-diff", "-M", ...(scope === "staged" ? ["--cached"] : []), "--", filePath];
    const result = await this.read(repo, args, DIFF_OUTPUT_LIMIT);
    return parseDiff(result.stdout, filePath, result.truncated);
  }

  async commitDiff(projectId: number, sha: string, file: unknown): Promise<FileDiff> {
    const repo = await this.repo(projectId);
    const filePath = repoPath(repo.root, file);
    const detail = await this.commit(projectId, sha);
    const args =
      detail.parents.length > 0
        ? ["diff", "--no-color", "--no-ext-diff", "-M", detail.parents[0], detail.sha, "--", filePath]
        : ["show", "--format=", "--no-color", "--no-ext-diff", detail.sha, "--", filePath];
    const result = await this.read(repo, args, DIFF_OUTPUT_LIMIT);
    return parseDiff(result.stdout, filePath, result.truncated);
  }

  async branches(projectId: number): Promise<{ local: Branch[]; remote: Branch[] }> {
    const repo = await this.repo(projectId);
    const result = await this.read(repo, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads", "refs/remotes"]);
    const all = parseBranches(result.stdout);
    return { local: all.filter((b) => !b.remote), remote: all.filter((b) => b.remote) };
  }

  async stashes(projectId: number): Promise<Stash[]> {
    const repo = await this.repo(projectId);
    return parseStashes((await this.read(repo, ["stash", "list", `--format=${STASH_FORMAT}`])).stdout);
  }

  /** URLs with an embedded password or token are shown masked. */
  async remotes(projectId: number): Promise<Remote[]> {
    const repo = await this.repo(projectId);
    return parseRemotes(redactSecrets((await this.read(repo, ["remote", "-v"])).stdout));
  }

  async operations(projectId: number): Promise<{ running: GitOperation | null; recent: GitOperation[] }> {
    const repo = await this.repo(projectId);
    const running = this.running.get(repo.key);
    return { running: running ? summary(running) : null, recent: (this.recent.get(repo.key) ?? []).map(summary) };
  }

  // ---------------------------------------------------- everyday operations (US5)

  async stage(projectId: number, paths: unknown) {
    return this.mutate(projectId, "stage", (repo) => ["add", "--", ...repoPaths(repo.root, paths)]);
  }

  async unstage(projectId: number, paths: unknown) {
    return this.mutate(projectId, "unstage", async (repo) => {
      const files = repoPaths(repo.root, paths);
      // With no commit yet there is nothing to restore from; removing from the index is the equivalent.
      return (await this.statusOf(repo)).head === null
        ? ["rm", "--cached", "-r", "-q", "--", ...files]
        : ["restore", "--staged", "--", ...files];
    });
  }

  /** Reverts unstaged changes to tracked files — destructive (FR-036). */
  async discard(projectId: number, paths: unknown, confirm: boolean) {
    return this.mutate(projectId, "discard", async (repo) => {
      const files = repoPaths(repo.root, paths);
      if (!confirm) throw new ConfirmationRequiredError({ files });
      return ["restore", "--worktree", "--", ...files];
    });
  }

  async commitChanges(projectId: number, message: unknown) {
    if (typeof message !== "string" || message.trim() === "") throw new GitArgumentError("A commit message is required");
    return this.mutate(projectId, "commit", () => ["commit", "-m", message]);
  }

  async createBranch(projectId: number, name: unknown, startPoint: unknown, checkout: boolean) {
    return this.mutate(projectId, "branch", async (repo) => {
      const branch = await this.branchName(repo, name);
      const start = startPoint === undefined || startPoint === null || startPoint === "" ? [] : [plainValue(startPoint, "Start point")];
      return checkout ? ["switch", "-c", branch, ...start] : ["branch", branch, ...start];
    });
  }

  /** Git refuses on its own when local changes would be overwritten; nothing is forced (FR-035). */
  async checkout(projectId: number, target: { branch?: unknown; commit?: unknown }) {
    return this.mutate(projectId, "checkout", async (repo) => {
      if (target.commit !== undefined) return ["switch", "--detach", commitId(target.commit)];
      const name = plainValue(target.branch, "Branch");
      const result = await this.read(repo, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/remotes"]);
      // A remote branch is checked out as a new local branch tracking it.
      return parseBranches(result.stdout).some((b) => b.name === name) ? ["switch", "--track", name] : ["switch", name];
    });
  }

  /** Always confirmed (constitution: branch delete is destructive), listing commits no other branch has. */
  async deleteBranch(projectId: number, name: unknown, confirm: boolean) {
    return this.mutate(projectId, "delete-branch", async (repo) => {
      const branch = await this.branchName(repo, name);
      const { local } = await this.branches(projectId);
      const upstream = local.find((b) => b.name === branch)?.upstream;
      const unmerged = await this.commitsIn(repo, [branch], ["HEAD", ...(upstream ? [upstream] : [])]);
      if (!confirm) throw new ConfirmationRequiredError({ branch, commits: unmerged });
      // -d where Git agrees nothing is lost; -D only for the commits the developer just saw listed.
      return ["branch", unmerged.length === 0 ? "-d" : "-D", branch];
    });
  }

  async stashPush(projectId: number, message: unknown, includeUntracked: boolean) {
    return this.mutate(projectId, "stash", () => [
      "stash",
      "push",
      ...(includeUntracked ? ["--include-untracked"] : []),
      ...(typeof message === "string" && message.trim() ? ["-m", message] : []),
    ]);
  }

  async stashApply(projectId: number, index: number, pop: boolean) {
    return this.mutate(projectId, pop ? "stash-pop" : "stash-apply", () => ["stash", pop ? "pop" : "apply", stashRef(index)]);
  }

  async stashDrop(projectId: number, index: number, confirm: boolean) {
    return this.mutate(projectId, "stash-drop", async () => {
      const stash = (await this.stashes(projectId)).find((s) => s.index === index);
      if (!stash) throw new GitNotFoundError(`Stash ${index} not found`);
      if (!confirm) throw new ConfirmationRequiredError({ stash });
      return ["stash", "drop", stashRef(index)];
    });
  }

  async addRemote(projectId: number, name: unknown, url: unknown) {
    return this.mutate(projectId, "remote-add", () => ["remote", "add", plainValue(name, "Remote name"), plainValue(url, "URL")]);
  }

  async updateRemote(projectId: number, name: unknown, change: { newName?: unknown; url?: unknown }) {
    const remote = plainValue(name, "Remote name");
    if (change.url !== undefined) {
      const result = await this.mutate(projectId, "remote-set-url", () => ["remote", "set-url", remote, plainValue(change.url, "URL")]);
      if (change.newName === undefined || result.operation.outcome !== "succeeded") return result;
    }
    if (change.newName === undefined) throw new GitArgumentError("Nothing to change");
    return this.mutate(projectId, "remote-rename", () => ["remote", "rename", remote, plainValue(change.newName, "New name")]);
  }

  async removeRemote(projectId: number, name: unknown, confirm: boolean) {
    return this.mutate(projectId, "remote-remove", () => {
      const remote = plainValue(name, "Remote name");
      if (!confirm) throw new ConfirmationRequiredError({ remote });
      return ["remote", "remove", remote];
    });
  }

  // ------------------------------------------------- long, cancellable (US5)

  async fetch(projectId: number, remote?: unknown): Promise<string> {
    const target = remote === undefined || remote === null || remote === "" ? ["--all"] : [plainValue(remote, "Remote")];
    return this.launch(projectId, "fetch", async () => ["fetch", "--progress", "--prune", ...target]);
  }

  async pull(projectId: number): Promise<string> {
    return this.launch(projectId, "pull", async () => ["pull", "--progress"]);
  }

  /**
   * Force only with a lease on the remote commit the developer saw when
   * confirming: if the remote has moved since, Git refuses (FR-036).
   */
  async push(
    projectId: number,
    options: { setUpstream?: boolean; force?: boolean | { expectedRemoteSha?: unknown }; confirm?: boolean },
  ): Promise<string> {
    return this.launch(projectId, "push", async (repo) => {
      const status = await this.statusOf(repo);
      if (!status.branch) throw new GitArgumentError("Check out a branch to push");
      const [remote, remoteBranch] = splitUpstream(status.upstream) ?? [await this.defaultRemote(repo), status.branch];
      if (!options.force) {
        const upstream = !status.upstream && options.setUpstream ? ["-u", remote, status.branch] : [];
        return ["push", "--progress", ...upstream];
      }
      const tracking = `refs/remotes/${remote}/${remoteBranch}`;
      const remoteSha = (await this.read(repo, ["rev-parse", "--verify", "--quiet", tracking])).stdout.trim();
      const expected = typeof options.force === "object" ? options.force.expectedRemoteSha : undefined;
      if (!options.confirm || typeof expected !== "string" || expected !== remoteSha) {
        const replaced = remoteSha ? await this.commitsIn(repo, [tracking], ["HEAD"]) : [];
        throw new ConfirmationRequiredError({ commits: replaced, expectedRemoteSha: remoteSha });
      }
      return ["push", "--progress", `--force-with-lease=${remoteBranch}:${remoteSha}`, remote, `${status.branch}:${remoteBranch}`];
    });
  }

  /** Clones into `parentDirectory/folderName`, which must not exist or be empty; offered for import afterwards. */
  async clone(input: { url?: unknown; parentDirectory?: unknown; folderName?: unknown }): Promise<string> {
    await this.runner.ensureGit();
    const url = plainValue(input.url, "Repository URL");
    const parent = typeof input.parentDirectory === "string" ? input.parentDirectory : "";
    if (!path.isAbsolute(parent) || !isDirectory(parent)) throw new GitArgumentError("Choose an existing folder to clone into");
    const name = folderName(input.folderName);
    const target = path.join(parent, name);
    if (fs.existsSync(target) && (!isDirectory(target) || fs.readdirSync(target).length > 0)) {
      throw new GitArgumentError(`${target} already exists and is not empty`);
    }
    const operation = this.begin(target.toLowerCase(), null, "clone");
    operation.clonedPath = target;
    return this.follow(operation, parent, ["clone", "--progress", "--", url, name]);
  }

  cancel(operationId: string): boolean {
    const operation = this.byId.get(operationId);
    if (!operation || operation.state !== "running" || !operation.cancel) return false;
    operation.cancel();
    return true;
  }

  // ----------------------------------------------- history operations (US6)

  async merge(projectId: number, branch: unknown) {
    return this.mutate(projectId, "merge", () => ["merge", "--no-edit", plainValue(branch, "Branch")]);
  }

  async rebase(projectId: number, onto: unknown) {
    return this.mutate(projectId, "rebase", () => ["rebase", plainValue(onto, "Branch")]);
  }

  async cherryPick(projectId: number, sha: unknown) {
    return this.mutate(projectId, "cherry-pick", () => ["cherry-pick", commitId(sha)]);
  }

  async revert(projectId: number, sha: unknown) {
    return this.mutate(projectId, "revert", () => ["revert", "--no-edit", commitId(sha)]);
  }

  /**
   * Hard reset loses local changes to tracked files; any reset can leave commits
   * that no other branch or tag reaches. Both are listed before it runs.
   */
  async reset(projectId: number, mode: unknown, target: unknown, confirm: boolean) {
    if (mode !== "soft" && mode !== "mixed" && mode !== "hard") throw new GitArgumentError("mode must be soft, mixed or hard");
    return this.mutate(projectId, "reset", async (repo) => {
      const to = commitId(target);
      const status = await this.statusOf(repo);
      const files = mode === "hard" ? status.files.filter((f) => f.index !== "?").map((f) => f.path) : [];
      // The branch being reset does not count as keeping its own commits. For --branches,
      // Git wants the pattern relative to refs/heads/ ("main", not "refs/heads/main").
      const exclude = status.branch ? [`--exclude=${status.branch}`] : [];
      const commits = await this.commitsIn(repo, ["HEAD"], [to, ...exclude, "--branches", "--remotes", "--tags"]);
      if ((files.length > 0 || commits.length > 0) && !confirm) {
        throw new ConfirmationRequiredError({ ...(files.length ? { files } : {}), ...(commits.length ? { commits } : {}) });
      }
      return ["reset", `--${mode}`, to];
    });
  }

  async continueOperation(projectId: number) {
    return this.mutate(projectId, "continue", async (repo) => [await this.inProgress(repo), "--continue"]);
  }

  async abortOperation(projectId: number) {
    return this.mutate(projectId, "abort", async (repo) => [await this.inProgress(repo), "--abort"]);
  }

  /** Stages resolved files; one still holding conflict markers needs confirmation (it would be committed as is). */
  async markResolved(projectId: number, paths: unknown, confirm: boolean) {
    return this.mutate(projectId, "mark-resolved", (repo) => {
      const files = repoPaths(repo.root, paths);
      const withMarkers = files.filter((file) => {
        try {
          return hasConflictMarkers(fs.readFileSync(path.join(repo.root, file), "utf8"));
        } catch {
          return false; // Deleted as the resolution.
        }
      });
      if (withMarkers.length > 0 && !confirm) throw new ConfirmationRequiredError({ files: withMarkers });
      return ["add", "--", ...files];
    });
  }

  // ---------------------------------------------------------------- internals

  /** The repository holding the project's folder (FR-026 when there is none). */
  private async repo(projectId: number): Promise<Repo> {
    const project = this.projects.get(projectId);
    const dir = project.repositoryPath || project.workingDirectory;
    if (!dir || !isDirectory(dir)) {
      throw new GitUnavailableError("not-a-repository", "This project has no folder on disk");
    }
    const cached = this.resolved.get(projectId);
    if (cached && cached.dir === dir && fs.existsSync(cached.repo.gitDir)) {
      await this.runner.ensureGit();
      return cached.repo;
    }
    const result = await this.runner.run(dir, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { readOnly: true });
    if (result.exitCode !== 0) {
      throw new GitUnavailableError("not-a-repository", `${dir} is not inside a Git repository`);
    }
    const [root, gitDir] = result.stdout.trim().split(/\r?\n/).map((p) => path.resolve(p));
    const repo = { root, gitDir, key: root.toLowerCase() };
    this.resolved.set(projectId, { dir, repo });
    return repo;
  }

  private async statusOf(repo: Repo): Promise<RepositoryStatus> {
    const result = await this.read(repo, ["status", "--porcelain=v2", "-z", "--branch"]);
    const { branch, files } = parseStatus(result.stdout);
    return { root: repo.root, ...branch, operation: this.operationInProgress(repo), files };
  }

  /** From the files Git leaves in its directory, never from message text (research.md). */
  private operationInProgress(repo: Repo): InProgress {
    const has = (name: string) => fs.existsSync(path.join(repo.gitDir, name));
    if (has("rebase-merge") || has("rebase-apply")) return "rebase";
    if (has("MERGE_HEAD")) return "merge";
    if (has("CHERRY_PICK_HEAD")) return "cherry-pick";
    if (has("REVERT_HEAD")) return "revert";
    return null;
  }

  private async inProgress(repo: Repo): Promise<string> {
    const operation = this.operationInProgress(repo);
    if (!operation) throw new GitArgumentError("No merge, rebase, cherry-pick or revert is in progress");
    return operation;
  }

  private read(repo: Repo, args: string[], maxOutputBytes?: number): Promise<GitResult> {
    return this.runner.run(repo.root, args, { readOnly: true, maxOutputBytes });
  }

  private async branchName(repo: Repo, name: unknown): Promise<string> {
    const branch = plainValue(name, "Branch name");
    const check = await this.runner.run(repo.root, ["check-ref-format", "--branch", branch], { readOnly: true });
    if (check.exitCode !== 0) throw new GitArgumentError(`"${branch}" is not a valid branch name`);
    return branch;
  }

  /** Commits reachable from `from` but from none of `not` (which may include --exclude/--branches style options). */
  private async commitsIn(repo: Repo, from: string[], not: string[]): Promise<Commit[]> {
    const result = await this.read(repo, ["log", `--format=${LOG_FORMAT}`, "-n200", ...from, "--not", ...not, "--"]);
    return result.exitCode === 0 ? parseLog(result.stdout) : [];
  }

  private async defaultRemote(repo: Repo): Promise<string> {
    const remotes = parseRemotes((await this.read(repo, ["remote", "-v"])).stdout);
    const remote = remotes.find((r) => r.name === "origin") ?? remotes[0];
    if (!remote) throw new GitArgumentError("This repository has no remote to push to");
    return remote.name;
  }

  /** A short operation: runs to the end, then reports its outcome with the new status. */
  private async mutate(
    projectId: number,
    kind: string,
    args: (repo: Repo) => string[] | Promise<string[]>,
  ): Promise<{ operation: GitOperation; status: RepositoryStatus }> {
    const repo = await this.repo(projectId);
    this.assertIdle(repo.key);
    // Built before the operation starts, so a refusal (confirmation, invalid input) leaves no record.
    const command = await args(repo);
    const operation = this.begin(repo.key, projectId, kind);
    let result: GitResult;
    try {
      result = await this.runner.run(repo.root, command);
    } catch (error) {
      this.finish(operation, "failed", (error as Error).message);
      throw error;
    }
    const status = await this.statusOf(repo);
    this.finish(operation, outcomeOf(result, status), result.stdout + result.stderr, status);
    return { operation: summary(operation), status };
  }

  /** A long operation: returns its id at once; progress and the outcome arrive as events. */
  private async launch(projectId: number, kind: string, args: (repo: Repo) => Promise<string[]>): Promise<string> {
    const repo = await this.repo(projectId);
    this.assertIdle(repo.key);
    const command = await args(repo);
    const operation = this.begin(repo.key, projectId, kind);
    return this.follow(operation, repo.root, command, repo);
  }

  private async follow(operation: LiveOperation, cwd: string, args: string[], repo?: Repo): Promise<string> {
    let running;
    try {
      running = await this.runner.start(cwd, args, {
        onOutput: (text) => {
          operation.output = (operation.output + text).slice(-OUTPUT_TAIL_CHARS);
          // Git prints remote URLs in errors, credentials included.
          this.emit({ type: "git.output", operationId: operation.id, text: redactSecrets(text) });
        },
      });
    } catch (error) {
      this.finish(operation, "failed", (error as Error).message);
      throw error;
    }
    operation.cancel = running.cancel;
    void running.result.then(async (result) => {
      const status = repo ? await this.statusOf(repo).catch(() => undefined) : undefined;
      this.finish(operation, outcomeOf(result, status), "", status);
    });
    return operation.id;
  }

  private assertIdle(key: string): void {
    const running = this.running.get(key);
    if (running) throw new OperationInProgressError(summary(running));
  }

  private begin(key: string, projectId: number | null, kind: string): LiveOperation {
    this.assertIdle(key);
    const operation: LiveOperation = {
      id: randomUUID(),
      key,
      projectId,
      kind,
      state: "running",
      outcome: null,
      output: "",
      conflicts: [],
      startedAt: new Date().toISOString(),
      endedAt: null,
    };
    this.running.set(key, operation);
    this.byId.set(operation.id, operation);
    this.emit({ type: "git.operation", operation: summary(operation) });
    return operation;
  }

  private finish(operation: LiveOperation, outcome: OperationOutcome, output: string, status?: RepositoryStatus): void {
    operation.state = "finished";
    operation.outcome = outcome;
    operation.endedAt = new Date().toISOString();
    if (output) operation.output = (operation.output + output).slice(-OUTPUT_TAIL_CHARS);
    operation.conflicts = status?.files.filter((f) => f.conflicted).map((f) => f.path) ?? [];
    delete operation.cancel;
    if (this.running.get(operation.key) === operation) this.running.delete(operation.key);
    const recent = [operation, ...(this.recent.get(operation.key) ?? [])];
    for (const dropped of recent.splice(RECENT_OPERATIONS)) this.byId.delete(dropped.id);
    this.recent.set(operation.key, recent);
    this.emit({ type: "git.operation", operation: summary(operation) });
  }
}

/** Conflicts are read from the repository's state afterwards, not from Git's wording. */
function outcomeOf(result: GitResult, status?: RepositoryStatus): OperationOutcome {
  if (result.cancelled) return "cancelled";
  if (result.exitCode === 0) return "succeeded";
  if (status && (status.operation !== null || status.files.some((f) => f.conflicted))) return "conflicts";
  return "failed";
}

/** What leaves the backend: the output with any credentials in it masked. */
function summary(operation: LiveOperation | GitOperation): GitOperation {
  const { id, projectId, kind, state, outcome, output, conflicts, clonedPath, startedAt, endedAt } = operation;
  return { id, projectId, kind, state, outcome, output: redactSecrets(output), conflicts, clonedPath, startedAt, endedAt };
}

function stashRef(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new GitArgumentError("A stash index is required");
  return `stash@{${index}}`;
}

/** "origin/main" → ["origin", "main"]; remote names cannot contain "/", branch names can. */
function splitUpstream(upstream: string | null): [string, string] | null {
  if (!upstream) return null;
  const slash = upstream.indexOf("/");
  return slash > 0 ? [upstream.slice(0, slash), upstream.slice(slash + 1)] : null;
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
