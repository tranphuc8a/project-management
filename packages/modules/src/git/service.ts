import { createHash } from 'node:crypto';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GitCli,
  GitInvalidCursorError,
  parseStatusPorcelainV2,
  readBlame,
  readCommitDetail,
  readCompare,
  readConflicts,
  readGraph,
  readRepoState,
  readReflog,
  readStashDetail,
  readStashList,
  type GitCliOptions,
} from '@dwp/host';
import {
  GitOperationRequestSchema,
  type GitBlame,
  type GitBranchList,
  type GitCommitDetail,
  type GitCompare,
  type GitConfirmation,
  type GitConflicts,
  type GitDiff,
  type GitGraph,
  type GitHistory,
  type GitMergeStrategy,
  type GitRebaseOnConflict,
  type GitRebaseTodoItem,
  type GitReflog,
  type GitRepoState,
  type GitResetMode,
  type GitStashDetail,
  type GitStashEntry,
  type GitConflictResolution,
  type GitOperationDescription,
  type GitOperationRequest,
  type GitOperationResult,
  type GitRemote,
  type GitPullMode,
  type GitStatus,
  type GitTag,
} from '@dwp/contracts';
import { RepoNotFoundError, type ProjectRecord } from '@dwp/storage';
import { ProjectNotFoundError } from '../projects/service';
import type { GitTarget } from './target';
import { ConfirmationTokenStore } from './confirmation';
import {
  ConfirmationRequiredError,
  GitServiceError,
  type ConfirmationFailureReason,
} from './errors';
import { isDestructiveOperation } from './operations';
import { resolveRepoPaths } from './paths';
import { assertPlainName, resolveCommit } from './planners';
import { failure, planOperation, type OperationPlan, type PlanContext } from './plan';

export * from './confirmation';
export * from './errors';
export * from './operations';
export * from './paths';
export * from './target';

export interface GitServiceOptions {
  projects: { getProject(id: string): ProjectRecord | null };
  /** Registered repositories (`{ repoId }` targets); absent in embedders that only use projects. */
  repos?: { getRepo(id: string): { path: string } | null };
  /** Passed to every {@link GitCli}; tests use it to isolate git configuration. */
  git?: GitCliOptions;
  now?: () => number;
  /** Lifetime of a confirmation token. */
  confirmationTtlMs?: number;
  maxDiffBytes?: number;
  /** Timeout for fetch, pull, push and rebase. */
  networkTimeoutMs?: number;
}

const DEFAULT_CONFIRMATION_TTL_MS = 60_000;
const DEFAULT_NETWORK_TIMEOUT_MS = 120_000;
const MAX_HASHED_FILE_BYTES = 32 * 1024 * 1024;

/** Digest of one working-tree entry, so that editing a file after the preview invalidates the token. */
async function digestEntry(root: string, path: string): Promise<string> {
  try {
    const absolute = join(root, path);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) return `link:${await readlink(absolute)}`;
    if (info.isDirectory()) return 'dir';
    if (info.size > MAX_HASHED_FILE_BYTES) return `big:${info.size}:${info.mtimeMs}`;
    return `file:${createHash('sha256')
      .update(await readFile(absolute))
      .digest('hex')}`;
  } catch {
    return 'missing';
  }
}

interface ResolvedTarget {
  path: string;
  /** Lock and confirmation-token scope: the folder, shared by a project and a repository. */
  key: string;
  /** Repository targets never guess a remote or branch. */
  strict: boolean;
}

