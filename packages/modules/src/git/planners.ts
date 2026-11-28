import {
  classifyGitFailure,
  conflictKind,
  GitCommandError,
  GitInvalidUrlError,
  parseGitRemoteUrl,
  readRepoState,
  redactRemoteUrl,
  unmergedEntries,
  type GitCli,
  type GitRunResult,
} from '@dwp/host';
import type {
  GitBranchList,
  GitOperationId,
  GitOperationRequest,
  GitOperationResult,
  GitRemote,
  GitRepoState,
  GitStatus,
} from '@dwp/contracts';
import {
  DirtyWorkingTreeError,
  GitConflictsError,
  GitOperationFailedError,
  GitServiceError,
} from './errors';
import { matchesPathspecs, resolveRepoPaths } from './paths';

/** Repository state captured once per request, while the project lock is held. */
export interface PlanContext {
  cli: GitCli;
  /** Raw `status --porcelain=v2`: also fingerprints the index and HEAD object ids. */
  statusRaw: string;
  status: GitStatus;
  headOid: string | null;
  /** Merge / rebase / cherry-pick / revert in progress, or `idle`. */
  repoState: GitRepoState;
  networkTimeoutMs: number;
  /**
   * Repository-scoped calls never guess: fetch, pull, push and force-push must name the remote
   * (and the branch for pull and push). Project-scoped calls keep the older fallbacks.
   */
  strict: boolean;
}

export interface OperationPlan {
  operation: GitOperationId;
  summary: string;
  affectedFiles: string[];
  consequences: string[];
  /** What a confirmation token is bound to besides the operation and repository state. */
  binding: unknown;
  run(): Promise<GitOperationResult>;
}

type Request<K extends GitOperationId> = Extract<GitOperationRequest, { operation: K }>;

const MAX_LISTED = 20;
const MAX_OUTPUT_CHARS = 4000;

export function failure(error: unknown): never {
  if (error instanceof GitCommandError) {
    const classified = error.timedOut ? null : classifyGitFailure(error.stderr);
    throw new GitOperationFailedError(authHint(error.message, classified), {
      stderr: error.stderr,
      exitCode: error.exitCode,
      timedOut: error.timedOut,
      ...(classified === null ? {} : { code: classified }),
    });
  }
  throw error;
}

/** Short, actionable text for the two failures people can fix themselves. */
function authHint(message: string, kind: 'AUTH_FAILED' | 'REMOTE_UNREACHABLE' | null): string {
  if (kind === 'AUTH_FAILED') {
    return `Authentication failed. The portal never asks for passwords: configure an ssh key (ssh-agent) or a git credential helper for this remote. ${message}`;
  }
  if (kind === 'REMOTE_UNREACHABLE') {
    return `The remote could not be reached or does not exist. ${message}`;
  }
  return message;
}

export async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    return failure(error);
  }
}

export function output(result: GitRunResult): string {
  return `${result.stdout}\n${result.stderr}`.trim().slice(0, MAX_OUTPUT_CHARS);
}

export function lines(value: string): string[] {
  return value.split('\n').filter(Boolean);
}

export function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Tracked files with staged, unstaged or conflicting changes: what `reset --hard` would touch. */
export function trackedChanges(status: GitStatus): string[] {
  return unique([
    ...status.staged.map(({ path }) => path),
    ...status.unstaged.map(({ path }) => path),
    ...status.conflicts.map(({ path }) => path),
  ]).sort();
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function invalid(message: string): never {
  throw new GitServiceError('INVALID_ARGUMENT', message);
}

// ---------------------------------------------------------------------------------------------
// Argument validation
// ---------------------------------------------------------------------------------------------

export function hasWhitespaceOrControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || /\s/.test(character)) return true;
  }
  return false;
}

export function assertPlainName(value: string, what: string): void {
  if (!value || value.startsWith('-') || hasWhitespaceOrControl(value)) {
    invalid(`Invalid ${what}: ${JSON.stringify(value)}`);
  }
}

/** Resolves a revision to a commit id. Only plain revisions are accepted, never options. */
export async function resolveCommit(cli: GitCli, ref: string): Promise<string> {
  assertPlainName(ref, 'revision');
  const result = await cli.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (result.exitCode !== 0) {
    throw new GitServiceError('REF_NOT_FOUND', `Revision not found: ${ref}`);
  }
  return result.stdout.trim();
}

export async function assertBranchName(cli: GitCli, name: string): Promise<void> {
  assertPlainName(name, 'branch name');
  if (name.startsWith('@')) invalid(`Invalid branch name: ${JSON.stringify(name)}`);
  const result = await cli.run(['check-ref-format', '--branch', name]);
  if (result.exitCode !== 0) invalid(`Invalid branch name: ${JSON.stringify(name)}`);
}

function requireLocalBranch(branches: GitBranchList, name: string) {
  const branch = branches.branches.find((entry) => entry.kind === 'local' && entry.name === name);
  if (!branch) throw new GitServiceError('REF_NOT_FOUND', `Local branch not found: ${name}`);
  return branch;
}

function pickRemote(remotes: readonly GitRemote[], status: GitStatus, requested?: string): string {
  if (requested !== undefined) {
    assertPlainName(requested, 'remote name');
    if (!remotes.some((remote) => remote.name === requested)) {
      throw new GitServiceError('REMOTE_NOT_FOUND', `Remote not found: ${requested}`);
    }
    return requested;
  }
  const upstream = status.branch.upstream;
  const fromUpstream = remotes
    .filter((remote) => upstream?.startsWith(`${remote.name}/`))
    .sort((left, right) => right.name.length - left.name.length)[0];
  const chosen =
    fromUpstream ??
    remotes.find((remote) => remote.name === 'origin') ??
    (remotes.length === 1 ? remotes[0] : undefined);
  if (!chosen) {
    throw new GitServiceError(
      'REMOTE_NOT_FOUND',
      remotes.length === 0 ? 'The repository has no remotes.' : 'Specify which remote to use.',
    );
  }
  return chosen.name;
}

