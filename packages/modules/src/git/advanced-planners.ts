import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  countConflictMarkerLines,
  gitDirectory,
  readRepoState,
  readStashDetail,
  readStashList,
  unmergedEntries,
  type GitCli,
} from '@dwp/host';
import type { GitOperationId, GitOperationRequest, GitStashEntry } from '@dwp/contracts';
import {
  ConflictMarkersRemainError,
  DirtyWorkingTreeError,
  GitServiceError,
  RebaseTodoInvalidError,
} from './errors';
import { resolveRepoPaths } from './paths';
import {
  assertBranchName,
  commitCount,
  commitList,
  conflictsError,
  finishStepwise,
  guarded,
  invalid,
  plural,
  resolveCommit,
  runOperation,
  trackedChanges,
  unique,
  type AdvancedOperationId,
  type OperationPlan,
  type PlanContext,
} from './planners';
import {
  REBASE_WORK_DIRECTORY,
  SEQUENCE_EDITOR_COMMAND,
  buildTodoFiles,
  describeTodo,
  removeWorkDirectory,
  resolveTodo,
  writeTodoFiles,
  type RangeCommit,
} from './rebase-todo';

type Request<K extends AdvancedOperationId> = Extract<GitOperationRequest, { operation: K }>;

export const ADVANCED_OPERATION_IDS: readonly AdvancedOperationId[] = [
  'merge',
  'cherryPick',
  'revert',
  'operationContinue',
  'operationSkip',
  'operationAbort',
  'stashPush',
  'stashApply',
  'stashPop',
  'stashDrop',
  'stashBranch',
  'resetSoft',
  'resetMixed',
  'rebaseInteractive',
  'resolveConflict',
];

export function isAdvancedRequest(
  request: GitOperationRequest,
): request is Extract<GitOperationRequest, { operation: AdvancedOperationId }> {
  return (ADVANCED_OPERATION_IDS as readonly GitOperationId[]).includes(request.operation);
}

export async function planAdvancedOperation(
  ctx: PlanContext,
  request: Extract<GitOperationRequest, { operation: AdvancedOperationId }>,
): Promise<OperationPlan> {
  switch (request.operation) {
    case 'merge':
      return planMerge(ctx, request);
    case 'cherryPick':
      return planCherryPick(ctx, request);
    case 'revert':
      return planRevert(ctx, request);
    case 'operationContinue':
      return planContinue(ctx);
    case 'operationSkip':
      return planSkip(ctx);
    case 'operationAbort':
      return planAbort(ctx);
    case 'stashPush':
      return planStashPush(ctx, request);
    case 'stashApply':
      return planStashApply(ctx, request, 'apply');
    case 'stashPop':
      return planStashApply(ctx, request, 'pop');
    case 'stashDrop':
      return planStashDrop(ctx, request);
    case 'stashBranch':
      return planStashBranch(ctx, request);
    case 'resetSoft':
      return planResetMode(ctx, request, 'soft');
    case 'resetMixed':
      return planResetMode(ctx, request, 'mixed');
    case 'rebaseInteractive':
      return planRebaseInteractive(ctx, request);
    case 'resolveConflict':
      return planResolve(ctx, request);
  }
}

/**
 * `git stash` builds its own pathspecs internally (`:/`); the portal's `GIT_LITERAL_PATHSPECS=1`
 * would turn those into file names. No client path reaches a stash command, so it is safe to lift.
 */
const STASH_ENV = { GIT_LITERAL_PATHSPECS: '0' } as const;

function requireClean(ctx: PlanContext, what: string): void {
  const dirty = trackedChanges(ctx.status);
  if (dirty.length > 0) throw new DirtyWorkingTreeError(what, dirty);
}

function requireCommits(ctx: PlanContext, what: string): void {
  if (!ctx.headOid) invalid(`There is nothing to ${what} before the first commit.`);
}

/** Removes the interactive-rebase scratch files once the repository is no longer rebasing. */
async function cleanupRebaseDirectory(cli: GitCli): Promise<void> {
  try {
    const state = await readRepoState(cli);
    if (state.state !== 'rebasing') {
      await removeWorkDirectory(join(await gitDirectory(cli), REBASE_WORK_DIRECTORY));
    }
  } catch {
    // Scratch files are only a convenience; never fail an operation over them.
  }
}

// ---------------------------------------------------------------------------------------------
// merge, cherry-pick, revert
// ---------------------------------------------------------------------------------------------