export class GitService {
  private readonly options: GitServiceOptions;
  private readonly tokens: ConfirmationTokenStore;
  private readonly now: () => number;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(options: GitServiceOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.tokens = new ConfirmationTokenStore(
      this.now,
      options.confirmationTtlMs ?? DEFAULT_CONFIRMATION_TTL_MS,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------------------------

  async status(target: GitTarget): Promise<GitStatus> {
    return this.read(target, (cli) => cli.status());
  }

  async history(
    target: GitTarget,
    query: { limit?: number; offset?: number } = {},
  ): Promise<GitHistory> {
    return this.read(target, (cli) => cli.log(query));
  }

  async diff(
    target: GitTarget,
    query: { path?: string; staged?: boolean; untracked?: boolean } = {},
  ): Promise<GitDiff> {
    return this.read(target, async (cli) => {
      const [spec] = query.path === undefined ? [] : await resolveRepoPaths(cli.root, [query.path]);
      return cli.diff({
        ...(spec === undefined || spec === '.' ? {} : { path: spec }),
        staged: query.staged ?? false,
        ...(query.untracked ? { untracked: true } : {}),
        ...(this.options.maxDiffBytes === undefined ? {} : { maxBytes: this.options.maxDiffBytes }),
      });
    });
  }

  async branches(target: GitTarget): Promise<GitBranchList> {
    return this.read(target, (cli) => cli.branches());
  }

  async remotes(target: GitTarget): Promise<GitRemote[]> {
    return this.read(target, (cli) => cli.remotes());
  }

  // --- advanced reads: graph, commit detail, compare, reflog, stash, conflicts, state ---------

  /** Commits in topological order with the lane data needed to draw them (see docs/21). */
  async graph(
    target: GitTarget,
    query: {
      limit?: number;
      offset?: number;
      cursor?: string;
      branches?: readonly string[];
      all?: boolean;
      since?: string;
      stats?: boolean;
    } = {},
  ): Promise<GitGraph> {
    return this.read(target, async (cli) => {
      const revisions: string[] = [];
      for (const name of query.branches ?? []) revisions.push(await resolveRefName(cli, name));
      try {
        return await readGraph(cli, {
          limit: query.limit ?? 200,
          offset: query.offset ?? 0,
          revisions,
          all: query.all ?? false,
          stats: query.stats ?? false,
          ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
          ...(query.since === undefined ? {} : { since: query.since }),
        });
      } catch (error) {
        if (error instanceof GitInvalidCursorError) {
          throw new GitServiceError('INVALID_ARGUMENT', error.message);
        }
        throw error;
      }
    });
  }

  async commitDetail(
    target: GitTarget,
    sha: string,
    query: { path?: string } = {},
  ): Promise<GitCommitDetail> {
    return this.read(target, async (cli) => {
      const full = await resolveCommit(cli, sha);
      const [spec] = query.path === undefined ? [] : await resolveRepoPaths(cli.root, [query.path]);
      return readCommitDetail(cli, full, {
        ...(spec === undefined || spec === '.' ? {} : { path: spec }),
        ...(this.options.maxDiffBytes === undefined ? {} : { maxBytes: this.options.maxDiffBytes }),
      });
    });
  }

  async compare(
    target: GitTarget,
    query: { base: string; head: string; path?: string; threeDot?: boolean },
  ): Promise<GitCompare> {
    return this.read(target, async (cli) => {
      const [baseSha, headSha] = [
        await resolveCommit(cli, query.base),
        await resolveCommit(cli, query.head),
      ];
      const [spec] = query.path === undefined ? [] : await resolveRepoPaths(cli.root, [query.path]);
      return readCompare(cli, {
        base: query.base,
        head: query.head,
        baseSha,
        headSha,
        threeDot: query.threeDot ?? false,
        ...(spec === undefined || spec === '.' ? {} : { path: spec }),
        ...(this.options.maxDiffBytes === undefined ? {} : { maxBytes: this.options.maxDiffBytes }),
      });
    });
  }

  async reflog(
    target: GitTarget,
    query: { limit?: number; ref?: string } = {},
  ): Promise<GitReflog> {
    return this.read(target, async (cli) => {
      const ref = query.ref ?? 'HEAD';
      assertPlainName(ref, 'reference');
      if (
        ref !== 'HEAD' &&
        (await cli.run(['rev-parse', '--verify', '--quiet', ref])).exitCode !== 0
      ) {
        throw new GitServiceError('REF_NOT_FOUND', `Reference not found: ${ref}`);
      }
      return readReflog(cli, ref, Math.min(Math.max(Math.trunc(query.limit ?? 100), 1), 500));
    });
  }

  async stashList(target: GitTarget): Promise<GitStashEntry[]> {
    return this.read(target, (cli) => readStashList(cli));
  }

  async stashShow(
    target: GitTarget,
    index: number,
    query: { path?: string } = {},
  ): Promise<GitStashDetail> {
    return this.read(target, async (cli) => {
      const entry = (await readStashList(cli)).find((candidate) => candidate.index === index);
      if (!entry) {
        throw new GitServiceError('STASH_NOT_FOUND', `Stash entry not found: stash@{${index}}`);
      }
      const [spec] = query.path === undefined ? [] : await resolveRepoPaths(cli.root, [query.path]);
      return readStashDetail(cli, entry, {
        ...(spec === undefined || spec === '.' ? {} : { path: spec }),
        ...(this.options.maxDiffBytes === undefined ? {} : { maxBytes: this.options.maxDiffBytes }),
      });
    });
  }

  /** Unresolved paths with their base / ours / theirs content. */
  async conflicts(target: GitTarget): Promise<GitConflicts> {
    return this.read(target, async (cli) => readConflicts(cli, await readRepoState(cli)));
  }

  async repoState(target: GitTarget): Promise<GitRepoState> {
    return this.read(target, (cli) => readRepoState(cli));
  }

  async blame(target: GitTarget, query: { path: string; rev?: string }): Promise<GitBlame> {
    return this.read(target, async (cli) => {
      const rev = query.rev ?? 'HEAD';
      const sha = await resolveCommit(cli, rev);
      const [spec] = await resolveRepoPaths(cli.root, [query.path]);
      const path = spec ?? '.';
      if (path === '.' || (await cli.run(['cat-file', '-e', `${sha}:${path}`])).exitCode !== 0) {
        throw new GitServiceError('REF_NOT_FOUND', `${query.path} does not exist at ${rev}.`);
      }
      return readBlame(cli, { sha, rev, path });
    });
  }

  // -------------------------------------------------------------------------------------------
  // Safe operations
  // -------------------------------------------------------------------------------------------

  stage(target: GitTarget, paths: readonly string[]): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'stage', paths: [...paths] });
  }

  unstage(target: GitTarget, paths: readonly string[]): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'unstage', paths: [...paths] });
  }

  /** `amend: true` rewrites history and therefore needs `confirmation`. */
  commit(
    target: GitTarget,
    input: {
      message?: string;
      amend?: boolean;
      allowEmpty?: boolean;
      signoff?: boolean;
      confirmation?: GitConfirmation;
    },
  ): Promise<GitOperationResult> {
    return input.amend
      ? this.perform(
          target,
          {
            operation: 'amend',
            ...(input.message === undefined ? {} : { message: input.message }),
          },
          input.confirmation,
        )
      : this.perform(target, {
          operation: 'commit',
          message: input.message ?? '',
          ...(input.allowEmpty === undefined ? {} : { allowEmpty: input.allowEmpty }),
          ...(input.signoff === undefined ? {} : { signoff: input.signoff }),
        });
  }

  createBranch(
    target: GitTarget,
    input: { name: string; from?: string; checkout?: boolean },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'createBranch',
      name: input.name,
      ...(input.from === undefined ? {} : { from: input.from }),
      checkout: input.checkout ?? false,
    });
  }

  /**
   * Switches branch. Refused with `DirtyWorkingTreeError` while tracked files have uncommitted
   * changes; `force: true` discards them and needs `confirmation`.
   */
  checkout(
    target: GitTarget,
    input: { ref: string; force?: boolean; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return input.force
      ? this.perform(target, { operation: 'checkoutForce', ref: input.ref }, input.confirmation)
      : this.perform(target, { operation: 'checkout', ref: input.ref });
  }

  fetch(
    target: GitTarget,
    input: { remote?: string; branch?: string; tags?: boolean; prune?: boolean } = {},
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'fetch',
      ...(input.remote === undefined ? {} : { remote: input.remote }),
      ...(input.branch === undefined ? {} : { branch: input.branch }),
      ...(input.tags === undefined ? {} : { tags: input.tags }),
      prune: input.prune ?? false,
    });
  }

  /**
   * Fast-forward by default. `mode: 'rebase'` rewrites local commits and needs `confirmation`.
   * Repository targets must name `remote` and `branch`.
   */
  pull(
    target: GitTarget,
    input: {
      remote?: string;
      branch?: string;
      mode?: GitPullMode;
      confirmation?: GitConfirmation;
    } = {},
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      {
        operation: 'pull',
        ...(input.remote === undefined ? {} : { remote: input.remote }),
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.mode === undefined ? {} : { mode: input.mode }),
      },
      input.confirmation,
    );
  }

  push(
    target: GitTarget,
    input: { remote?: string; branch?: string; setUpstream?: boolean; tags?: boolean } = {},
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'push',
      ...(input.remote === undefined ? {} : { remote: input.remote }),
      ...(input.branch === undefined ? {} : { branch: input.branch }),
      setUpstream: input.setUpstream ?? false,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    });
  }

  // --- remotes, branch renames, tags ---------------------------------------------------------

  async tags(target: GitTarget): Promise<GitTag[]> {
    return this.read(target, (cli) => cli.tags());
  }

  addRemote(
    target: GitTarget,
    input: { name: string; url: string; pushUrl?: string },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'remoteAdd',
      name: input.name,
      url: input.url,
      ...(input.pushUrl === undefined ? {} : { pushUrl: input.pushUrl }),
    });
  }

  renameRemote(target: GitTarget, input: { name: string; newName: string }) {
    return this.perform(target, { operation: 'remoteRename', ...input });
  }

  setRemoteUrl(
    target: GitTarget,
    input: { name: string; url: string; push?: boolean },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'remoteSetUrl',
      name: input.name,
      url: input.url,
      ...(input.push === undefined ? {} : { push: input.push }),
    });
  }

  /** Needs `confirmation`: the remote-tracking branches of it are deleted locally. */
  removeRemote(
    target: GitTarget,
    input: { name: string; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      { operation: 'remoteRemove', name: input.name },
      input.confirmation,
    );
  }

  renameBranch(target: GitTarget, input: { branch: string; newName: string }) {
    return this.perform(target, { operation: 'renameBranch', ...input });
  }

  /** Omit `remote` and `remoteBranch` to unset the upstream. */
  setUpstream(
    target: GitTarget,
    input: { branch: string; remote?: string; remoteBranch?: string },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'setUpstream',
      branch: input.branch,
      ...(input.remote === undefined ? {} : { remote: input.remote }),
      ...(input.remoteBranch === undefined ? {} : { remoteBranch: input.remoteBranch }),
    });
  }

  /** A `message` makes the tag annotated. */
  createTag(
    target: GitTarget,
    input: { name: string; ref?: string; message?: string },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'tagCreate',
      name: input.name,
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      ...(input.message === undefined ? {} : { message: input.message }),
    });
  }

  deleteTag(target: GitTarget, input: { name: string }): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'tagDelete', name: input.name });
  }

  pushTag(target: GitTarget, input: { remote: string; name: string }): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'tagPush', ...input });
  }

  /** `force: true` deletes unmerged commits too and needs `confirmation`. */
  deleteBranch(
    target: GitTarget,
    input: { branch: string; force?: boolean; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return input.force
      ? this.perform(
          target,
          { operation: 'deleteBranchForce', branch: input.branch },
          input.confirmation,
        )
      : this.perform(target, { operation: 'deleteBranch', branch: input.branch });
  }

  // -------------------------------------------------------------------------------------------
  // Destructive / history-rewriting operations: all need `confirmation`
  // -------------------------------------------------------------------------------------------

  discardChanges(
    target: GitTarget,
    input: { paths: readonly string[]; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      { operation: 'discardChanges', paths: [...input.paths] },
      input.confirmation,
    );
  }

  resetHard(
    target: GitTarget,
    input: { ref: string; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'resetHard', ref: input.ref }, input.confirmation);
  }

  cleanUntracked(
    target: GitTarget,
    input: { paths?: readonly string[]; confirmation?: GitConfirmation } = {},
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      { operation: 'cleanUntracked', ...(input.paths ? { paths: [...input.paths] } : {}) },
      input.confirmation,
    );
  }

  forcePush(
    target: GitTarget,
    input: { remote?: string; branch?: string; confirmation?: GitConfirmation } = {},
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      {
        operation: 'forcePush',
        ...(input.remote === undefined ? {} : { remote: input.remote }),
        ...(input.branch === undefined ? {} : { branch: input.branch }),
      },
      input.confirmation,
    );
  }

  /** `onConflict: 'stop'` keeps a conflicting rebase in progress; the default `abort` undoes it. */
  rebase(
    target: GitTarget,
    input: { onto: string; onConflict?: GitRebaseOnConflict; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      {
        operation: 'rebase',
        onto: input.onto,
        ...(input.onConflict === undefined ? {} : { onConflict: input.onConflict }),
      },
      input.confirmation,
    );
  }

  /**
   * Rewrites the commits of `onto..HEAD` following `todo` (see `docs/21-git-advanced-contract.md`).
   * Needs `confirmation`; runs without any editor.
   */
  rebaseInteractive(
    target: GitTarget,
    input: {
      onto: string;
      todo: readonly GitRebaseTodoItem[];
      onConflict?: GitRebaseOnConflict;
      confirmation?: GitConfirmation;
    },
  ): Promise<GitOperationResult> {
    return this.perform(
      target,
      {
        operation: 'rebaseInteractive',
        onto: input.onto,
        todo: [...input.todo],
        ...(input.onConflict === undefined ? {} : { onConflict: input.onConflict }),
      },
      input.confirmation,
    );
  }

  /** `mode: 'hard'` also discards uncommitted changes; every mode needs `confirmation`. */
  reset(
    target: GitTarget,
    input: { ref: string; mode: GitResetMode; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    const operation = { soft: 'resetSoft', mixed: 'resetMixed', hard: 'resetHard' }[input.mode] as
      'resetSoft' | 'resetMixed' | 'resetHard';
    return this.perform(target, { operation, ref: input.ref }, input.confirmation);
  }

  stashDrop(
    target: GitTarget,
    input: { index: number; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'stashDrop', index: input.index }, input.confirmation);
  }

  // -------------------------------------------------------------------------------------------
  // Advanced safe operations: merge, cherry-pick, revert, stash, conflicts
  // -------------------------------------------------------------------------------------------

  merge(
    target: GitTarget,
    input: { ref: string; strategy?: GitMergeStrategy; message?: string; squash?: boolean },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'merge',
      ref: input.ref,
      ...(input.strategy === undefined ? {} : { strategy: input.strategy }),
      ...(input.message === undefined ? {} : { message: input.message }),
      ...(input.squash === undefined ? {} : { squash: input.squash }),
    });
  }

  cherryPick(
    target: GitTarget,
    input: { shas: readonly string[]; noCommit?: boolean; mainline?: number },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'cherryPick',
      shas: [...input.shas],
      ...(input.noCommit === undefined ? {} : { noCommit: input.noCommit }),
      ...(input.mainline === undefined ? {} : { mainline: input.mainline }),
    });
  }

  revert(
    target: GitTarget,
    input: { sha: string; noCommit?: boolean; mainline?: number },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'revert',
      sha: input.sha,
      ...(input.noCommit === undefined ? {} : { noCommit: input.noCommit }),
      ...(input.mainline === undefined ? {} : { mainline: input.mainline }),
    });
  }

  /** Continues the merge, rebase, cherry-pick or revert in progress. */
  continueOperation(target: GitTarget): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'operationContinue' });
  }

  skipOperation(target: GitTarget): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'operationSkip' });
  }

  abortOperation(target: GitTarget): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'operationAbort' });
  }

  stash(
    target: GitTarget,
    input: { message?: string; includeUntracked?: boolean; keepIndex?: boolean } = {},
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'stashPush',
      ...(input.message === undefined ? {} : { message: input.message }),
      ...(input.includeUntracked === undefined ? {} : { includeUntracked: input.includeUntracked }),
      ...(input.keepIndex === undefined ? {} : { keepIndex: input.keepIndex }),
    });
  }

  stashApply(target: GitTarget, input: { index: number }): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'stashApply', index: input.index });
  }

  stashPop(target: GitTarget, input: { index: number }): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'stashPop', index: input.index });
  }

  stashBranch(
    target: GitTarget,
    input: { index: number; name: string },
  ): Promise<GitOperationResult> {
    return this.perform(target, { operation: 'stashBranch', ...input });
  }

  /** `manual` needs `content`; unless `markResolved` is false it must be free of conflict markers. */
  resolveConflict(
    target: GitTarget,
    input: {
      path: string;
      resolution: GitConflictResolution;
      content?: string;
      markResolved?: boolean;
    },
  ): Promise<GitOperationResult> {
    return this.perform(target, {
      operation: 'resolveConflict',
      path: input.path,
      resolution: input.resolution,
      ...(input.content === undefined ? {} : { content: input.content }),
      ...(input.markResolved === undefined ? {} : { markResolved: input.markResolved }),
    });
  }

  // -------------------------------------------------------------------------------------------
  // Describe + confirm
  // -------------------------------------------------------------------------------------------

  /**
   * Says what an operation would do without doing it. For destructive operations the result carries
   * a single-use `confirmationToken`, bound to this exact operation and to the repository state
   * right now; it expires quickly and stops working once anything relevant changes.
   */
  async describeOperation(
    target: GitTarget,
    request: GitOperationRequest,
  ): Promise<GitOperationDescription> {
    const parsed = GitOperationRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        parsed.error.issues[0]?.message ?? 'Invalid request.',
      );
    }
    return this.withContext(target, async (ctx, key) => {
      const plan = await planOperation(ctx, parsed.data);
      return this.describe(key, plan, await this.fingerprint(ctx));
    });
  }

  /**
   * Runs any operation by its wire request. Destructive operations need a valid `confirmation`
   * (see {@link describeOperation}); otherwise `ConfirmationRequiredError` carries a fresh token.
   */
  async executeOperation(
    target: GitTarget,
    request: GitOperationRequest,
    confirmation?: GitConfirmation,
  ): Promise<GitOperationResult> {
    const parsed = GitOperationRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        parsed.error.issues[0]?.message ?? 'Invalid request.',
      );
    }
    return this.perform(target, parsed.data, confirmation);
  }

  // -------------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------------

  /**
   * Finds the folder a target stands for. Locks and confirmation tokens are keyed by that folder,
   * so a project and a repository registered for the same directory share both.
   */
  private resolve(target: GitTarget): ResolvedTarget {
    if (typeof target === 'string' || 'projectId' in target) {
      const projectId = typeof target === 'string' ? target : target.projectId;
      const project = this.options.projects.getProject(projectId);
      if (!project) throw new ProjectNotFoundError(projectId);
      return { path: project.path, key: project.path, strict: false };
    }
    const repo = this.options.repos?.getRepo(target.repoId) ?? null;
    if (!repo) throw new RepoNotFoundError(target.repoId);
    return { path: repo.path, key: repo.path, strict: true };
  }

  private open(resolved: ResolvedTarget): Promise<GitCli> {
    return GitCli.open(resolved.path, this.options.git);
  }

  private async read<T>(target: GitTarget, work: (cli: GitCli) => Promise<T>): Promise<T> {
    const cli = await this.open(this.resolve(target));
    try {
      return await work(cli);
    } catch (error) {
      return failure(error);
    }
  }

  /** Serialises mutating work per folder so validation and execution see the same state. */
  private async exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.locks.set(key, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === next) this.locks.delete(key);
    }
  }

  private async withContext<T>(
    target: GitTarget,
    work: (ctx: PlanContext, key: string) => Promise<T>,
  ): Promise<T> {
    const resolved = this.resolve(target);
    return this.exclusive(resolved.key, async () => {
      const cli = await this.open(resolved);
      try {
        const statusRaw = await cli.statusRaw();
        const ctx: PlanContext = {
          cli,
          statusRaw,
          status: parseStatusPorcelainV2(statusRaw),
          headOid: await cli.headOid(),
          repoState: await readRepoState(cli),
          networkTimeoutMs: this.options.networkTimeoutMs ?? DEFAULT_NETWORK_TIMEOUT_MS,
          strict: resolved.strict,
        };
        return await work(ctx, resolved.key);
      } catch (error) {
        try {
          return failure(error);
        } catch (converted) {
          await this.attachRepoState(cli, converted);
          throw converted;
        }
      }
    });
  }

  /** Tells the client when a failed operation left the repository mid-way (merge, rebase, ...). */
  private async attachRepoState(cli: GitCli, error: unknown): Promise<void> {
    if (!(error instanceof GitServiceError) || error.repoState !== undefined) return;
    if (error instanceof ConfirmationRequiredError) return;
    try {
      const state = await readRepoState(cli);
      if (state.state !== 'idle') error.repoState = state;
    } catch {
      // The state is extra information; never hide the original error.
    }
  }

  /**
   * State the user is shown: status (object ids of HEAD and the index included), every ref, and
   * the content of each changed or untracked file.
   */
  private async fingerprint(ctx: PlanContext): Promise<string> {
    const hash = createHash('sha256');
    hash.update(ctx.statusRaw);
    hash.update('\0');
    hash.update(JSON.stringify([ctx.repoState.state, ctx.repoState.step, ctx.repoState.head]));
    hash.update('\0');
    hash.update(await ctx.cli.refsSnapshot());
    const paths = new Set<string>([
      ...ctx.status.staged.flatMap(({ path }) => [path]),
      ...ctx.status.unstaged.map(({ path }) => path),
      ...ctx.status.untracked,
      ...ctx.status.conflicts.map(({ path }) => path),
    ]);
    for (const path of [...paths].sort()) {
      hash.update(`\0${path}\0${await digestEntry(ctx.cli.root, path)}`);
    }
    return hash.digest('hex');
  }

  private describe(key: string, plan: OperationPlan, fingerprint: string): GitOperationDescription {
    const destructive = isDestructiveOperation(plan.operation);
    const issued = destructive
      ? this.tokens.issue({
          projectId: key,
          operation: plan.operation,
          binding: plan.binding,
          fingerprint,
        })
      : null;
    return {
      operation: plan.operation,
      destructive,
      summary: plan.summary,
      affectedFiles: plan.affectedFiles,
      consequences: plan.consequences,
      confirmationToken: issued?.token ?? null,
      expiresAt: issued ? new Date(issued.expiresAt).toISOString() : null,
    };
  }

  private perform(
    target: GitTarget,
    request: GitOperationRequest,
    confirmation?: GitConfirmation,
  ): Promise<GitOperationResult> {
    return this.withContext(target, async (ctx, key) => {
      const plan = await planOperation(ctx, request);
      if (!isDestructiveOperation(plan.operation)) return plan.run();

      const fingerprint = await this.fingerprint(ctx);
      let reason: ConfirmationFailureReason = 'missing';
      if (confirmation?.token) {
        const verdict = this.tokens.consume(confirmation.token, {
          projectId: key,
          operation: plan.operation,
          binding: plan.binding,
          fingerprint,
        });
        if (verdict === 'ok') return plan.run();
        reason = verdict;
      }
      // Nothing has been changed: hand back the consequences together with a fresh token.
      throw new ConfirmationRequiredError(reason, this.describe(key, plan, fingerprint));
    });
  }
}

/** `refs/heads/x`, `refs/remotes/o/x` or `refs/tags/x` for a user-supplied branch/tag name. */
async function resolveRefName(cli: GitCli, name: string): Promise<string> {
  assertPlainName(name, 'branch name');
  for (const prefix of ['refs/heads/', 'refs/remotes/', 'refs/tags/']) {
    const found = await cli.run(['rev-parse', '--verify', '--quiet', `${prefix}${name}`]);
    if (found.exitCode === 0) return `${prefix}${name}`;
  }
  throw new GitServiceError('REF_NOT_FOUND', `Branch not found: ${name}`);
}
