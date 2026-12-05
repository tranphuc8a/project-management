import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GIT_OPERATION_IDS,
  GitBranchListSchema,
  GitDiffSchema,
  GitHistorySchema,
  GitOperationDescriptionSchema,
  GitOperationResultSchema,
  GitRemoteSchema,
  GitStatusSchema,
  type GitOperationRequest,
} from '@dwp/contracts';
import { GitNotRepositoryError } from '@dwp/host';
import type { ProjectRecord } from '@dwp/storage';
import {
  ConfirmationRequiredError,
  DESTRUCTIVE_GIT_OPERATIONS,
  DirtyWorkingTreeError,
  GIT_OPERATIONS,
  GitOperationFailedError,
  GitPathNotAllowedError,
  GitService,
  GitServiceError,
  isDestructiveOperation,
} from '../../src/git/service';
import { ProjectNotFoundError } from '../../src/projects/service';
import {
  attachBareRemote,
  commitFiles,
  createRepository,
  git,
  ISOLATED_GIT_ENV,
  removeTempDirectories,
  tempDirectory,
  write,
} from './fixture';

afterEach(removeTempDirectories);

const PROJECT = 'project-1';

function projectRecord(path: string, id = PROJECT): ProjectRecord {
  return {
    id,
    name: id,
    description: '',
    path,
    projectType: null,
    language: null,
    framework: null,
    workingDirectory: path,
    defaultPort: null,
    tags: [],
    favorite: false,
    pinned: false,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

interface Harness {
  directory: string;
  service: GitService;
  clock: { now: number };
}

function serviceFor(
  paths: Record<string, string>,
  options: { ttl?: number } = {},
): { service: GitService; clock: { now: number } } {
  const clock = { now: 1_000_000 };
  const service = new GitService({
    projects: { getProject: (id) => (paths[id] ? projectRecord(paths[id], id) : null) },
    git: { env: ISOLATED_GIT_ENV },
    now: () => clock.now,
    ...(options.ttl === undefined ? {} : { confirmationTtlMs: options.ttl }),
  });
  return { service, clock };
}

/** Repository with two commits and a clean tree. */
async function harness(): Promise<Harness> {
  const directory = await createRepository();
  await commitFiles(directory, { 'a.txt': 'a1\n', 'b.txt': 'b1\n' }, 'first');
  await commitFiles(directory, { 'c.txt': 'c1\n' }, 'second');
  return { directory, ...serviceFor({ [PROJECT]: directory }) };
}

const read = (directory: string, name: string) => readFile(join(directory, name), 'utf8');
const head = (directory: string) => git(directory, 'rev-parse', 'HEAD').trim();

async function expectConfirmation(
  promise: Promise<unknown>,
  reason: ConfirmationRequiredError['reason'] = 'missing',
): Promise<ConfirmationRequiredError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ConfirmationRequiredError);
  const confirmation = error as ConfirmationRequiredError;
  expect(confirmation.code).toBe('CONFIRMATION_REQUIRED');
  expect(confirmation.reason).toBe(reason);
  expect(confirmation.description.confirmationToken).toBeTruthy();
  return confirmation;
}

describe('operation classification table', () => {
  it('classifies every operation id, and the contract list matches the table', () => {
    expect(Object.keys(GIT_OPERATIONS).sort()).toEqual([...GIT_OPERATION_IDS].sort());
  });

  it('marks exactly the destructive and history-rewriting operations', () => {
    expect([...DESTRUCTIVE_GIT_OPERATIONS].sort()).toEqual(
      [
        'amend',
        'checkoutForce',
        'cleanUntracked',
        'deleteBranchForce',
        'discardChanges',
        'forcePush',
        'pullRebase',
        'rebase',
        'rebaseInteractive',
        'remoteRemove',
        'resetHard',
        'resetMixed',
        'resetSoft',
        'stashDrop',
      ].sort(),
    );
    for (const operation of [
      'stage',
      'unstage',
      'commit',
      'createBranch',
      'checkout',
      'fetch',
      'pull',
      'push',
      'deleteBranch',
    ] as const) {
      expect(isDestructiveOperation(operation)).toBe(false);
    }
    for (const operation of DESTRUCTIVE_GIT_OPERATIONS) {
      expect(GIT_OPERATIONS[operation].risk).toBeTruthy();
    }
  });
});

