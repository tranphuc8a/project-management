import { createHash } from 'node:crypto';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { GitCli, parseStatusPorcelainV2, type GitCliOptions } from '@dwp/host';
import {
  GitOperationRequestSchema,
  type GitBranchList,
  type GitConfirmation,
  type GitDiff,
  type GitHistory,
  type GitOperationDescription,
  type GitOperationRequest,
  type GitOperationResult,
  type GitRemote,
  type GitStatus,
} from '@dwp/contracts';
import type { ProjectRecord } from '@dwp/storage';
import { ProjectNotFoundError } from '../projects/service';
import { ConfirmationTokenStore } from './confirmation';
import {
  ConfirmationRequiredError,
  GitServiceError,
  type ConfirmationFailureReason,
} from './errors';
import { isDestructiveOperation } from './operations';
import { resolveRepoPaths } from './paths';
import { failure, planOperation, type OperationPlan, type PlanContext } from './planners';

export * from './confirmation';
export * from './errors';
export * from './operations';
export * from './paths';

export interface GitServiceOptions {
  projects: { getProject(id: string): ProjectRecord | null };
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

  async status(projectId: string): Promise<GitStatus> {
    return this.read(projectId, (cli) => cli.status());
  }

  async history(
    projectId: string,
    query: { limit?: number; offset?: number } = {},
  ): Promise<GitHistory> {
    return this.read(projectId, (cli) => cli.log(query));
  }

  async diff(projectId: string, query: { path?: string; staged?: boolean } = {}): Promise<GitDiff> {
    return this.read(projectId, async (cli) => {
      const [spec] = query.path === undefined ? [] : await resolveRepoPaths(cli.root, [query.path]);
      return cli.diff({
        ...(spec === undefined || spec === '.' ? {} : { path: spec }),
        staged: query.staged ?? false,
        ...(this.options.maxDiffBytes === undefined ? {} : { maxBytes: this.options.maxDiffBytes }),
      });
    });
  }

  async branches(projectId: string): Promise<GitBranchList> {
    return this.read(projectId, (cli) => cli.branches());
  }

  async remotes(projectId: string): Promise<GitRemote[]> {
    return this.read(projectId, (cli) => cli.remotes());
  }

  // -------------------------------------------------------------------------------------------
  // Safe operations
  // -------------------------------------------------------------------------------------------

  stage(projectId: string, paths: readonly string[]): Promise<GitOperationResult> {
    return this.perform(projectId, { operation: 'stage', paths: [...paths] });
  }

  unstage(projectId: string, paths: readonly string[]): Promise<GitOperationResult> {
    return this.perform(projectId, { operation: 'unstage', paths: [...paths] });
  }