function currentBranch(status: GitStatus, what: string): string {
  if (!status.branch.name) invalid(`${what} needs a checked-out branch (HEAD is detached).`);
  return status.branch.name;
}

/** `[remote, branch]` plus the remote-tracking commit we last saw for it. */
async function pushTarget(ctx: PlanContext, remoteName?: string, branchName?: string) {
  const [remotes, branches] = await guarded(Promise.all([ctx.cli.remotes(), ctx.cli.branches()]));
  const remote = pickRemote(remotes, ctx.status, remoteName);
  const branch = branchName ?? currentBranch(ctx.status, 'Pushing');
  await assertBranchName(ctx.cli, branch);
  const local = requireLocalBranch(branches, branch);
  const tracking = branches.branches.find(
    (entry) => entry.kind === 'remote' && entry.name === `${remote}/${branch}`,
  );
  return { remote, branch, local, remoteOid: tracking?.sha ?? null };
}

export async function commitList(cli: GitCli, range: readonly string[]): Promise<string[]> {
  const result = await cli.run(['log', `--max-count=${MAX_LISTED}`, '--format=%h %s', ...range]);
  return result.exitCode === 0 ? lines(result.stdout) : [];
}

export async function commitCount(cli: GitCli, range: readonly string[]): Promise<number> {
  const result = await cli.run(['rev-list', '--count', ...range]);
  return result.exitCode === 0 ? Number.parseInt(result.stdout.trim(), 10) || 0 : 0;
}

/** How to switch to `ref`: a local branch, a remote branch (DWIM tracking branch) or a detached commit. */
async function switchArguments(
  cli: GitCli,
  branches: GitBranchList,
  ref: string,
): Promise<string[]> {
  assertPlainName(ref, 'revision');
  if (branches.branches.some((entry) => entry.kind === 'local' && entry.name === ref)) {
    return [ref];
  }
  const remoteMatches = branches.branches.filter(
    (entry) => entry.kind === 'remote' && entry.name.slice(entry.name.indexOf('/') + 1) === ref,
  );
  if (remoteMatches.length === 1) return [ref];
  await resolveCommit(cli, ref);
  return ['--detach', ref];
}

function requireRemoteName(ctx: PlanContext, remote: string | undefined, what: string): void {
  if (ctx.strict && remote === undefined) {
    throw new GitServiceError('REMOTE_REQUIRED', `${what} needs an explicit remote.`);
  }
}

function requireBranchName(ctx: PlanContext, branch: string | undefined, what: string): void {
  if (ctx.strict && branch === undefined) {
    throw new GitServiceError('BRANCH_REQUIRED', `${what} needs an explicit branch.`);
  }
}

/** Fails with `BRANCH_NOT_FOUND` unless `branch` exists on `remote` (asks the remote itself). */
async function requireRemoteBranch(ctx: PlanContext, remote: string, branch: string) {
  const exists = await guarded(
    ctx.cli.remoteRefExists(remote, branch, 'heads', ctx.networkTimeoutMs),
  );
  if (!exists) {
    throw new GitServiceError('BRANCH_NOT_FOUND', `Branch ${branch} does not exist on ${remote}.`);
  }
}

function requireExistingRemote(remotes: readonly GitRemote[], name: string): GitRemote {
  assertPlainName(name, 'remote name');
  const remote = remotes.find((entry) => entry.name === name);
  if (!remote) throw new GitServiceError('REMOTE_NOT_FOUND', `Remote not found: ${name}`);
  return remote;
}

async function assertRemoteName(cli: GitCli, name: string): Promise<void> {
  assertPlainName(name, 'remote name');
  const result = await cli.run(['check-ref-format', `refs/remotes/${name}/x`]);
  if (result.exitCode !== 0) invalid(`Invalid remote name: ${JSON.stringify(name)}`);
}

async function assertTagName(cli: GitCli, name: string): Promise<void> {
  assertPlainName(name, 'tag name');
  const result = await cli.run(['check-ref-format', `refs/tags/${name}`]);
  if (result.exitCode !== 0) invalid(`Invalid tag name: ${JSON.stringify(name)}`);
}

/** The URL as git should store it, or `INVALID_URL`. */
function checkRemoteUrl(url: string): string {
  try {
    return parseGitRemoteUrl(url).url;
  } catch (error) {
    if (error instanceof GitInvalidUrlError)
      throw new GitServiceError('INVALID_URL', error.message);
    throw error;
  }
}

async function tagExists(cli: GitCli, name: string): Promise<boolean> {
  const result = await cli.run(['rev-parse', '--verify', '--quiet', `refs/tags/${name}`]);
  return result.exitCode === 0;
}

export async function runOperation(
  operation: GitOperationId,
  summary: string,
  work: () => Promise<GitRunResult>,
): Promise<GitOperationResult> {
  const result = await guarded(work());
  return { operation, summary, output: output(result) };
}

/** Conflicted paths (short form) for `CONFLICTS` errors. */
export async function conflictSummaries(cli: GitCli) {
  return (await guarded(unmergedEntries(cli))).map((entry) => ({
    path: entry.path,
    ...conflictKind(entry),
  }));
}

export async function conflictsError(ctx: PlanContext, what: string): Promise<GitConflictsError> {
  const conflicts = await conflictSummaries(ctx.cli);
  return new GitConflictsError(
    `${what}: ${plural(conflicts.length, 'file')} ${conflicts.length === 1 ? 'has' : 'have'} conflicts. Resolve them, then continue (or abort).`,
    conflicts,
    await guarded(readRepoState(ctx.cli)),
  );
}

/**
 * Finishes a command that may stop half-way (merge, cherry-pick, revert, rebase, stash apply).
 * Conflicts raise `GitConflictsError` and leave the repository in its in-progress state; any other
 * failure is reported as is; success reports the resulting `repoState` (a rebase can also stop
 * deliberately, for `edit`).
 */