async function planMerge(ctx: PlanContext, request: Request<'merge'>): Promise<OperationPlan> {
  requireCommits(ctx, 'merge into');
  requireClean(ctx, 'merge');
  const target = await resolveCommit(ctx.cli, request.ref);
  const strategy = request.strategy ?? 'default';
  const squash = request.squash ?? false;
  if (squash && strategy === 'no-ff') invalid('A squash merge cannot also be --no-ff.');
  const range = [`HEAD..${target}`];
  const [incoming, count, base] = await Promise.all([
    commitList(ctx.cli, range),
    commitCount(ctx.cli, range),
    ctx.cli.run(['merge-base', 'HEAD', target]),
  ]);
  const fastForward = base.exitCode === 0 && base.stdout.trim() === ctx.headOid;
  const message = request.message?.trim();
  const consequences =
    count === 0
      ? ['Already up to date: nothing to merge.']
      : [
          `${plural(count, 'commit')} from ${request.ref} will be merged:`,
          ...incoming.map((line) => `  ${line}`),
          squash
            ? 'Squash: the changes are staged but not committed; commit them yourself.'
            : fastForward && strategy !== 'no-ff'
              ? 'The branch fast-forwards: no merge commit is created.'
              : 'A merge commit is created. If files conflict the merge stays in progress for you to resolve.',
        ];
  return {
    operation: 'merge',
    summary: `Merge ${request.ref} into ${ctx.status.branch.name ?? 'HEAD'}.`,
    affectedFiles: [],
    consequences,
    binding: { target, head: ctx.headOid, strategy, squash, message: message ?? null },
    run: async () => {
      const result = await ctx.cli.run(
        [
          'merge',
          '--no-edit',
          ...(strategy === 'ff-only' ? ['--ff-only'] : []),
          ...(strategy === 'no-ff' ? ['--no-ff'] : []),
          ...(squash ? ['--squash'] : []),
          ...(message ? ['-m', message] : []),
          request.ref,
        ],
        { timeoutMs: ctx.networkTimeoutMs },
      );
      return finishStepwise(ctx, 'merge', `Merge of ${request.ref}.`, result);
    },
  };
}

async function planCherryPick(
  ctx: PlanContext,
  request: Request<'cherryPick'>,
): Promise<OperationPlan> {
  requireCommits(ctx, 'cherry-pick');
  requireClean(ctx, 'cherry-pick');
  const shas: string[] = [];
  for (const ref of request.shas) shas.push(await resolveCommit(ctx.cli, ref));
  const listed = await Promise.all(
    shas.map(async (sha) => (await commitList(ctx.cli, ['--max-count=1', sha]))[0] ?? sha),
  );
  const noCommit = request.noCommit ?? false;
  return {
    operation: 'cherryPick',
    summary: `Cherry-pick ${plural(shas.length, 'commit')}${noCommit ? ' without committing' : ''}.`,
    affectedFiles: [],
    consequences: [
      ...listed.map((line) => `  ${line}`),
      noCommit
        ? 'The changes are applied to the working tree and index; nothing is committed.'
        : 'Each commit is applied in this order and committed with a new id.',
      'If a commit conflicts the cherry-pick stays in progress: resolve, then continue, skip or abort.',
    ],
    binding: { shas, noCommit, mainline: request.mainline ?? null },
    run: async () => {
      const result = await ctx.cli.run(
        [
          'cherry-pick',
          ...(noCommit ? ['--no-commit'] : []),
          ...(request.mainline === undefined ? [] : ['-m', String(request.mainline)]),
          ...shas,
        ],
        { timeoutMs: ctx.networkTimeoutMs },
      );
      return finishStepwise(
        ctx,
        'cherryPick',
        `Cherry-pick of ${plural(shas.length, 'commit')}.`,
        result,
      );
    },
  };
}