  /** `amend: true` rewrites history and therefore needs `confirmation`. */
  commit(
    projectId: string,
    input: { message?: string; amend?: boolean; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return input.amend
      ? this.perform(
          projectId,
          {
            operation: 'amend',
            ...(input.message === undefined ? {} : { message: input.message }),
          },
          input.confirmation,
        )
      : this.perform(projectId, { operation: 'commit', message: input.message ?? '' });
  }

  createBranch(
    projectId: string,
    input: { name: string; from?: string; checkout?: boolean },
  ): Promise<GitOperationResult> {
    return this.perform(projectId, {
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
    projectId: string,
    input: { ref: string; force?: boolean; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return input.force
      ? this.perform(projectId, { operation: 'checkoutForce', ref: input.ref }, input.confirmation)
      : this.perform(projectId, { operation: 'checkout', ref: input.ref });
  }

  fetch(
    projectId: string,
    input: { remote?: string; prune?: boolean } = {},
  ): Promise<GitOperationResult> {
    return this.perform(projectId, {
      operation: 'fetch',
      ...(input.remote === undefined ? {} : { remote: input.remote }),
      prune: input.prune ?? false,
    });
  }

  pull(projectId: string, input: { remote?: string } = {}): Promise<GitOperationResult> {
    return this.perform(projectId, {
      operation: 'pull',
      ...(input.remote === undefined ? {} : { remote: input.remote }),
    });
  }

  push(
    projectId: string,
    input: { remote?: string; branch?: string; setUpstream?: boolean } = {},
  ): Promise<GitOperationResult> {
    return this.perform(projectId, {
      operation: 'push',
      ...(input.remote === undefined ? {} : { remote: input.remote }),
      ...(input.branch === undefined ? {} : { branch: input.branch }),
      setUpstream: input.setUpstream ?? false,
    });
  }

  /** `force: true` deletes unmerged commits too and needs `confirmation`. */
  deleteBranch(
    projectId: string,
    input: { branch: string; force?: boolean; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return input.force
      ? this.perform(
          projectId,
          { operation: 'deleteBranchForce', branch: input.branch },
          input.confirmation,
        )
      : this.perform(projectId, { operation: 'deleteBranch', branch: input.branch });
  }

  // -------------------------------------------------------------------------------------------
  // Destructive / history-rewriting operations: all need `confirmation`
  // -------------------------------------------------------------------------------------------

  discardChanges(
    projectId: string,
    input: { paths: readonly string[]; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(
      projectId,
      { operation: 'discardChanges', paths: [...input.paths] },
      input.confirmation,
    );
  }

  resetHard(
    projectId: string,
    input: { ref: string; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(projectId, { operation: 'resetHard', ref: input.ref }, input.confirmation);
  }

  cleanUntracked(
    projectId: string,
    input: { paths?: readonly string[]; confirmation?: GitConfirmation } = {},
  ): Promise<GitOperationResult> {
    return this.perform(
      projectId,
      { operation: 'cleanUntracked', ...(input.paths ? { paths: [...input.paths] } : {}) },
      input.confirmation,
    );
  }

  forcePush(
    projectId: string,
    input: { remote?: string; branch?: string; confirmation?: GitConfirmation } = {},
  ): Promise<GitOperationResult> {
    return this.perform(
      projectId,
      {
        operation: 'forcePush',
        ...(input.remote === undefined ? {} : { remote: input.remote }),
        ...(input.branch === undefined ? {} : { branch: input.branch }),
      },
      input.confirmation,
    );
  }

  rebase(
    projectId: string,
    input: { onto: string; confirmation?: GitConfirmation },
  ): Promise<GitOperationResult> {
    return this.perform(projectId, { operation: 'rebase', onto: input.onto }, input.confirmation);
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
    projectId: string,
    request: GitOperationRequest,
  ): Promise<GitOperationDescription> {
    const parsed = GitOperationRequestSchema.safeParse(request);
    if (!parsed.success) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        parsed.error.issues[0]?.message ?? 'Invalid request.',
      );
    }
    return this.withContext(projectId, async (ctx) => {
      const plan = await planOperation(ctx, parsed.data);
      return this.describe(projectId, plan, await this.fingerprint(ctx));
    });
  }

  /**
   * Runs any operation by its wire request. Destructive operations need a valid `confirmation`
   * (see {@link describeOperation}); otherwise `ConfirmationRequiredError` carries a fresh token.
   */
  async executeOperation(
    projectId: string,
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
    return this.perform(projectId, parsed.data, confirmation);
  }

  // -------------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------------

  private requireProject(projectId: string): ProjectRecord {
    const project = this.options.projects.getProject(projectId);
    if (!project) throw new ProjectNotFoundError(projectId);
    return project;
  }

  private open(projectId: string): Promise<GitCli> {
    return GitCli.open(this.requireProject(projectId).path, this.options.git);
  }

  private async read<T>(projectId: string, work: (cli: GitCli) => Promise<T>): Promise<T> {
    const cli = await this.open(projectId);
    try {
      return await work(cli);
    } catch (error) {
      return failure(error);
    }
  }

  /** Serialises mutating work per project so validation and execution see the same state. */
  private async exclusive<T>(projectId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(projectId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.locks.set(projectId, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(projectId) === next) this.locks.delete(projectId);
    }
  }

  private withContext<T>(projectId: string, work: (ctx: PlanContext) => Promise<T>): Promise<T> {
    return this.exclusive(projectId, async () => {
      const cli = await this.open(projectId);
      try {
        const statusRaw = await cli.statusRaw();
        const ctx: PlanContext = {
          cli,
          statusRaw,
          status: parseStatusPorcelainV2(statusRaw),
          headOid: await cli.headOid(),
          networkTimeoutMs: this.options.networkTimeoutMs ?? DEFAULT_NETWORK_TIMEOUT_MS,
        };
        return await work(ctx);
      } catch (error) {
        return failure(error);
      }
    });
  }

  /**
   * State the user is shown: status (object ids of HEAD and the index included), every ref, and
   * the content of each changed or untracked file.
   */
  private async fingerprint(ctx: PlanContext): Promise<string> {
    const hash = createHash('sha256');
    hash.update(ctx.statusRaw);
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

  private describe(
    projectId: string,
    plan: OperationPlan,
    fingerprint: string,
  ): GitOperationDescription {
    const destructive = isDestructiveOperation(plan.operation);
    const issued = destructive
      ? this.tokens.issue({
          projectId,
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
    projectId: string,
    request: GitOperationRequest,
    confirmation?: GitConfirmation,
  ): Promise<GitOperationResult> {
    return this.withContext(projectId, async (ctx) => {
      const plan = await planOperation(ctx, request);
      if (!isDestructiveOperation(plan.operation)) return plan.run();

      const fingerprint = await this.fingerprint(ctx);
      let reason: ConfirmationFailureReason = 'missing';
      if (confirmation?.token) {
        const verdict = this.tokens.consume(confirmation.token, {
          projectId,
          operation: plan.operation,
          binding: plan.binding,
          fingerprint,
        });
        if (verdict === 'ok') return plan.run();
        reason = verdict;
      }
      // Nothing has been changed: hand back the consequences together with a fresh token.
      throw new ConfirmationRequiredError(reason, this.describe(projectId, plan, fingerprint));
    });
  }
}