export async function finishStepwise(
  ctx: PlanContext,
  operation: GitOperationId,
  summary: string,
  result: GitRunResult,
): Promise<GitOperationResult> {
  const unresolved = await guarded(unmergedEntries(ctx.cli));
  if (unresolved.length > 0) throw await conflictsError(ctx, summary.replace(/\.$/, ''));
  if (result.exitCode !== 0 || result.timedOut || result.truncated) {
    throw new GitOperationFailedError(
      `${summary.replace(/\.$/, '')} failed: ${result.stderr.trim() || result.stdout.trim() || 'git reported an error'}`,
      { stderr: result.stderr, exitCode: result.exitCode, timedOut: result.timedOut },
    );
  }
  const repoState = await guarded(readRepoState(ctx.cli));
  return { operation, summary, output: output(result), repoState };
}

// ---------------------------------------------------------------------------------------------
// Planners: one per operation. Each validates its arguments, reports what would happen, and
// provides `run`. The service decides (from GIT_OPERATIONS) whether `run` needs a confirmation.
// ---------------------------------------------------------------------------------------------

/** Operations handled by `advanced-planners.ts`. */
export type AdvancedOperationId =
  | 'merge'
  | 'cherryPick'
  | 'revert'
  | 'operationContinue'
  | 'operationSkip'
  | 'operationAbort'
  | 'stashPush'
  | 'stashApply'
  | 'stashPop'
  | 'stashDrop'
  | 'stashBranch'
  | 'resetSoft'
  | 'resetMixed'
  | 'rebaseInteractive'
  | 'resolveConflict';
export type BasicOperationRequest = Exclude<
  GitOperationRequest,
  { operation: AdvancedOperationId }
>;

export async function planBasicOperation(
  ctx: PlanContext,
  request: BasicOperationRequest,
): Promise<OperationPlan> {
  switch (request.operation) {
    case 'stage':
      return planStage(ctx, request);
    case 'unstage':
      return planUnstage(ctx, request);
    case 'commit':
      return planCommit(ctx, request);
    case 'createBranch':
      return planCreateBranch(ctx, request);
    case 'checkout':
      return planCheckout(ctx, request);
    case 'checkoutForce':
      return planCheckoutForce(ctx, request);
    case 'fetch':
      return planFetch(ctx, request);
    case 'pull':
      return planPull(ctx, request);
    case 'push':
      return planPush(ctx, request);
    case 'deleteBranch':
      return planDeleteBranch(ctx, request);
    case 'deleteBranchForce':
      return planDeleteBranchForce(ctx, request);
    case 'discardChanges':
      return planDiscard(ctx, request);
    case 'resetHard':
      return planResetHard(ctx, request);
    case 'cleanUntracked':
      return planClean(ctx, request);
    case 'forcePush':
      return planForcePush(ctx, request);
    case 'amend':
      return planAmend(ctx, request);
    case 'rebase':
      return planRebase(ctx, request);
    case 'remoteAdd':
      return planRemoteAdd(ctx, request);
    case 'remoteRename':
      return planRemoteRename(ctx, request);
    case 'remoteSetUrl':
      return planRemoteSetUrl(ctx, request);
    case 'remoteRemove':
      return planRemoteRemove(ctx, request);
    case 'renameBranch':
      return planRenameBranch(ctx, request);
    case 'setUpstream':
      return planSetUpstream(ctx, request);
    case 'tagCreate':
      return planTagCreate(ctx, request);
    case 'tagDelete':
      return planTagDelete(ctx, request);
    case 'tagPush':
      return planTagPush(ctx, request);
  }
}

async function planStage(ctx: PlanContext, request: Request<'stage'>): Promise<OperationPlan> {
  const specs = await resolveRepoPaths(ctx.cli.root, request.paths);
  const candidates = unique([
    ...ctx.status.unstaged.map(({ path }) => path),
    ...ctx.status.untracked,
    ...ctx.status.conflicts.map(({ path }) => path),
  ]).filter((path) => matchesPathspecs(path, specs));
  return {
    operation: 'stage',
    summary: `Stage ${plural(candidates.length, 'file')}.`,
    affectedFiles: candidates,
    consequences: [],
    binding: specs,
    run: () =>
      runOperation('stage', `Staged ${plural(candidates.length, 'file')}.`, () =>
        ctx.cli.runChecked(['add', '-A', '--', ...specs]),
      ),
  };
}