async function planRevert(ctx: PlanContext, request: Request<'revert'>): Promise<OperationPlan> {
  requireCommits(ctx, 'revert');
  requireClean(ctx, 'revert');
  const sha = await resolveCommit(ctx.cli, request.sha);
  const [line] = await commitList(ctx.cli, ['--max-count=1', sha]);
  const noCommit = request.noCommit ?? false;
  return {
    operation: 'revert',
    summary: `Revert ${line ?? sha}.`,
    affectedFiles: [],
    consequences: [
      noCommit
        ? 'The reverse changes are applied to the working tree and index; nothing is committed.'
        : 'A new commit that undoes this commit is created; history is not rewritten.',
    ],
    binding: { sha, noCommit, mainline: request.mainline ?? null },
    run: async () => {
      const result = await ctx.cli.run(
        [
          'revert',
          '--no-edit',
          ...(noCommit ? ['--no-commit'] : []),
          ...(request.mainline === undefined ? [] : ['-m', String(request.mainline)]),
          sha,
        ],
        { timeoutMs: ctx.networkTimeoutMs },
      );
      return finishStepwise(ctx, 'revert', `Revert of ${sha.slice(0, 7)}.`, result);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// continue / skip / abort
// ---------------------------------------------------------------------------------------------

const STATE_NOUN = {
  idle: 'operation',
  merging: 'merge',
  rebasing: 'rebase',
  'cherry-picking': 'cherry-pick',
  reverting: 'revert',
  bisecting: 'bisect',
} as const;

function nothingToContinue(ctx: PlanContext, what: string): never {
  const error = new GitServiceError(
    'NOTHING_TO_CONTINUE',
    `There is nothing to ${what}: no merge, rebase, cherry-pick or revert is in progress.`,
  );
  error.repoState = ctx.repoState;
  throw error;
}

async function planContinue(ctx: PlanContext): Promise<OperationPlan> {
  const state = ctx.repoState;
  if (state.state === 'idle' || state.state === 'bisecting') nothingToContinue(ctx, 'continue');
  if (state.conflicted) throw await conflictsError(ctx, 'Cannot continue');
  const command = {
    merging: ['commit', '--no-edit'],
    rebasing: ['rebase', '--continue'],
    'cherry-picking': ['cherry-pick', '--continue'],
    reverting: ['revert', '--continue'],
  }[state.state];
  return {
    operation: 'operationContinue',
    summary: `Continue the ${STATE_NOUN[state.state]} in progress.`,
    affectedFiles: [],
    consequences: [
      state.state === 'merging'
        ? 'The merge commit is created from the resolved files.'
        : 'The current step is committed and the remaining steps run.',
    ],
    binding: { state: state.state, step: state.step },
    run: async () => {
      const result = await ctx.cli.run(command, { timeoutMs: ctx.networkTimeoutMs });
      const done = await finishStepwise(ctx, 'operationContinue', 'Continue.', result);
      await cleanupRebaseDirectory(ctx.cli);
      return done;
    },
  };
}

async function planSkip(ctx: PlanContext): Promise<OperationPlan> {
  const state = ctx.repoState;
  if (state.state === 'idle') nothingToContinue(ctx, 'skip');
  if (state.state === 'merging') invalid('A merge cannot be skipped: continue or abort it.');
  if (state.state === 'bisecting') invalid('A bisect cannot be skipped: abort it.');
  const command = {
    rebasing: ['rebase', '--skip'],
    'cherry-picking': ['cherry-pick', '--skip'],
    reverting: ['revert', '--skip'],
  }[state.state];
  return {
    operation: 'operationSkip',
    summary: `Skip the current commit of the ${STATE_NOUN[state.state]} in progress.`,
    affectedFiles: [],
    consequences: [
      'The changes of the commit that stopped are discarded; the remaining steps run.',
    ],
    binding: { state: state.state, step: state.step },
    run: async () => {
      const result = await ctx.cli.run(command, { timeoutMs: ctx.networkTimeoutMs });
      const done = await finishStepwise(ctx, 'operationSkip', 'Skip.', result);
      await cleanupRebaseDirectory(ctx.cli);
      return done;
    },
  };
}

async function planAbort(ctx: PlanContext): Promise<OperationPlan> {
  const state = ctx.repoState;
  if (state.state === 'idle') nothingToContinue(ctx, 'abort');
  const command = {
    merging: ['merge', '--abort'],
    rebasing: ['rebase', '--abort'],
    'cherry-picking': ['cherry-pick', '--abort'],
    reverting: ['revert', '--abort'],
    bisecting: ['bisect', 'reset'],
  }[state.state];
  return {
    operation: 'operationAbort',
    summary: `Abort the ${STATE_NOUN[state.state]} in progress.`,
    affectedFiles: [],
    consequences: [
      'The repository goes back to the state before the operation started; conflict resolutions made so far are discarded.',
    ],
    binding: { state: state.state, step: state.step },
    run: async () => {
      const result = await runOperation('operationAbort', 'Aborted.', () =>
        ctx.cli.runChecked(command),
      );
      await cleanupRebaseDirectory(ctx.cli);
      return { ...result, repoState: await guarded(readRepoState(ctx.cli)) };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// stash
// ---------------------------------------------------------------------------------------------

async function requireStash(ctx: PlanContext, index: number): Promise<GitStashEntry> {
  const entry = (await guarded(readStashList(ctx.cli))).find(
    (candidate) => candidate.index === index,
  );
  if (!entry)
    throw new GitServiceError('STASH_NOT_FOUND', `Stash entry not found: stash@{${index}}`);
  return entry;
}

async function planStashPush(
  ctx: PlanContext,
  request: Request<'stashPush'>,
): Promise<OperationPlan> {
  requireCommits(ctx, 'stash');
  const includeUntracked = request.includeUntracked ?? false;
  const tracked = trackedChanges(ctx.status);
  const untracked = includeUntracked ? ctx.status.untracked : [];
  if (tracked.length === 0 && untracked.length === 0) {
    throw new GitServiceError(
      'NOTHING_TO_STASH',
      ctx.status.untracked.length > 0
        ? 'Only untracked files are present: set includeUntracked to stash them.'
        : 'There are no local changes to stash.',
    );
  }
  const message = request.message?.trim();
  return {
    operation: 'stashPush',
    summary: `Stash ${plural(tracked.length + untracked.length, 'file')}${message ? `: ${message}` : ''}.`,
    affectedFiles: unique([...tracked, ...untracked]).sort(),
    consequences: [
      'The changes are saved in a new stash entry and removed from the working tree.',
      request.keepIndex ? 'Staged changes stay in the index.' : 'The index is reset as well.',
    ],
    binding: { message: message ?? null, includeUntracked, keepIndex: request.keepIndex ?? false },
    run: () =>
      runOperation('stashPush', 'Stashed local changes.', () =>
        ctx.cli.runChecked(
          [
            'stash',
            'push',
            ...(includeUntracked ? ['--include-untracked'] : []),
            ...(request.keepIndex ? ['--keep-index'] : []),
            ...(message ? ['-m', message] : []),
          ],
          { env: STASH_ENV },
        ),
      ),
  };
}

async function planStashApply(
  ctx: PlanContext,
  request: Request<'stashApply'> | Request<'stashPop'>,
  mode: 'apply' | 'pop',
): Promise<OperationPlan> {
  const entry = await requireStash(ctx, request.index);
  const operation = mode === 'apply' ? 'stashApply' : 'stashPop';
  return {
    operation,
    summary: `${mode === 'apply' ? 'Apply' : 'Pop'} ${entry.selector} (${entry.message}).`,
    affectedFiles: [],
    consequences: [
      mode === 'apply'
        ? 'The stash entry is kept.'
        : 'The stash entry is dropped after it applied cleanly; on conflicts it is kept.',
    ],
    binding: { index: request.index, sha: entry.sha },
    run: async () => {
      const result = await ctx.cli.run(['stash', mode, entry.selector], {
        timeoutMs: ctx.networkTimeoutMs,
        env: STASH_ENV,
      });
      return finishStepwise(
        ctx,
        operation,
        `${mode === 'apply' ? 'Apply' : 'Pop'} of ${entry.selector}.`,
        result,
      );
    },
  };
}

async function planStashDrop(
  ctx: PlanContext,
  request: Request<'stashDrop'>,
): Promise<OperationPlan> {
  const entry = await requireStash(ctx, request.index);
  const detail = await guarded(readStashDetail(ctx.cli, entry, { maxBytes: 1024 }));
  const files = [...detail.files.map((file) => file.path), ...detail.untracked];
  return {
    operation: 'stashDrop',
    summary: `Drop ${entry.selector} (${entry.message}).`,
    affectedFiles: files.slice(0, 200),
    consequences: [
      `The stash entry ${entry.selector} "${entry.message}" holds ${plural(detail.stats.files, 'changed file')} (+${detail.stats.additions} -${detail.stats.deletions})${detail.untracked.length > 0 ? ` and ${plural(detail.untracked.length, 'untracked file')}` : ''}; they will be deleted.`,
      `Entries after it are renumbered. The commit ${entry.sha.slice(0, 7)} stays in git's object store until it is pruned.`,
    ],
    binding: { index: request.index, sha: entry.sha },
    run: () =>
      runOperation('stashDrop', `Dropped ${entry.selector}.`, () =>
        ctx.cli.runChecked(['stash', 'drop', entry.selector], { env: STASH_ENV }),
      ),
  };
}

async function planStashBranch(
  ctx: PlanContext,
  request: Request<'stashBranch'>,
): Promise<OperationPlan> {
  const entry = await requireStash(ctx, request.index);
  await assertBranchName(ctx.cli, request.name);
  requireClean(ctx, 'create a branch from a stash');
  const exists = await ctx.cli.run([
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${request.name}`,
  ]);
  if (exists.exitCode === 0) {
    throw new GitServiceError('ALREADY_EXISTS', `Branch already exists: ${request.name}`);
  }
  return {
    operation: 'stashBranch',
    summary: `Create branch ${request.name} from ${entry.selector}.`,
    affectedFiles: [],
    consequences: [
      'The new branch starts at the commit the stash was made on, the stash is applied and then dropped.',
    ],
    binding: { index: request.index, sha: entry.sha, name: request.name },
    run: async () => {
      const result = await ctx.cli.run(['stash', 'branch', request.name, entry.selector], {
        env: STASH_ENV,
      });
      return finishStepwise(
        ctx,
        'stashBranch',
        `Branch ${request.name} created from ${entry.selector}.`,
        result,
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------
// reset --soft / --mixed
// ---------------------------------------------------------------------------------------------

async function planResetMode(
  ctx: PlanContext,
  request: Request<'resetSoft'> | Request<'resetMixed'>,
  mode: 'soft' | 'mixed',
): Promise<OperationPlan> {
  requireCommits(ctx, 'reset');
  const target = await resolveCommit(ctx.cli, request.ref);
  const range = [`${target}..HEAD`];
  const [leaving, count] = await Promise.all([
    commitList(ctx.cli, range),
    commitCount(ctx.cli, range),
  ]);
  const consequences = [
    count > 0
      ? `${plural(count, 'commit')} will no longer be on the current branch (recoverable only through the reflog):`
      : 'No commit leaves the branch.',
    ...leaving.map((line) => `  ${line}`),
    mode === 'soft'
      ? 'The changes of those commits stay staged.'
      : 'The changes of those commits stay in the working tree, unstaged; the index is reset.',
  ];
  return {
    operation: mode === 'soft' ? 'resetSoft' : 'resetMixed',
    summary: `Reset (${mode}) the current branch to ${request.ref} (${target.slice(0, 7)}).`,
    affectedFiles: [],
    consequences,
    binding: { target, mode },
    run: () =>
      runOperation(
        mode === 'soft' ? 'resetSoft' : 'resetMixed',
        `Reset (${mode}) to ${target.slice(0, 7)}.`,
        () => ctx.cli.runChecked(['reset', `--${mode}`, target]),
      ),
  };
}

// ---------------------------------------------------------------------------------------------
// interactive rebase
// ---------------------------------------------------------------------------------------------

async function rangeCommits(cli: GitCli, onto: string): Promise<RangeCommit[]> {
  const result = await guarded(
    cli.runChecked([
      'log',
      '--reverse',
      '-z',
      '--format=%H%x1f%P%x1f%s',
      '--end-of-options',
      `${onto}..HEAD`,
    ]),
  );
  return result.stdout
    .split('\0')
    .map((record) => record.replace(/^\n/, ''))
    .filter(Boolean)
    .map((record) => {
      const [sha, parents, ...subject] = record.split('\x1f');
      return {
        sha: sha ?? '',
        parents: (parents ?? '').split(' ').filter(Boolean),
        subject: subject.join('\x1f'),
      };
    });
}

async function planRebaseInteractive(
  ctx: PlanContext,
  request: Request<'rebaseInteractive'>,
): Promise<OperationPlan> {
  requireCommits(ctx, 'rebase');
  requireClean(ctx, 'rebase');
  if (!ctx.status.branch.name)
    invalid('Interactive rebase needs a checked-out branch (HEAD is detached).');
  const onto = await resolveCommit(ctx.cli, request.onto);
  const range = await rangeCommits(ctx.cli, onto);
  const { items, problems } = resolveTodo(request.todo, range);
  if (problems.length > 0) throw new RebaseTodoInvalidError(problems);
  const { consequences, summary } = describeTodo(items, range);
  const onConflict = request.onConflict ?? 'stop';
  const changed = await ctx.cli.run(['diff', '--name-only', '-z', `${onto}...HEAD`]);
  const files = changed.exitCode === 0 ? changed.stdout.split('\0').filter(Boolean).sort() : [];
  consequences.push(
    onConflict === 'stop'
      ? 'If a commit conflicts the rebase stops: resolve and continue, skip the commit, or abort.'
      : 'If a commit conflicts the rebase is aborted and the repository is left as it was.',
  );
  return {
    operation: 'rebaseInteractive',
    summary: `${summary} Onto ${request.onto}.`,
    affectedFiles: files.slice(0, 200),
    consequences,
    binding: { onto, head: ctx.headOid, todo: items, onConflict },
    run: async () => {
      const directory = join(await guarded(gitDirectory(ctx.cli)), REBASE_WORK_DIRECTORY);
      const todoPath = await writeTodoFiles(directory, buildTodoFiles(items, directory));
      const result = await ctx.cli.run(
        ['-c', 'rebase.autoSquash=false', '-c', 'rebase.updateRefs=false', 'rebase', '-i', onto],
        {
          timeoutMs: ctx.networkTimeoutMs,
          env: {
            DWP_REBASE_TODO: todoPath,
            GIT_SEQUENCE_EDITOR: SEQUENCE_EDITOR_COMMAND,
            GIT_EDITOR: 'true',
          },
        },
      );
      try {
        if (result.exitCode !== 0 && onConflict === 'abort') {
          await ctx.cli.run(['rebase', '--abort']);
          throw new GitServiceError(
            'OPERATION_FAILED',
            'The rebase stopped (conflict or failure) and was aborted; the repository is unchanged.',
          );
        }
        return await finishStepwise(ctx, 'rebaseInteractive', 'Interactive rebase.', result);
      } finally {
        await cleanupRebaseDirectory(ctx.cli);
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// resolve one conflicted file
// ---------------------------------------------------------------------------------------------

async function planResolve(
  ctx: PlanContext,
  request: Request<'resolveConflict'>,
): Promise<OperationPlan> {
  const [spec] = await resolveRepoPaths(ctx.cli.root, [request.path]);
  const file = spec ?? '';
  const entry = (await guarded(unmergedEntries(ctx.cli))).find(
    (candidate) => candidate.path === file,
  );
  if (!entry) {
    throw new GitServiceError('CONFLICT_NOT_FOUND', `${file} has no unresolved conflict.`);
  }
  const markResolved = request.markResolved ?? true;
  if (request.resolution === 'manual') {
    if (request.content === undefined) invalid('content is required for a manual resolution.');
    if (markResolved) {
      const markers = countConflictMarkerLines(request.content);
      if (markers > 0) throw new ConflictMarkersRemainError(file, markers);
    }
  }
  const stage = request.resolution === 'ours' ? 2 : 3;
  const sideExists = entry.stages.has(stage);
  return {
    operation: 'resolveConflict',
    summary: `Resolve ${file} (${request.resolution}).`,
    affectedFiles: [file],
    consequences: [
      request.resolution === 'manual'
        ? markResolved
          ? 'The file is replaced by the given content and staged as resolved.'
          : 'The given content is saved in the working tree; the file stays conflicted until marked resolved.'
        : sideExists
          ? `The file takes ${request.resolution === 'ours' ? 'our' : 'their'} version and is staged as resolved.`
          : `${request.resolution === 'ours' ? 'Our' : 'Their'} side deleted the file: the deletion is accepted.`,
    ],
    binding: { path: file, resolution: request.resolution },
    run: async () => {
      if (request.resolution === 'manual') {
        const absolute = join(ctx.cli.root, file);
        try {
          const info = await lstat(absolute);
          if (!info.isFile()) invalid(`${file} is not a regular file.`);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        await writeFile(absolute, request.content ?? '', 'utf8');
        if (markResolved) await guarded(ctx.cli.runChecked(['add', '--', file]));
      } else if (sideExists) {
        await guarded(ctx.cli.runChecked(['checkout', `--${request.resolution}`, '--', file]));
        await guarded(ctx.cli.runChecked(['add', '--', file]));
      } else {
        await guarded(ctx.cli.runChecked(['rm', '-q', '--', file]));
      }
      const remaining = (await guarded(unmergedEntries(ctx.cli))).length;
      const repoState = await guarded(readRepoState(ctx.cli));
      return {
        operation: 'resolveConflict',
        summary: `${markResolved || request.resolution !== 'manual' ? 'Resolved' : 'Saved'} ${file}; ${plural(remaining, 'conflicted file')} left.`,
        output: `${plural(remaining, 'conflicted file')} left.`,
        repoState,
      };
    },
  };
}