describe('destructive operations never run without a valid confirmation', () => {
  it('discardChanges: lists the file that would be lost and keeps the edit', async () => {
    const { directory, service } = await harness();
    await write(directory, 'a.txt', 'precious unsaved work\n');
    await write(directory, 'b.txt', 'other edit\n');

    const description = (
      await expectConfirmation(service.discardChanges(PROJECT, { paths: ['a.txt'] }))
    ).description;
    expect(description).toMatchObject({
      operation: 'discardChanges',
      destructive: true,
      affectedFiles: ['a.txt'],
    });
    expect(description.consequences.join(' ')).toMatch(/permanently lost/);
    expect(await read(directory, 'a.txt')).toBe('precious unsaved work\n');
    expect(await read(directory, 'b.txt')).toBe('other edit\n');
  });

  it('discardChanges with a token restores only the listed files', async () => {
    const { directory, service } = await harness();
    await write(directory, 'a.txt', 'edit a\n');
    await write(directory, 'b.txt', 'edit b\n');
    const description = await service.describeOperation(PROJECT, {
      operation: 'discardChanges',
      paths: ['a.txt'],
    });
    expect(() => GitOperationDescriptionSchema.parse(description)).not.toThrow();
    const result = await service.discardChanges(PROJECT, {
      paths: ['a.txt'],
      confirmation: { token: description.confirmationToken ?? '' },
    });
    expect(result.operation).toBe('discardChanges');
    expect(await read(directory, 'a.txt')).toBe('a1\n');
    expect(await read(directory, 'b.txt')).toBe('edit b\n');
  });

  it('resetHard: names the lost files and commits, and moves nothing without a token', async () => {
    const { directory, service } = await harness();
    const before = head(directory);
    await write(directory, 'a.txt', 'dirty\n');
    await write(directory, 'staged.txt', 'staged new\n');
    git(directory, 'add', 'staged.txt');

    const error = await expectConfirmation(service.resetHard(PROJECT, { ref: 'HEAD~1' }));
    expect(error.description.affectedFiles).toEqual(['a.txt', 'staged.txt']);
    expect(error.description.consequences.join('\n')).toMatch(/1 commit will no longer be on/);
    expect(error.description.consequences.join('\n')).toContain('second');
    expect(head(directory)).toBe(before);
    expect(await read(directory, 'a.txt')).toBe('dirty\n');
    expect(await read(directory, 'staged.txt')).toBe('staged new\n');

    await service.resetHard(PROJECT, {
      ref: 'HEAD~1',
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(head(directory)).not.toBe(before);
    expect(await read(directory, 'a.txt')).toBe('a1\n');
    expect(git(directory, 'status', '--porcelain')).toBe('');
  });

  it('cleanUntracked: lists exactly the untracked files and keeps ignored ones', async () => {
    const { directory, service } = await harness();
    await write(directory, '.gitignore', 'ignored.log\n');
    git(directory, 'add', '.gitignore');
    git(directory, 'commit', '-q', '-m', 'ignore');
    await write(directory, 'scratch.txt', 'untracked\n');
    await mkdir(join(directory, 'tmp'));
    await write(directory, 'tmp/notes.txt', 'notes\n');
    await write(directory, 'ignored.log', 'log\n');

    const error = await expectConfirmation(service.cleanUntracked(PROJECT));
    expect(error.description.affectedFiles).toEqual(['scratch.txt', 'tmp/notes.txt']);
    expect(await read(directory, 'scratch.txt')).toBe('untracked\n');
    expect(await read(directory, 'tmp/notes.txt')).toBe('notes\n');

    await service.cleanUntracked(PROJECT, {
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(git(directory, 'status', '--porcelain', '--ignored').trim()).toBe('!! ignored.log');
  });

  it('checkoutForce: refuses silently-lossy checkout, needs a token to discard', async () => {
    const { directory, service } = await harness();
    git(directory, 'branch', 'other');
    await write(directory, 'a.txt', 'dirty\n');

    await expect(service.checkout(PROJECT, { ref: 'other' })).rejects.toMatchObject({
      name: 'DirtyWorkingTreeError',
      code: 'DIRTY_WORKING_TREE',
      files: ['a.txt'],
    });
    expect(await read(directory, 'a.txt')).toBe('dirty\n');

    const error = await expectConfirmation(
      service.checkout(PROJECT, { ref: 'other', force: true }),
    );
    expect(error.description.affectedFiles).toEqual(['a.txt']);
    expect(git(directory, 'branch', '--show-current').trim()).toBe('main');
    expect(await read(directory, 'a.txt')).toBe('dirty\n');

    await service.checkout(PROJECT, {
      ref: 'other',
      force: true,
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(git(directory, 'branch', '--show-current').trim()).toBe('other');
    expect(await read(directory, 'a.txt')).toBe('a1\n');
  });

  it('deleteBranch --force: reports commits that exist only on the branch', async () => {
    const { directory, service } = await harness();
    git(directory, 'checkout', '-q', '-b', 'wip');
    await commitFiles(directory, { 'wip.txt': 'w' }, 'work in progress');
    git(directory, 'checkout', '-q', 'main');

    // The safe delete is refused by git itself: unmerged.
    await expect(service.deleteBranch(PROJECT, { branch: 'wip' })).rejects.toBeInstanceOf(
      GitOperationFailedError,
    );
    const error = await expectConfirmation(
      service.deleteBranch(PROJECT, { branch: 'wip', force: true }),
    );
    expect(error.description.consequences.join('\n')).toContain('work in progress');
    expect(git(directory, 'branch', '--list', 'wip').trim()).toBe('wip');

    await service.deleteBranch(PROJECT, {
      branch: 'wip',
      force: true,
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(git(directory, 'branch', '--list', 'wip').trim()).toBe('');
  });

  it('deleteBranch without force removes a merged branch with no confirmation', async () => {
    const { directory, service } = await harness();
    git(directory, 'branch', 'merged');
    await service.deleteBranch(PROJECT, { branch: 'merged' });
    expect(git(directory, 'branch', '--list', 'merged').trim()).toBe('');
    await expect(service.deleteBranch(PROJECT, { branch: 'main' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('amend: rewrites history only with a token and warns when already pushed', async () => {
    const { directory, service } = await harness();
    await attachBareRemote(directory);
    const before = head(directory);
    await write(directory, 'c.txt', 'c2\n');
    git(directory, 'add', 'c.txt');

    const error = await expectConfirmation(
      service.commit(PROJECT, { amend: true, message: 'second (amended)' }),
    );
    expect(head(directory)).toBe(before);
    expect(error.description.consequences.join('\n')).toMatch(/origin\/main/);
    expect(error.description.affectedFiles).toContain('c.txt');

    const result = await service.commit(PROJECT, {
      amend: true,
      message: 'second (amended)',
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(head(directory)).not.toBe(before);
    expect(result.commit?.subject).toBe('second (amended)');
  });

  it('rebase: requires a token, a clean tree, and aborts on conflicts', async () => {
    const { directory, service } = await harness();
    git(directory, 'checkout', '-q', '-b', 'feature', 'HEAD~1');
    await commitFiles(directory, { 'f.txt': 'feature\n' }, 'feature work');
    await commitFiles(directory, { 'c.txt': 'feature c\n' }, 'feature touches c');
    const before = head(directory);

    // Dirty tree is refused outright.
    await write(directory, 'f.txt', 'dirty\n');
    await expect(service.rebase(PROJECT, { onto: 'main' })).rejects.toBeInstanceOf(
      DirtyWorkingTreeError,
    );
    git(directory, 'checkout', '--', 'f.txt');

    const error = await expectConfirmation(service.rebase(PROJECT, { onto: 'main' }));
    expect(head(directory)).toBe(before);
    expect(error.description.consequences.join('\n')).toMatch(/2 commits will be rewritten/);

    await expect(
      service.rebase(PROJECT, {
        onto: 'main',
        confirmation: { token: error.description.confirmationToken ?? '' },
      }),
    ).rejects.toMatchObject({ code: 'OPERATION_FAILED' });
    // The conflicting rebase was aborted: same commit, no rebase in progress, clean tree.
    expect(head(directory)).toBe(before);
    expect(git(directory, 'status', '--porcelain')).toBe('');
    expect(git(directory, 'branch', '--show-current').trim()).toBe('feature');
  });

  it('rebase succeeds when there is no conflict', async () => {
    const { directory, service } = await harness();
    git(directory, 'checkout', '-q', '-b', 'feature', 'HEAD~1');
    await commitFiles(directory, { 'f.txt': 'feature\n' }, 'feature work');
    const description = await service.describeOperation(PROJECT, {
      operation: 'rebase',
      onto: 'main',
    });
    await service.rebase(PROJECT, {
      onto: 'main',
      confirmation: { token: description.confirmationToken ?? '' },
    });
    expect(git(directory, 'log', '--format=%s', '-3').trim().split('\n')).toEqual([
      'feature work',
      'second',
      'first',
    ]);
  });

  it('forcePush: lists remote commits that would be overwritten and uses a lease', async () => {
    const { directory, service } = await harness();
    const bare = await attachBareRemote(directory);
    // Someone else pushes a commit; we fetched it, then rewrote our own history.
    const other = await tempDirectory();
    git(other, 'clone', '-q', bare, 'clone');
    const clone = join(other, 'clone');
    git(clone, 'config', 'user.name', 'Other');
    git(clone, 'config', 'user.email', 'o@example.com');
    await commitFiles(clone, { 'theirs.txt': 't' }, 'teammate commit');
    git(clone, 'push', '-q', 'origin', 'main');
    await service.fetch(PROJECT, {});
    git(directory, 'reset', '-q', '--hard', 'HEAD~1');
    await commitFiles(directory, { 'mine.txt': 'm' }, 'my rewritten commit');
    const remoteBefore = git(bare, 'rev-parse', 'main').trim();

    const error = await expectConfirmation(service.forcePush(PROJECT, {}));
    expect(error.description.consequences.join('\n')).toContain('teammate commit');
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(remoteBefore);

    await service.forcePush(PROJECT, {
      confirmation: { token: error.description.confirmationToken ?? '' },
    });
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(head(directory));
  });

  it('forcePush respects the lease when the remote moved after the preview', async () => {
    const { directory, service } = await harness();
    const bare = await attachBareRemote(directory);
    git(directory, 'commit', '-q', '--amend', '-m', 'second (rewritten)');
    const description = await service.describeOperation(PROJECT, { operation: 'forcePush' });
    // The remote moves behind our back, without us fetching.
    const other = await tempDirectory();
    git(other, 'clone', '-q', bare, 'clone');
    const clone = join(other, 'clone');
    git(clone, 'config', 'user.name', 'Other');
    git(clone, 'config', 'user.email', 'o@example.com');
    await commitFiles(clone, { 'sneaky.txt': 's' }, 'sneaky commit');
    git(clone, 'push', '-q', 'origin', 'main');
    const remoteBefore = git(bare, 'rev-parse', 'main').trim();

    await expect(
      service.forcePush(PROJECT, {
        confirmation: { token: description.confirmationToken ?? '' },
      }),
    ).rejects.toBeInstanceOf(GitOperationFailedError);
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(remoteBefore);
  });
});

describe('confirmation tokens', () => {
  async function dirtyHarness() {
    const context = await harness();
    await write(context.directory, 'a.txt', 'work to protect\n');
    return context;
  }

  const discardAll: GitOperationRequest = { operation: 'discardChanges', paths: ['.'] };

  it('rejects an unknown or malformed token and keeps the file', async () => {
    const { directory, service } = await dirtyHarness();
    for (const token of ['nope', ' ', 'x'.repeat(40)]) {
      await expectConfirmation(
        service.discardChanges(PROJECT, { paths: ['.'], confirmation: { token } }),
        'invalid',
      );
    }
    expect(await read(directory, 'a.txt')).toBe('work to protect\n');
  });

  it('rejects an expired token', async () => {
    const { directory, service, clock } = await dirtyHarness();
    const { confirmationToken } = await service.describeOperation(PROJECT, discardAll);
    clock.now += 61_000;
    await expectConfirmation(
      service.discardChanges(PROJECT, {
        paths: ['.'],
        confirmation: { token: confirmationToken ?? '' },
      }),
      'expired',
    );
    expect(await read(directory, 'a.txt')).toBe('work to protect\n');
  });

  it('is invalidated when the same file is edited again after the preview', async () => {
    const { directory, service } = await dirtyHarness();
    const { confirmationToken } = await service.describeOperation(PROJECT, discardAll);
    // Same status line (` M a.txt`), different content: more work that was never previewed.
    await write(directory, 'a.txt', 'even more work\n');
    await expectConfirmation(
      service.discardChanges(PROJECT, {
        paths: ['.'],
        confirmation: { token: confirmationToken ?? '' },
      }),
      'stale',
    );
    expect(await read(directory, 'a.txt')).toBe('even more work\n');
  });

  it('is invalidated when another file changes or a commit is made', async () => {
    const { directory, service } = await dirtyHarness();
    const first = await service.describeOperation(PROJECT, discardAll);
    await write(directory, 'b.txt', 'new edit\n');
    await expectConfirmation(
      service.discardChanges(PROJECT, {
        paths: ['.'],
        confirmation: { token: first.confirmationToken ?? '' },
      }),
      'stale',
    );

    const second = await service.describeOperation(PROJECT, discardAll);
    git(directory, 'commit', '-q', '-a', '-m', 'someone committed meanwhile');
    await write(directory, 'a.txt', 'fresh edit\n');
    await expectConfirmation(
      service.discardChanges(PROJECT, {
        paths: ['.'],
        confirmation: { token: second.confirmationToken ?? '' },
      }),
      'stale',
    );
    expect(await read(directory, 'a.txt')).toBe('fresh edit\n');
  });

  it('cannot be reused: a second use is refused and loses nothing', async () => {
    const { directory, service } = await dirtyHarness();
    const { confirmationToken } = await service.describeOperation(PROJECT, discardAll);
    const confirmation = { token: confirmationToken ?? '' };
    await service.discardChanges(PROJECT, { paths: ['.'], confirmation });
    expect(await read(directory, 'a.txt')).toBe('a1\n');

    await write(directory, 'a.txt', 'new work after the first discard\n');
    await expectConfirmation(
      service.discardChanges(PROJECT, { paths: ['.'], confirmation }),
      'used',
    );
    expect(await read(directory, 'a.txt')).toBe('new work after the first discard\n');
  });

  it('is single use even under concurrent requests', async () => {
    const { directory, service } = await dirtyHarness();
    const { confirmationToken } = await service.describeOperation(PROJECT, discardAll);
    const confirmation = { token: confirmationToken ?? '' };
    const results = await Promise.allSettled([
      service.discardChanges(PROJECT, { paths: ['.'], confirmation }),
      service.discardChanges(PROJECT, { paths: ['.'], confirmation }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await read(directory, 'a.txt')).toBe('a1\n');
  });

  it('is bound to its operation and arguments', async () => {
    const { directory, service } = await dirtyHarness();
    await write(directory, 'b.txt', 'b edit\n');
    const forA = await service.describeOperation(PROJECT, {
      operation: 'discardChanges',
      paths: ['a.txt'],
    });
    // Different paths.
    await expectConfirmation(
      service.discardChanges(PROJECT, {
        paths: ['b.txt'],
        confirmation: { token: forA.confirmationToken ?? '' },
      }),
      'invalid',
    );
    // Different operation, even with identical state.
    const forA2 = await service.describeOperation(PROJECT, {
      operation: 'discardChanges',
      paths: ['a.txt'],
    });
    await expectConfirmation(
      service.resetHard(PROJECT, {
        ref: 'HEAD',
        confirmation: { token: forA2.confirmationToken ?? '' },
      }),
      'invalid',
    );
    expect(await read(directory, 'a.txt')).toBe('work to protect\n');
    expect(await read(directory, 'b.txt')).toBe('b edit\n');
  });

  it('is bound to the project', async () => {
    const first = await dirtyHarness();
    const second = await harness();
    await write(second.directory, 'a.txt', 'work to protect\n');
    const { service } = serviceFor({ one: first.directory, two: second.directory });
    const { confirmationToken } = await service.describeOperation('one', discardAll);
    await expectConfirmation(
      service.discardChanges('two', {
        paths: ['.'],
        confirmation: { token: confirmationToken ?? '' },
      }),
      'invalid',
    );
    expect(await read(second.directory, 'a.txt')).toBe('work to protect\n');
  });

  it('a refusal hands back a description whose fresh token works', async () => {
    const { directory, service } = await dirtyHarness();
    const refusal = await expectConfirmation(service.discardChanges(PROJECT, { paths: ['.'] }));
    await service.discardChanges(PROJECT, {
      paths: ['.'],
      confirmation: { token: refusal.description.confirmationToken ?? '' },
    });
    expect(await read(directory, 'a.txt')).toBe('a1\n');
  });

  it('safe operations are described without a token', async () => {
    const { service } = await dirtyHarness();
    const description = await service.describeOperation(PROJECT, {
      operation: 'stage',
      paths: ['a.txt'],
    });
    expect(description).toMatchObject({
      destructive: false,
      confirmationToken: null,
      affectedFiles: ['a.txt'],
    });
  });
});

describe('safe operations need no confirmation (SC-006)', () => {
  it('stages and commits in two calls, leaving a clean tree', async () => {
    const { directory, service } = await harness();
    await write(directory, 'a.txt', 'a2\n');
    await write(directory, 'new.txt', 'new\n');

    const staged = await service.stage(PROJECT, ['a.txt', 'new.txt']);
    expect(GitOperationResultSchema.parse(staged).operation).toBe('stage');
    expect((await service.status(PROJECT)).staged.map((change) => change.path)).toEqual([
      'a.txt',
      'new.txt',
    ]);

    const committed = await service.commit(PROJECT, { message: 'Update a, add new' });
    expect(committed.commit).toMatchObject({ subject: 'Update a, add new' });
    expect((await service.status(PROJECT)).clean).toBe(true);
  });

  it('unstage keeps the content, also before the first commit', async () => {
    const { directory, service } = await harness();
    await write(directory, 'a.txt', 'a2\n');
    await service.stage(PROJECT, ['a.txt']);
    await service.unstage(PROJECT, ['a.txt']);
    expect(await read(directory, 'a.txt')).toBe('a2\n');
    expect((await service.status(PROJECT)).staged).toEqual([]);

    const fresh = await createRepository();
    const { service: freshService } = serviceFor({ fresh });
    await write(fresh, 'x.txt', 'x\n');
    await freshService.stage('fresh', ['x.txt']);
    await freshService.unstage('fresh', ['x.txt']);
    expect((await freshService.status('fresh')).untracked).toEqual(['x.txt']);
  });

  it('refuses an empty commit and an empty message with clear codes', async () => {
    const { directory, service } = await harness();
    await expect(service.commit(PROJECT, { message: 'nothing' })).rejects.toMatchObject({
      code: 'NOTHING_TO_COMMIT',
    });
    await write(directory, 'a.txt', 'a2\n');
    await service.stage(PROJECT, ['a.txt']);
    await expect(service.commit(PROJECT, { message: '   ' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('creates and switches branches; checkout of a clean tree and untracked files is allowed', async () => {
    const { directory, service } = await harness();
    await service.createBranch(PROJECT, { name: 'feature/login' });
    await write(directory, 'untracked.txt', 'u\n');
    await service.checkout(PROJECT, { ref: 'feature/login' });
    expect(git(directory, 'branch', '--show-current').trim()).toBe('feature/login');
    await service.createBranch(PROJECT, { name: 'other', from: 'main', checkout: true });
    expect(git(directory, 'branch', '--show-current').trim()).toBe('other');
    expect(await read(directory, 'untracked.txt')).toBe('u\n');
    await expect(service.createBranch(PROJECT, { name: '-bad' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(service.createBranch(PROJECT, { name: 'a..b' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(service.checkout(PROJECT, { ref: 'does-not-exist' })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
  });
});

describe('reads on a repository with branches and a remote', () => {
  it('reports status, history, diff, branches and remotes consistently', async () => {
    const { directory, service } = await harness();
    const bare = await attachBareRemote(directory);
    git(directory, 'checkout', '-q', '-b', 'feature');
    await commitFiles(directory, { 'feature.txt': 'f\n' }, 'feature commit');
    await write(directory, 'a.txt', 'a changed\n');
    await write(directory, 'loose.txt', 'loose\n');

    const status = GitStatusSchema.parse(await service.status(PROJECT));
    expect(status.branch).toMatchObject({ name: 'feature', upstream: null });
    expect(status.unstaged).toEqual([{ path: 'a.txt', kind: 'modified' }]);
    expect(status.untracked).toEqual(['loose.txt']);

    const history = GitHistorySchema.parse(await service.history(PROJECT, { limit: 2 }));
    expect(history.commits.map((commit) => commit.subject)).toEqual(['feature commit', 'second']);
    expect(history.hasMore).toBe(true);

    const diff = GitDiffSchema.parse(await service.diff(PROJECT, { path: 'a.txt' }));
    expect(diff.files).toHaveLength(1);
    expect(diff.patch).toContain('+a changed');

    // An untracked file is shown whole as a new file; the same path without the flag stays empty.
    const loose = GitDiffSchema.parse(
      await service.diff(PROJECT, { path: 'loose.txt', untracked: true }),
    );
    expect(loose).toMatchObject({ untracked: true, size: 6, truncated: false });
    expect(loose.files).toMatchObject([{ path: 'loose.txt', kind: 'added', additions: 1 }]);
    expect(loose.patch).toContain('+loose\n');
    expect(GitDiffSchema.parse(await service.diff(PROJECT, { path: 'loose.txt' })).patch).toBe('');
    expect(git(directory, 'ls-files', '--stage', 'loose.txt')).toBe('');

    const branches = GitBranchListSchema.parse(await service.branches(PROJECT));
    expect(branches.current).toBe('feature');
    expect(branches.branches.map((branch) => branch.name).sort()).toEqual([
      'feature',
      'main',
      'origin/main',
    ]);

    const remotes = (await service.remotes(PROJECT)).map((remote) => GitRemoteSchema.parse(remote));
    expect(remotes).toEqual([{ name: 'origin', fetchUrl: bare, pushUrl: bare }]);
  });

  it('fetch brings in remote commits (behind), push publishes (ahead), pull fast-forwards', async () => {
    const { directory, service } = await harness();
    const bare = await attachBareRemote(directory);
    const other = await tempDirectory();
    git(other, 'clone', '-q', bare, 'clone');
    const clone = join(other, 'clone');
    git(clone, 'config', 'user.name', 'Other');
    git(clone, 'config', 'user.email', 'o@example.com');
    await commitFiles(clone, { 'remote.txt': 'r\n' }, 'remote commit');
    git(clone, 'push', '-q', 'origin', 'main');

    await service.fetch(PROJECT, {});
    expect((await service.status(PROJECT)).branch).toMatchObject({ ahead: 0, behind: 1 });
    await service.pull(PROJECT, {});
    expect(await read(directory, 'remote.txt')).toBe('r\n');

    await commitFiles(directory, { 'local.txt': 'l\n' }, 'local commit');
    expect((await service.status(PROJECT)).branch).toMatchObject({ ahead: 1, behind: 0 });
    await service.push(PROJECT, {});
    expect(git(bare, 'log', '-1', '--format=%s', 'main').trim()).toBe('local commit');
    expect((await service.status(PROJECT)).branch).toMatchObject({ ahead: 0, behind: 0 });
  });

  it('only talks to configured remotes, never to an arbitrary URL', async () => {
    const { service } = await harness();
    await expect(
      service.fetch(PROJECT, { remote: 'https://evil.example/x.git' }),
    ).rejects.toMatchObject({
      code: 'REMOTE_NOT_FOUND',
    });
    await expect(
      service.fetch(PROJECT, { remote: '--upload-pack=touch /tmp/pwned' }),
    ).rejects.toBeInstanceOf(GitServiceError);
    await expect(service.fetch(PROJECT, {})).rejects.toMatchObject({ code: 'REMOTE_NOT_FOUND' });
  });

  it('masks credentials in remote URLs and in fetch errors', async () => {
    const { directory, service } = await harness();
    git(directory, 'remote', 'add', 'origin', 'https://bob:hunter2token@127.0.0.1:1/repo.git');
    const remotes = await service.remotes(PROJECT);
    expect(remotes[0]?.fetchUrl).toBe('https://***@127.0.0.1:1/repo.git');
    const error = await service.fetch(PROJECT, {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GitOperationFailedError);
    const text = JSON.stringify(error, Object.getOwnPropertyNames(error));
    expect(text).not.toContain('hunter2token');
  });
});

describe('repository and path validation', () => {
  it('rejects a project whose directory is not a repository', async () => {
    const directory = await tempDirectory();
    const { service } = serviceFor({ [PROJECT]: directory });
    await expect(service.status(PROJECT)).rejects.toBeInstanceOf(GitNotRepositoryError);
    await expect(service.stage(PROJECT, ['a.txt'])).rejects.toBeInstanceOf(GitNotRepositoryError);
  });

  it('rejects an unknown project', async () => {
    const { service } = await harness();
    await expect(service.status('missing')).rejects.toBeInstanceOf(ProjectNotFoundError);
  });

  it('blocks path traversal, escaping symlinks, .git internals and malformed paths', async () => {
    const { directory, service } = await harness();
    const outside = await tempDirectory();
    await writeFile(join(outside, 'secret.txt'), 'secret');
    await symlink(outside, join(directory, 'escape'));
    await symlink(join(outside, 'secret.txt'), join(directory, 'secret-link'));

    const bad = [
      '../outside.txt',
      'sub/../../outside.txt',
      outside,
      join(outside, 'secret.txt'),
      'escape/secret.txt',
      'secret-link',
      '.git/config',
      '.GIT/hooks',
      'a\0b',
      '',
    ];
    for (const path of bad) {
      await expect(service.stage(PROJECT, [path])).rejects.toBeInstanceOf(GitPathNotAllowedError);
      await expect(service.discardChanges(PROJECT, { paths: [path] })).rejects.toBeInstanceOf(
        GitPathNotAllowedError,
      );
      await expect(service.diff(PROJECT, { path })).rejects.toBeInstanceOf(GitPathNotAllowedError);
    }
    await expect(service.stage(PROJECT, [])).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('secret');
  });

  it('keeps the new-file diff of untracked paths inside the repository', async () => {
    const { directory, service } = await harness();
    const outside = await tempDirectory();
    await writeFile(join(outside, 'secret.txt'), 'secret');
    await symlink(outside, join(directory, 'escape'));
    await symlink(join(outside, 'secret.txt'), join(directory, 'secret-link'));
    const bad = ['../outside.txt', join(outside, 'secret.txt'), 'escape/secret.txt', 'secret-link'];
    for (const path of [...bad, '.git/config', 'a\0b', '']) {
      await expect(service.diff(PROJECT, { path, untracked: true })).rejects.toBeInstanceOf(
        GitPathNotAllowedError,
      );
    }
  }, 20_000);

  it('accepts inside paths in several spellings and handles names that look like options', async () => {
    const { directory, service } = await harness();
    await mkdir(join(directory, 'sub'));
    await write(directory, 'sub/in.txt', 'in\n');
    await write(directory, '-n', 'dash\n');
    await write(directory, '--force', 'dash dash\n');
    await write(directory, ':(glob)*.txt', 'magic\n');

    await service.stage(PROJECT, [
      './sub/../sub/in.txt',
      join(directory, '-n'),
      '-n',
      '--force',
      ':(glob)*.txt',
    ]);
    const staged = (await service.status(PROJECT)).staged.map((change) => change.path).sort();
    // Pathspec magic is taken literally: only the file with that exact name was staged.
    expect(staged).toEqual([':(glob)*.txt', '--force', '-n', 'sub/in.txt'].sort());
  });

  it('a pathspec glob cannot widen a destructive operation', async () => {
    const { directory, service } = await harness();
    await write(directory, 'a.txt', 'edit a\n');
    await write(directory, 'b.txt', 'edit b\n');
    const error = await expectConfirmation(
      service.discardChanges(PROJECT, { paths: [':(glob)*.txt'] }),
    );
    expect(error.description.affectedFiles).toEqual([]);
    expect(await read(directory, 'a.txt')).toBe('edit a\n');
    expect(await read(directory, 'b.txt')).toBe('edit b\n');
  });

  it('rejects a revision that looks like an option', async () => {
    const { service } = await harness();
    await expect(service.resetHard(PROJECT, { ref: '--hard' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(service.rebase(PROJECT, { onto: '-i' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });
});