async function planUnstage(ctx: PlanContext, request: Request<'unstage'>): Promise<OperationPlan> {
  const specs = await resolveRepoPaths(ctx.cli.root, request.paths);
  const staged = ctx.status.staged
    .map(({ path }) => path)
    .filter((path) => matchesPathspecs(path, specs));
  return {
    operation: 'unstage',
    summary: `Unstage ${plural(staged.length, 'file')}.`,
    affectedFiles: staged,
    consequences: ['The files keep their current content on disk.'],
    binding: specs,
    run: () =>
      runOperation('unstage', `Unstaged ${plural(staged.length, 'file')}.`, () =>
        ctx.headOid
          ? ctx.cli.runChecked(['restore', '--staged', '--', ...specs])
          : ctx.cli.runChecked(['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...specs]),
      ),
  };
}

export function checkMessage(message: string | undefined): string {
  const trimmed = (message ?? '').trim();
  if (!trimmed) invalid('A commit message is required.');
  return trimmed;
}

export async function latestCommit(cli: GitCli) {
  const [commit] = (await cli.log({ limit: 1 })).commits;
  return commit;
}

async function planCommit(ctx: PlanContext, request: Request<'commit'>): Promise<OperationPlan> {
  const message = checkMessage(request.message);
  if (ctx.status.conflicts.length > 0) throw await conflictsError(ctx, 'Cannot commit');
  const allowEmpty = request.allowEmpty ?? false;
  if (ctx.status.staged.length === 0 && !allowEmpty) {
    throw new GitServiceError('NOTHING_TO_COMMIT', 'There are no staged changes to commit.');
  }
  const files = ctx.status.staged.map(({ path }) => path);
  return {
    operation: 'commit',
    summary:
      files.length === 0
        ? 'Create an empty commit.'
        : `Commit ${plural(files.length, 'staged file')}.`,
    affectedFiles: files,
    consequences: [],
    binding: null,
    run: async () => {
      const result = await runOperation('commit', 'Created a commit.', () =>
        ctx.cli.runChecked([
          'commit',
          '-q',
          ...(allowEmpty ? ['--allow-empty'] : []),
          ...(request.signoff ? ['--signoff'] : []),
          '-m',
          message,
        ]),
      );
      const commit = await guarded(latestCommit(ctx.cli));
      return commit ? { ...result, commit } : result;
    },
  };
}

async function planCreateBranch(
  ctx: PlanContext,
  request: Request<'createBranch'>,
): Promise<OperationPlan> {
  await assertBranchName(ctx.cli, request.name);
  if (request.from !== undefined) await resolveCommit(ctx.cli, request.from);
  if (!ctx.headOid && request.from === undefined) {
    invalid('A branch cannot be created before the first commit.');
  }
  const startPoint = request.from === undefined ? [] : [request.from];
  return {
    operation: 'createBranch',
    summary: `Create branch ${request.name}${request.checkout ? ' and switch to it' : ''}.`,
    affectedFiles: [],
    consequences: [],
    binding: { name: request.name, from: request.from ?? null },
    run: () =>
      runOperation('createBranch', `Created branch ${request.name}.`, () =>
        ctx.cli.runChecked(
          request.checkout
            ? ['switch', '-c', request.name, ...startPoint]
            : ['branch', request.name, ...startPoint],
        ),
      ),
  };
}

async function planCheckout(
  ctx: PlanContext,
  request: Request<'checkout'>,
): Promise<OperationPlan> {
  const dirty = trackedChanges(ctx.status);
  if (dirty.length > 0) throw new DirtyWorkingTreeError('switch branch', dirty);
  const branches = await guarded(ctx.cli.branches());
  const target = await switchArguments(ctx.cli, branches, request.ref);
  return {
    operation: 'checkout',
    summary: `Switch to ${request.ref}.`,
    affectedFiles: [],
    consequences: [],
    binding: target,
    run: () =>
      runOperation('checkout', `Switched to ${request.ref}.`, () =>
        ctx.cli.runChecked(['switch', ...target]),
      ),
  };
}

async function planCheckoutForce(
  ctx: PlanContext,
  request: Request<'checkoutForce'>,
): Promise<OperationPlan> {
  const dirty = trackedChanges(ctx.status);
  const branches = await guarded(ctx.cli.branches());
  const target = await switchArguments(ctx.cli, branches, request.ref);
  return {
    operation: 'checkoutForce',
    summary: `Switch to ${request.ref} and discard uncommitted changes in ${plural(dirty.length, 'file')}.`,
    affectedFiles: dirty,
    consequences: [
      `Uncommitted changes to ${plural(dirty.length, 'tracked file')} will be permanently lost.`,
      'Untracked files are kept.',
    ],
    binding: target,
    run: () =>
      runOperation('checkoutForce', `Switched to ${request.ref}, discarding changes.`, () =>
        ctx.cli.runChecked(['switch', '--discard-changes', ...target]),
      ),
  };
}

async function planFetch(ctx: PlanContext, request: Request<'fetch'>): Promise<OperationPlan> {
  requireRemoteName(ctx, request.remote, 'Fetching');
  const remotes = await guarded(ctx.cli.remotes());
  const remote = pickRemote(remotes, ctx.status, request.remote);
  const branch = request.branch;
  if (branch !== undefined) await assertBranchName(ctx.cli, branch);
  const tags = request.tags ?? false;
  const what = branch === undefined ? remote : `${remote}/${branch}`;
  return {
    operation: 'fetch',
    summary: `Fetch from ${what}.`,
    affectedFiles: [],
    consequences: ['Only remote-tracking refs change; your branches and files are untouched.'],
    binding: { remote, branch: branch ?? null, tags, prune: request.prune },
    run: async () => {
      if (branch !== undefined) await requireRemoteBranch(ctx, remote, branch);
      return runOperation('fetch', `Fetched from ${what}.`, () =>
        ctx.cli.runChecked(
          [
            'fetch',
            ...(request.prune ? ['--prune'] : []),
            ...(tags ? ['--tags'] : []),
            remote,
            ...(branch === undefined
              ? []
              : [`+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]),
          ],
          { timeoutMs: ctx.networkTimeoutMs },
        ),
      );
    },
  };
}

async function planPull(ctx: PlanContext, request: Request<'pull'>): Promise<OperationPlan> {
  currentBranch(ctx.status, 'Pulling');
  requireRemoteName(ctx, request.remote, 'Pulling');
  requireBranchName(ctx, request.branch, 'Pulling');
  const remotes = await guarded(ctx.cli.remotes());
  const remote = pickRemote(remotes, ctx.status, request.remote);
  const branch = request.branch;
  if (branch !== undefined) await assertBranchName(ctx.cli, branch);
  const mode = request.mode ?? 'ff-only';
  const target = branch === undefined ? remote : `${remote}/${branch}`;
  const modeArguments = {
    'ff-only': ['--ff-only'],
    merge: ['--no-rebase'],
    rebase: ['--rebase'],
  }[mode];
  const consequences = {
    'ff-only': ['Fast-forward only: git refuses if it would need a merge or overwrite changes.'],
    merge: [
      'May create a merge commit; conflicts leave the merge in progress (see status to resolve it).',
    ],
    rebase: [
      'Local commits that are not on the remote are replayed on top of it and get new ids.',
      'Conflicts leave the rebase in progress (see status to resolve it).',
    ],
  }[mode];
  return {
    operation: mode === 'rebase' ? 'pullRebase' : 'pull',
    summary:
      mode === 'ff-only'
        ? `Fast-forward from ${target}.`
        : mode === 'merge'
          ? `Merge ${target} into the current branch.`
          : `Rebase the current branch onto ${target}.`,
    affectedFiles: [],
    consequences,
    binding: { remote, branch: branch ?? null, mode },
    run: async () => {
      if (branch !== undefined) await requireRemoteBranch(ctx, remote, branch);
      return runOperation(mode === 'rebase' ? 'pullRebase' : 'pull', `Pulled from ${target}.`, () =>
        ctx.cli.runChecked(['pull', ...modeArguments, remote, ...(branch ? [branch] : [])], {
          timeoutMs: ctx.networkTimeoutMs,
        }),
      );
    },
  };
}

async function planPush(ctx: PlanContext, request: Request<'push'>): Promise<OperationPlan> {
  requireRemoteName(ctx, request.remote, 'Pushing');
  requireBranchName(ctx, request.branch, 'Pushing');
  const { remote, branch } = await pushTarget(ctx, request.remote, request.branch);
  const tags = request.tags ?? false;
  return {
    operation: 'push',
    summary: `Push ${branch} to ${remote}${tags ? ' with tags' : ''}.`,
    affectedFiles: [],
    consequences: ['Not forced: the remote rejects the push if it would drop commits.'],
    binding: { remote, branch, tags },
    run: () =>
      runOperation('push', `Pushed ${branch} to ${remote}.`, () =>
        ctx.cli.runChecked(
          [
            'push',
            ...(request.setUpstream ? ['--set-upstream'] : []),
            ...(tags ? ['--tags'] : []),
            remote,
            `refs/heads/${branch}:refs/heads/${branch}`,
          ],
          { timeoutMs: ctx.networkTimeoutMs },
        ),
      ),
  };
}

async function planDeleteBranch(
  ctx: PlanContext,
  request: Request<'deleteBranch'>,
): Promise<OperationPlan> {
  await assertBranchName(ctx.cli, request.branch);
  const branches = await guarded(ctx.cli.branches());
  const branch = requireLocalBranch(branches, request.branch);
  if (branch.current) invalid(`Cannot delete the checked-out branch ${request.branch}.`);
  return {
    operation: 'deleteBranch',
    summary: `Delete merged branch ${request.branch}.`,
    affectedFiles: [],
    consequences: ['git refuses if the branch has unmerged commits; use the force variant then.'],
    binding: { branch: request.branch, sha: branch.sha },
    run: () =>
      runOperation('deleteBranch', `Deleted branch ${request.branch}.`, () =>
        ctx.cli.runChecked(['branch', '-d', request.branch]),
      ),
  };
}

async function planDeleteBranchForce(
  ctx: PlanContext,
  request: Request<'deleteBranchForce'>,
): Promise<OperationPlan> {
  await assertBranchName(ctx.cli, request.branch);
  const branches = await guarded(ctx.cli.branches());
  const branch = requireLocalBranch(branches, request.branch);
  if (branch.current) invalid(`Cannot delete the checked-out branch ${request.branch}.`);
  const unique = [
    request.branch,
    '--not',
    `--exclude=${request.branch}`,
    '--branches',
    '--remotes',
    '--tags',
  ];
  const [lost, count] = await Promise.all([
    commitList(ctx.cli, unique),
    commitCount(ctx.cli, unique),
  ]);
  return {
    operation: 'deleteBranchForce',
    summary: `Force-delete branch ${request.branch} (${plural(count, 'commit')} only exist there).`,
    affectedFiles: [],
    consequences:
      count === 0
        ? ['Every commit of this branch is also reachable from another branch, tag or remote.']
        : [
            `${plural(count, 'commit')} will become unreachable (recoverable only through the reflog):`,
            ...lost.map((line) => `  ${line}`),
          ],
    binding: { branch: request.branch, sha: branch.sha },
    run: () =>
      runOperation('deleteBranchForce', `Deleted branch ${request.branch}.`, () =>
        ctx.cli.runChecked(['branch', '-D', request.branch]),
      ),
  };
}

async function planDiscard(
  ctx: PlanContext,
  request: Request<'discardChanges'>,
): Promise<OperationPlan> {
  const specs = await resolveRepoPaths(ctx.cli.root, request.paths);
  const affected = unique(ctx.status.unstaged.map(({ path }) => path))
    .filter((path) => matchesPathspecs(path, specs))
    .sort();
  return {
    operation: 'discardChanges',
    summary: `Discard unstaged changes in ${plural(affected.length, 'file')}.`,
    affectedFiles: affected,
    consequences: [
      `Unstaged edits to ${plural(affected.length, 'file')} will be permanently lost.`,
      'Staged changes and untracked files are kept.',
    ],
    binding: specs,
    run: () =>
      runOperation(
        'discardChanges',
        `Discarded changes in ${plural(affected.length, 'file')}.`,
        () => ctx.cli.runChecked(['restore', '--', ...specs]),
      ),
  };
}

async function planResetHard(
  ctx: PlanContext,
  request: Request<'resetHard'>,
): Promise<OperationPlan> {
  const target = await resolveCommit(ctx.cli, request.ref);
  const dirty = trackedChanges(ctx.status);
  const range = ctx.headOid ? [`${target}..HEAD`] : [];
  const [lost, count] = await Promise.all([
    commitList(ctx.cli, range),
    ctx.headOid ? commitCount(ctx.cli, range) : Promise.resolve(0),
  ]);
  const consequences: string[] = [];
  if (dirty.length > 0) {
    consequences.push(
      `Uncommitted changes to ${plural(dirty.length, 'tracked file')} will be permanently lost.`,
    );
  }
  if (count > 0) {
    consequences.push(
      `${plural(count, 'commit')} will no longer be on the current branch (recoverable only through the reflog):`,
      ...lost.map((line) => `  ${line}`),
    );
  }
  if (consequences.length === 0) {
    consequences.push('No uncommitted changes or commits would be lost.');
  }
  consequences.push('Untracked files are kept unless the target commit contains them.');
  return {
    operation: 'resetHard',
    summary: `Hard-reset the current branch to ${request.ref} (${target.slice(0, 7)}).`,
    affectedFiles: dirty,
    consequences,
    binding: { target },
    run: () =>
      runOperation('resetHard', `Reset to ${target.slice(0, 7)}.`, () =>
        ctx.cli.runChecked(['reset', '--hard', target]),
      ),
  };
}

async function planClean(
  ctx: PlanContext,
  request: Request<'cleanUntracked'>,
): Promise<OperationPlan> {
  const specs = await resolveRepoPaths(ctx.cli.root, request.paths ?? ['.']);
  const affected = ctx.status.untracked
    .filter((path) => !path.endsWith('/') && matchesPathspecs(path, specs))
    .sort();
  return {
    operation: 'cleanUntracked',
    summary: `Delete ${plural(affected.length, 'untracked file')} from disk.`,
    affectedFiles: affected,
    consequences: [
      `${plural(affected.length, 'untracked file')} will be permanently deleted; they are in no commit.`,
      'Ignored files and nested repositories are kept.',
    ],
    binding: specs,
    run: () =>
      runOperation('cleanUntracked', `Deleted ${plural(affected.length, 'untracked file')}.`, () =>
        ctx.cli.runChecked(['clean', '-f', '-d', '--', ...specs]),
      ),
  };
}

async function planForcePush(
  ctx: PlanContext,
  request: Request<'forcePush'>,
): Promise<OperationPlan> {
  requireRemoteName(ctx, request.remote, 'Force-pushing');
  requireBranchName(ctx, request.branch, 'Force-pushing');
  const { remote, branch, remoteOid } = await pushTarget(ctx, request.remote, request.branch);
  const range = remoteOid ? [`refs/heads/${branch}..refs/remotes/${remote}/${branch}`] : [];
  const [lost, count] = await Promise.all([
    range.length > 0 ? commitList(ctx.cli, range) : Promise.resolve([]),
    range.length > 0 ? commitCount(ctx.cli, range) : Promise.resolve(0),
  ]);
  const consequences = [
    `${remote}/${branch} will be overwritten with your local ${branch}.`,
    'The push is refused if the remote changed since your last fetch (--force-with-lease).',
  ];
  if (count > 0) {
    consequences.push(
      `${plural(count, 'commit')} on ${remote}/${branch} that you do not have locally will be lost for everyone:`,
      ...lost.map((line) => `  ${line}`),
    );
  } else if (!remoteOid) {
    consequences.push(
      `No remote-tracking branch for ${remote}/${branch}: fetch first to see what is there.`,
    );
  }
  return {
    operation: 'forcePush',
    summary: `Force-push ${branch} to ${remote}.`,
    affectedFiles: [],
    consequences,
    binding: { remote, branch, remoteOid },
    run: () =>
      runOperation('forcePush', `Force-pushed ${branch} to ${remote}.`, () =>
        ctx.cli.runChecked(
          [
            'push',
            remoteOid
              ? `--force-with-lease=refs/heads/${branch}:${remoteOid}`
              : '--force-with-lease',
            remote,
            `refs/heads/${branch}:refs/heads/${branch}`,
          ],
          { timeoutMs: ctx.networkTimeoutMs },
        ),
      ),
  };
}

async function planAmend(ctx: PlanContext, request: Request<'amend'>): Promise<OperationPlan> {
  if (!ctx.headOid) invalid('There is no commit to amend.');
  const message = request.message === undefined ? null : checkMessage(request.message);
  const head = await guarded(latestCommit(ctx.cli));
  const shown = await guarded(
    ctx.cli.runChecked(['show', '--name-only', '-z', '--format=', 'HEAD']),
  );
  const published = await ctx.cli.run(['branch', '-r', '--contains', 'HEAD']);
  const remoteBranches =
    published.exitCode === 0 ? lines(published.stdout).map((l) => l.trim()) : [];
  const files = unique([
    ...shown.stdout.split('\0').filter(Boolean),
    ...ctx.status.staged.map(({ path }) => path),
  ]).sort();
  const consequences = [
    `Commit ${head?.shortSha ?? ''} "${head?.subject ?? ''}" will be replaced by a new commit with a different id.`,
    ctx.status.staged.length > 0
      ? `${plural(ctx.status.staged.length, 'staged file')} will be folded into it.`
      : 'No staged changes: only the message / commit metadata changes.',
  ];
  if (remoteBranches.length > 0) {
    consequences.push(
      `This commit is already on ${remoteBranches.join(', ')}: publishing the amended commit will need a force push.`,
    );
  }
  return {
    operation: 'amend',
    summary: 'Amend the last commit.',
    affectedFiles: files,
    consequences,
    binding: { head: ctx.headOid },
    run: async () => {
      const result = await runOperation('amend', 'Amended the last commit.', () =>
        ctx.cli.runChecked([
          'commit',
          '--amend',
          '-q',
          ...(message === null ? ['--no-edit'] : ['-m', message]),
        ]),
      );
      const commit = await guarded(latestCommit(ctx.cli));
      return commit ? { ...result, commit } : result;
    },
  };
}

async function planRebase(ctx: PlanContext, request: Request<'rebase'>): Promise<OperationPlan> {
  if (!ctx.headOid) invalid('There is nothing to rebase before the first commit.');
  const dirty = trackedChanges(ctx.status);
  if (dirty.length > 0) throw new DirtyWorkingTreeError('rebase', dirty);
  const onto = await resolveCommit(ctx.cli, request.onto);
  const onConflict = request.onConflict ?? 'abort';
  const [replayed, count, changed] = await Promise.all([
    commitList(ctx.cli, [`${onto}..HEAD`]),
    commitCount(ctx.cli, [`${onto}..HEAD`]),
    ctx.cli.run(['diff', '--name-only', '-z', `${onto}...HEAD`]),
  ]);
  const files = changed.exitCode === 0 ? changed.stdout.split('\0').filter(Boolean).sort() : [];
  return {
    operation: 'rebase',
    summary: `Rebase ${ctx.status.branch.name ?? 'HEAD'} onto ${request.onto}.`,
    affectedFiles: files.slice(0, 200),
    consequences: [
      count === 0
        ? 'No commits to replay: the branch is simply moved.'
        : `${plural(count, 'commit')} will be rewritten and get new ids:`,
      ...replayed.map((line) => `  ${line}`),
      onConflict === 'stop'
        ? 'If a conflict occurs the rebase stops: resolve it and continue, skip the commit, or abort.'
        : 'If a conflict occurs the rebase is aborted and the repository is left as it was.',
    ],
    binding: { onto, head: ctx.headOid, onConflict },
    run: async () => {
      const result = await ctx.cli.run(['rebase', onto], { timeoutMs: ctx.networkTimeoutMs });
      if (result.exitCode !== 0) {
        if (onConflict === 'stop') {
          return finishStepwise(ctx, 'rebase', `Rebase onto ${request.onto} stopped.`, result);
        }
        await ctx.cli.run(['rebase', '--abort']);
        throw new GitOperationFailedError(
          'The rebase stopped (conflicts?) and was aborted; the repository is unchanged.',
          { stderr: result.stderr, exitCode: result.exitCode, timedOut: result.timedOut },
        );
      }
      return {
        operation: 'rebase',
        summary: `Rebased onto ${request.onto}.`,
        output: output(result),
        repoState: await guarded(readRepoState(ctx.cli)),
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Remotes, branch renames and tags
// ---------------------------------------------------------------------------------------------

async function planRemoteAdd(
  ctx: PlanContext,
  request: Request<'remoteAdd'>,
): Promise<OperationPlan> {
  await assertRemoteName(ctx.cli, request.name);
  const url = checkRemoteUrl(request.url);
  const pushUrl = request.pushUrl === undefined ? undefined : checkRemoteUrl(request.pushUrl);
  const remotes = await guarded(ctx.cli.remotes());
  if (remotes.some((remote) => remote.name === request.name)) {
    throw new GitServiceError('ALREADY_EXISTS', `Remote already exists: ${request.name}`);
  }
  return {
    operation: 'remoteAdd',
    summary: `Add remote ${request.name} (${redactRemoteUrl(url)}).`,
    affectedFiles: [],
    consequences: ['Nothing is downloaded; run fetch to see its branches.'],
    binding: { name: request.name, url, pushUrl: pushUrl ?? null },
    run: () =>
      runOperation('remoteAdd', `Added remote ${request.name}.`, async () => {
        const added = await ctx.cli.runChecked(['remote', 'add', request.name, url]);
        if (pushUrl === undefined) return added;
        return ctx.cli.runChecked(['remote', 'set-url', '--push', request.name, pushUrl]);
      }),
  };
}

async function planRemoteRename(
  ctx: PlanContext,
  request: Request<'remoteRename'>,
): Promise<OperationPlan> {
  const remotes = await guarded(ctx.cli.remotes());
  requireExistingRemote(remotes, request.name);
  await assertRemoteName(ctx.cli, request.newName);
  if (remotes.some((remote) => remote.name === request.newName)) {
    throw new GitServiceError('ALREADY_EXISTS', `Remote already exists: ${request.newName}`);
  }
  return {
    operation: 'remoteRename',
    summary: `Rename remote ${request.name} to ${request.newName}.`,
    affectedFiles: [],
    consequences: ['Remote-tracking branches and upstream settings are renamed with it.'],
    binding: { name: request.name, newName: request.newName },
    run: () =>
      runOperation('remoteRename', `Renamed remote ${request.name} to ${request.newName}.`, () =>
        ctx.cli.runChecked(['remote', 'rename', request.name, request.newName]),
      ),
  };
}

async function planRemoteSetUrl(
  ctx: PlanContext,
  request: Request<'remoteSetUrl'>,
): Promise<OperationPlan> {
  const remotes = await guarded(ctx.cli.remotes());
  requireExistingRemote(remotes, request.name);
  const url = checkRemoteUrl(request.url);
  const push = request.push ?? false;
  return {
    operation: 'remoteSetUrl',
    summary: `Set the ${push ? 'push' : 'fetch'} URL of ${request.name} to ${redactRemoteUrl(url)}.`,
    affectedFiles: [],
    consequences: [],
    binding: { name: request.name, url, push },
    run: () =>
      runOperation('remoteSetUrl', `Updated the URL of ${request.name}.`, () =>
        ctx.cli.runChecked(['remote', 'set-url', ...(push ? ['--push'] : []), request.name, url]),
      ),
  };
}

async function planRemoteRemove(
  ctx: PlanContext,
  request: Request<'remoteRemove'>,
): Promise<OperationPlan> {
  const remotes = await guarded(ctx.cli.remotes());
  const remote = requireExistingRemote(remotes, request.name);
  const branches = await guarded(ctx.cli.branches());
  const tracking = branches.branches
    .filter((entry) => entry.kind === 'remote' && entry.name.startsWith(`${request.name}/`))
    .map((entry) => entry.name);
  return {
    operation: 'remoteRemove',
    summary: `Remove remote ${request.name}.`,
    affectedFiles: [],
    consequences: [
      `The URL ${redactRemoteUrl(remote.fetchUrl ?? '(none)')} is forgotten.`,
      `${plural(tracking.length, 'remote-tracking branch')} will be deleted locally; the remote itself is untouched.`,
      ...tracking.slice(0, MAX_LISTED).map((name) => `  ${name}`),
    ],
    binding: { name: request.name, tracking },
    run: () =>
      runOperation('remoteRemove', `Removed remote ${request.name}.`, () =>
        ctx.cli.runChecked(['remote', 'remove', request.name]),
      ),
  };
}

async function planRenameBranch(
  ctx: PlanContext,
  request: Request<'renameBranch'>,
): Promise<OperationPlan> {
  await assertBranchName(ctx.cli, request.branch);
  await assertBranchName(ctx.cli, request.newName);
  const branches = await guarded(ctx.cli.branches());
  requireLocalBranch(branches, request.branch);
  if (branches.branches.some((entry) => entry.kind === 'local' && entry.name === request.newName)) {
    throw new GitServiceError('ALREADY_EXISTS', `Branch already exists: ${request.newName}`);
  }
  return {
    operation: 'renameBranch',
    summary: `Rename branch ${request.branch} to ${request.newName}.`,
    affectedFiles: [],
    consequences: ['The remote branch is not renamed; push the new name to publish it.'],
    binding: { branch: request.branch, newName: request.newName },
    run: () =>
      runOperation('renameBranch', `Renamed branch ${request.branch} to ${request.newName}.`, () =>
        ctx.cli.runChecked(['branch', '-m', request.branch, request.newName]),
      ),
  };
}

async function planSetUpstream(
  ctx: PlanContext,
  request: Request<'setUpstream'>,
): Promise<OperationPlan> {
  await assertBranchName(ctx.cli, request.branch);
  if ((request.remote === undefined) !== (request.remoteBranch === undefined)) {
    invalid('Give both remote and remoteBranch, or neither to unset the upstream.');
  }
  const branches = await guarded(ctx.cli.branches());
  const local = requireLocalBranch(branches, request.branch);
  if (request.remote === undefined || request.remoteBranch === undefined) {
    if (!local.upstream) invalid(`Branch ${request.branch} has no upstream.`);
    return {
      operation: 'setUpstream',
      summary: `Unset the upstream of ${request.branch}.`,
      affectedFiles: [],
      consequences: [],
      binding: { branch: request.branch, upstream: null },
      run: () =>
        runOperation('setUpstream', `Unset the upstream of ${request.branch}.`, () =>
          ctx.cli.runChecked(['branch', '--unset-upstream', request.branch]),
        ),
    };
  }
  const { remote, remoteBranch } = { remote: request.remote, remoteBranch: request.remoteBranch };
  const remotes = await guarded(ctx.cli.remotes());
  requireExistingRemote(remotes, remote);
  assertPlainName(remoteBranch, 'branch name');
  const tracking = `${remote}/${remoteBranch}`;
  if (!branches.branches.some((entry) => entry.kind === 'remote' && entry.name === tracking)) {
    throw new GitServiceError(
      'BRANCH_NOT_FOUND',
      `No remote-tracking branch ${tracking}: fetch ${remote} first.`,
    );
  }
  return {
    operation: 'setUpstream',
    summary: `Track ${tracking} from ${request.branch}.`,
    affectedFiles: [],
    consequences: [],
    binding: { branch: request.branch, upstream: tracking },
    run: () =>
      runOperation('setUpstream', `${request.branch} now tracks ${tracking}.`, () =>
        ctx.cli.runChecked(['branch', `--set-upstream-to=${tracking}`, request.branch]),
      ),
  };
}

async function planTagCreate(
  ctx: PlanContext,
  request: Request<'tagCreate'>,
): Promise<OperationPlan> {
  await assertTagName(ctx.cli, request.name);
  if (request.ref !== undefined) await resolveCommit(ctx.cli, request.ref);
  else if (!ctx.headOid) invalid('A tag cannot be created before the first commit.');
  if (await tagExists(ctx.cli, request.name)) {
    throw new GitServiceError('ALREADY_EXISTS', `Tag already exists: ${request.name}`);
  }
  const annotated = request.message !== undefined;
  if (annotated && request.message?.trim().length === 0) {
    invalid('The tag message must not be blank (omit it for a lightweight tag).');
  }
  const target = request.ref === undefined ? [] : [request.ref];
  return {
    operation: 'tagCreate',
    summary: `Create ${annotated ? 'annotated' : 'lightweight'} tag ${request.name}.`,
    affectedFiles: [],
    consequences: ['The tag is local until pushed.'],
    binding: { name: request.name, ref: request.ref ?? null, annotated },
    run: () =>
      runOperation('tagCreate', `Created tag ${request.name}.`, () =>
        ctx.cli.runChecked(
          annotated
            ? ['tag', '-a', '-m', (request.message ?? '').trim(), request.name, ...target]
            : ['tag', request.name, ...target],
        ),
      ),
  };
}

async function planTagDelete(
  ctx: PlanContext,
  request: Request<'tagDelete'>,
): Promise<OperationPlan> {
  assertPlainName(request.name, 'tag name');
  if (!(await tagExists(ctx.cli, request.name))) {
    throw new GitServiceError('TAG_NOT_FOUND', `Tag not found: ${request.name}`);
  }
  return {
    operation: 'tagDelete',
    summary: `Delete local tag ${request.name}.`,
    affectedFiles: [],
    consequences: ['Only the local tag is deleted; a tag already pushed stays on the remote.'],
    binding: { name: request.name },
    run: () =>
      runOperation('tagDelete', `Deleted tag ${request.name}.`, () =>
        ctx.cli.runChecked(['tag', '-d', request.name]),
      ),
  };
}

async function planTagPush(ctx: PlanContext, request: Request<'tagPush'>): Promise<OperationPlan> {
  assertPlainName(request.name, 'tag name');
  const remotes = await guarded(ctx.cli.remotes());
  requireExistingRemote(remotes, request.remote);
  if (!(await tagExists(ctx.cli, request.name))) {
    throw new GitServiceError('TAG_NOT_FOUND', `Tag not found: ${request.name}`);
  }
  return {
    operation: 'tagPush',
    summary: `Push tag ${request.name} to ${request.remote}.`,
    affectedFiles: [],
    consequences: ['Not forced: the remote rejects the push if it already has a different tag.'],
    binding: { remote: request.remote, name: request.name },
    run: () =>
      runOperation('tagPush', `Pushed tag ${request.name} to ${request.remote}.`, () =>
        ctx.cli.runChecked(
          ['push', request.remote, `refs/tags/${request.name}:refs/tags/${request.name}`],
          { timeoutMs: ctx.networkTimeoutMs },
        ),
      ),
  };
}
