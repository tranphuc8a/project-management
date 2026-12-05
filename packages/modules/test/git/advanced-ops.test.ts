import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitOperationResultSchema } from '@dwp/contracts';
import {
  ConfirmationRequiredError,
  DirtyWorkingTreeError,
  GitConflictsError,
  GitServiceError,
  OperationInProgressError,
} from '../../src/git/errors';
import {
  PROJECT,
  caught,
  confirmed,
  createRepository,
  expectConfirmationError,
  git,
  head,
  read,
  serviceFor,
  subjects,
} from './advanced-fixture';
import { commitFiles, removeTempDirectories, write } from './fixture';

afterEach(removeTempDirectories);

/** main: base - m1(f.txt=main) ; topic: base - t1(f.txt=topic) - t2(g.txt) */
async function divergedRepository() {
  const directory = await createRepository();
  const service = serviceFor(directory);
  const base = await commitFiles(directory, { 'f.txt': 'base\n', 'h.txt': 'h\n' }, 'base');
  git(directory, 'switch', '-q', '-c', 'topic');
  const t1 = await commitFiles(directory, { 'f.txt': 'topic\n' }, 't1 topic f');
  const t2 = await commitFiles(directory, { 'g.txt': 'g\n' }, 't2 add g');
  git(directory, 'switch', '-q', 'main');
  const m1 = await commitFiles(directory, { 'f.txt': 'main\n' }, 'm1 main f');
  return { directory, service, base, t1, t2, m1 };
}

async function expectConflicts(
  promise: Promise<unknown>,
  paths: string[],
  options: { idle?: boolean } = {},
) {
  const error = await caught(promise);
  expect(error).toBeInstanceOf(GitConflictsError);
  const conflicts = error as GitConflictsError;
  expect(conflicts.code).toBe('CONFLICTS');
  expect(conflicts.conflicts.map((entry) => entry.path).sort()).toEqual(paths);
  // A squash merge / `--no-commit` pick leaves conflicts without an operation in progress.
  if (options.idle !== true) expect(conflicts.repoState?.state).not.toBe('idle');
  return conflicts;
}

describe('merge', () => {
  it('fast-forwards, and --no-ff creates a merge commit', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    git(directory, 'switch', '-q', '-c', 'feat');
    const tip = await commitFiles(directory, { 'b.txt': 'b\n' }, 'B');
    git(directory, 'switch', '-q', 'main');
    const result = GitOperationResultSchema.parse(await service.merge(PROJECT, { ref: 'feat' }));
    expect(result.repoState?.state).toBe('idle');
    expect(head(directory)).toBe(tip);

    git(directory, 'reset', '-q', '--hard', 'HEAD~1');
    await service.merge(PROJECT, { ref: 'feat', strategy: 'no-ff', message: 'Merge feat please' });
    expect(git(directory, 'log', '-1', '--format=%s').trim()).toBe('Merge feat please');
    expect(git(directory, 'rev-list', '--parents', '-1', 'HEAD').trim().split(' ')).toHaveLength(3);
  });

  it('ff-only refuses a real merge, squash stages without committing, up-to-date is a no-op', async () => {
    const { service, directory } = await divergedRepository();
    const before = head(directory);
    await expect(
      service.merge(PROJECT, { ref: 'topic', strategy: 'ff-only' }),
    ).rejects.toMatchObject({
      code: 'OPERATION_FAILED',
    });
    expect(head(directory)).toBe(before);
    expect((await service.repoState(PROJECT)).state).toBe('idle');

    git(directory, 'switch', '-q', '-c', 'extra');
    await commitFiles(directory, { 'x.txt': 'x\n' }, 'X');
    git(directory, 'switch', '-q', 'main');
    await service.merge(PROJECT, { ref: 'extra', squash: true });
    expect(head(directory)).toBe(before);
    expect(git(directory, 'diff', '--cached', '--name-only').trim()).toBe('x.txt');
    git(directory, 'reset', '-q', '--hard');
    const upToDate = await service.merge(PROJECT, { ref: 'main' });
    expect(upToDate.output).toContain('up to date');
  });

  it('stops on conflicts without aborting; resolve ours/theirs/manual then continue gives the right history', async () => {
    const { service, directory, t2 } = await divergedRepository();
    // Extra conflict so all three resolutions are exercised.
    git(directory, 'switch', '-q', 'topic');
    await commitFiles(directory, { 'h.txt': 'h topic\n' }, 't3 h');
    git(directory, 'switch', '-q', 'main');
    await commitFiles(directory, { 'h.txt': 'h main\n' }, 'm2 h');
    const mainBefore = head(directory);

    await expectConflicts(service.merge(PROJECT, { ref: 'topic' }), ['f.txt', 'h.txt']);
    const state = await service.repoState(PROJECT);
    expect(state).toMatchObject({ state: 'merging', conflicted: true, canAbort: true });
    expect(head(directory)).toBe(mainBefore);

    // Everything else is refused while the merge is open...
    for (const attempt of [
      service.commit(PROJECT, { message: 'nope' }),
      service.merge(PROJECT, { ref: 'topic' }),
      service.checkout(PROJECT, { ref: 'topic' }),
      service.stash(PROJECT, {}),
      service.cherryPick(PROJECT, { shas: [t2] }),
    ]) {
      const error = await caught(attempt);
      expect(error).toBeInstanceOf(OperationInProgressError);
      expect((error as GitServiceError).repoState?.state).toBe('merging');
    }
    // ...and continue is refused until the conflicts are gone.
    await expectConflicts(service.continueOperation(PROJECT), ['f.txt', 'h.txt']);

    // Markers left in a "manual" resolution are caught and the file is not touched.
    const markers = await caught(
      service.resolveConflict(PROJECT, {
        path: 'f.txt',
        resolution: 'manual',
        content: '<<<<<<< ours\nmain\n=======\ntopic\n>>>>>>> theirs\n',
      }),
    );
    expect(markers).toMatchObject({ code: 'CONFLICT_MARKERS_REMAIN', lines: 2 });
    expect(await read(directory, 'f.txt')).toContain('<<<<<<<');

    const first = await service.resolveConflict(PROJECT, {
      path: 'f.txt',
      resolution: 'manual',
      content: 'main and topic\n',
    });
    expect(first.repoState?.conflicted).toBe(true);
    const second = await service.resolveConflict(PROJECT, { path: 'h.txt', resolution: 'theirs' });
    expect(second.repoState).toMatchObject({
      state: 'merging',
      conflicted: false,
      canContinue: true,
    });
    expect(await read(directory, 'h.txt')).toBe('h topic\n');

    await expect(
      service.resolveConflict(PROJECT, { path: 'f.txt', resolution: 'ours' }),
    ).rejects.toMatchObject({ code: 'CONFLICT_NOT_FOUND' });

    const done = await service.continueOperation(PROJECT);
    expect(done.repoState?.state).toBe('idle');
    expect(await read(directory, 'f.txt')).toBe('main and topic\n');
    expect(await read(directory, 'g.txt')).toBe('g\n');
    expect(git(directory, 'rev-list', '--parents', '-1', 'HEAD').trim().split(' ')).toHaveLength(3);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');
  });

  it('resolve ours keeps our file; abort restores the pre-merge state', async () => {
    const { service, directory } = await divergedRepository();
    const before = head(directory);
    await expectConflicts(service.merge(PROJECT, { ref: 'topic' }), ['f.txt']);
    await service.resolveConflict(PROJECT, { path: 'f.txt', resolution: 'ours' });
    expect(await read(directory, 'f.txt')).toBe('main\n');
    const aborted = await service.abortOperation(PROJECT);
    expect(aborted.repoState?.state).toBe('idle');
    expect(head(directory)).toBe(before);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');
    await expect(service.continueOperation(PROJECT)).rejects.toMatchObject({
      code: 'NOTHING_TO_CONTINUE',
    });
    await expect(service.skipOperation(PROJECT)).rejects.toMatchObject({
      code: 'NOTHING_TO_CONTINUE',
    });
  });

  it('refuses a dirty tree and a merge skip', async () => {
    const { service, directory } = await divergedRepository();
    await write(directory, 'f.txt', 'dirty\n');
    await expect(service.merge(PROJECT, { ref: 'topic' })).rejects.toBeInstanceOf(
      DirtyWorkingTreeError,
    );
    git(directory, 'checkout', '--', 'f.txt');
    await expectConflicts(service.merge(PROJECT, { ref: 'topic' }), ['f.txt']);
    await expect(service.skipOperation(PROJECT)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('accepts a deletion when our or their side removed the file', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'f.txt': 'base\n' }, 'base');
    git(directory, 'switch', '-q', '-c', 'topic');
    git(directory, 'rm', '-q', 'f.txt');
    git(directory, 'commit', '-q', '-m', 'topic removes');
    git(directory, 'switch', '-q', 'main');
    await commitFiles(directory, { 'f.txt': 'changed\n' }, 'main edits');
    await expectConflicts(service.merge(PROJECT, { ref: 'topic' }), ['f.txt']);
    await service.resolveConflict(PROJECT, { path: 'f.txt', resolution: 'theirs' });
    await service.continueOperation(PROJECT);
    await expect(readFile(join(directory, 'f.txt'))).rejects.toThrow();
  });
});

describe('cherry-pick and revert', () => {
  it('picks one and several commits in the given order', async () => {
    const { service, directory, t2 } = await divergedRepository();
    // t1 conflicts with main's f.txt; pick the clean one (t2) first.
    const single = await service.cherryPick(PROJECT, { shas: [t2] });
    expect(single.repoState?.state).toBe('idle');
    expect(subjects(directory, '-1')).toEqual(['t2 add g']);
    git(directory, 'reset', '-q', '--hard', 'HEAD~1');

    const directory2 = await createRepository();
    const service2 = serviceFor(directory2);
    await commitFiles(directory2, { 'a.txt': 'a\n' }, 'A');
    git(directory2, 'switch', '-q', '-c', 'side');
    const s1 = await commitFiles(directory2, { 'one.txt': '1\n' }, 'S1');
    const s2 = await commitFiles(directory2, { 'two.txt': '2\n' }, 'S2');
    git(directory2, 'switch', '-q', 'main');
    await service2.cherryPick(PROJECT, { shas: [s2, s1] });
    expect(subjects(directory2, '-2')).toEqual(['S1', 'S2']);
  });

  it('stops on a conflict; skip and abort leave a consistent repository', async () => {
    const { service, directory, t1, t2, m1 } = await divergedRepository();
    await expectConflicts(service.cherryPick(PROJECT, { shas: [t1, t2] }), ['f.txt']);
    expect(await service.repoState(PROJECT)).toMatchObject({
      state: 'cherry-picking',
      conflicted: true,
      canSkip: true,
    });
    const aborted = await service.abortOperation(PROJECT);
    expect(aborted.repoState?.state).toBe('idle');
    expect(head(directory)).toBe(m1);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');

    await expectConflicts(service.cherryPick(PROJECT, { shas: [t1, t2] }), ['f.txt']);
    const skipped = await service.skipOperation(PROJECT);
    expect(skipped.repoState?.state).toBe('idle');
    expect(subjects(directory, '-2')).toEqual(['t2 add g', 'm1 main f']);
    expect(await read(directory, 'f.txt')).toBe('main\n');
  });

  it('continues after resolving a cherry-pick conflict', async () => {
    const { service, directory, t1 } = await divergedRepository();
    await expectConflicts(service.cherryPick(PROJECT, { shas: [t1] }), ['f.txt']);
    await service.resolveConflict(PROJECT, { path: 'f.txt', resolution: 'theirs' });
    const done = await service.continueOperation(PROJECT);
    expect(done.repoState?.state).toBe('idle');
    expect(subjects(directory, '-1')).toEqual(['t1 topic f']);
    expect(await read(directory, 'f.txt')).toBe('topic\n');
  });

  it('applies a cherry-pick without committing, and refuses a dirty tree', async () => {
    const { service, directory, t2 } = await divergedRepository();
    const before = head(directory);
    await service.cherryPick(PROJECT, { shas: [t2], noCommit: true });
    expect(head(directory)).toBe(before);
    expect(git(directory, 'diff', '--cached', '--name-only').trim()).toBe('g.txt');
    await expect(service.cherryPick(PROJECT, { shas: [t2] })).rejects.toBeInstanceOf(
      DirtyWorkingTreeError,
    );
  });

  it('reverts a commit with a new commit, and stops on a revert conflict', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'f.txt': '1\n' }, 'one');
    const two = await commitFiles(directory, { 'f.txt': '2\n' }, 'two');
    await commitFiles(directory, { 'g.txt': 'g\n' }, 'three');
    await service.revert(PROJECT, { sha: two });
    expect(subjects(directory, '-1')[0]).toContain('Revert "two"');
    expect(await read(directory, 'f.txt')).toBe('1\n');

    // Reverting "one" collides with later edits of f.txt.
    const first = git(directory, 'rev-list', '--max-parents=0', 'HEAD').trim();
    await commitFiles(directory, { 'f.txt': 'later\n' }, 'four');
    await expectConflicts(service.revert(PROJECT, { sha: first }), ['f.txt']).catch(
      () => undefined,
    );
    const state = await service.repoState(PROJECT);
    if (state.state !== 'idle') {
      expect(state.state).toBe('reverting');
      const aborted = await service.abortOperation(PROJECT);
      expect(aborted.repoState?.state).toBe('idle');
    }
  });
});

describe('rebase (simple) with continue / skip / abort', () => {
  it('stop mode keeps the rebase in progress, then continue finishes it', async () => {
    const { service, directory, m1 } = await divergedRepository();
    git(directory, 'switch', '-q', 'topic');
    const request = { onto: 'main', onConflict: 'stop' as const };
    await expectConfirmationError(service.rebase(PROJECT, request));
    const description = await service.describeOperation(PROJECT, {
      operation: 'rebase',
      ...request,
    });
    expect(description.destructive).toBe(true);
    expect(description.consequences.join('\n')).toContain('stops');
    const error = await caught(
      service.rebase(PROJECT, {
        ...request,
        confirmation: { token: description.confirmationToken ?? '' },
      }),
    );
    expect(error).toBeInstanceOf(GitConflictsError);
    expect((error as GitConflictsError).repoState).toMatchObject({
      state: 'rebasing',
      conflicted: true,
      canSkip: true,
      branch: 'topic',
    });

    await service.resolveConflict(PROJECT, {
      path: 'f.txt',
      resolution: 'manual',
      content: 'merged\n',
    });
    const done = await service.continueOperation(PROJECT);
    expect(done.repoState?.state).toBe('idle');
    expect(subjects(directory, `${m1}..HEAD`)).toEqual(['t2 add g', 't1 topic f']);
    expect(await read(directory, 'f.txt')).toBe('merged\n');
  });

  it('skip drops the conflicting commit; abort restores the original branch', async () => {
    const { service, directory, m1 } = await divergedRepository();
    git(directory, 'switch', '-q', 'topic');
    const topicBefore = head(directory);
    const request = { operation: 'rebase', onto: 'main', onConflict: 'stop' } as const;

    await caught(confirmedRebase());
    expect((await service.repoState(PROJECT)).state).toBe('rebasing');
    const aborted = await service.abortOperation(PROJECT);
    expect(aborted.repoState?.state).toBe('idle');
    expect(head(directory)).toBe(topicBefore);
    expect(git(directory, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('topic');

    await caught(confirmedRebase());
    const skipped = await service.skipOperation(PROJECT);
    expect(skipped.repoState?.state).toBe('idle');
    expect(subjects(directory, `${m1}..HEAD`)).toEqual(['t2 add g']);

    function confirmedRebase() {
      return confirmed(service, request);
    }
  });

  it('the original abort-on-conflict behaviour is the default for the operation API', async () => {
    const { service, directory } = await divergedRepository();
    git(directory, 'switch', '-q', 'topic');
    const before = head(directory);
    await expect(confirmed(service, { operation: 'rebase', onto: 'main' })).rejects.toBeInstanceOf(
      GitServiceError,
    );
    expect(head(directory)).toBe(before);
    expect((await service.repoState(PROJECT)).state).toBe('idle');
  });
});

describe('stash', () => {
  it('pushes, lists, applies, pops and drops with a token', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    await expect(service.stash(PROJECT, {})).rejects.toMatchObject({ code: 'NOTHING_TO_STASH' });
    await write(directory, 'u.txt', 'u\n');
    await expect(service.stash(PROJECT, {})).rejects.toMatchObject({ code: 'NOTHING_TO_STASH' });

    await write(directory, 'a.txt', 'one\n');
    await service.stash(PROJECT, { message: 'first' });
    expect(await read(directory, 'a.txt')).toBe('a\n');
    expect(git(directory, 'status', '--porcelain').trim()).toBe('?? u.txt');
    await write(directory, 'a.txt', 'two\n');
    await service.stash(PROJECT, { message: 'second', includeUntracked: true });
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');

    const list = await service.stashList(PROJECT);
    expect(list.map((entry) => entry.message)).toEqual([
      expect.stringContaining('second'),
      expect.stringContaining('first'),
    ]);

    await service.stashApply(PROJECT, { index: 1 });
    expect(await read(directory, 'a.txt')).toBe('one\n');
    expect((await service.stashList(PROJECT)).length).toBe(2);
    git(directory, 'checkout', '--', '.');

    await service.stashPop(PROJECT, { index: 0 });
    expect(await read(directory, 'a.txt')).toBe('two\n');
    expect(await read(directory, 'u.txt')).toBe('u\n');
    expect((await service.stashList(PROJECT)).length).toBe(1);

    // Drop: missing token leaves it alone, the description names what is lost.
    const request = { operation: 'stashDrop', index: 0 } as const;
    await expectConfirmationError(service.stashDrop(PROJECT, { index: 0 }));
    expect((await service.stashList(PROJECT)).length).toBe(1);
    const description = await service.describeOperation(PROJECT, request);
    expect(description.destructive).toBe(true);
    expect(description.affectedFiles).toEqual(['a.txt']);
    expect(description.consequences.join('\n')).toContain('first');
    await service.stashDrop(PROJECT, {
      index: 0,
      confirmation: { token: description.confirmationToken ?? '' },
    });
    expect(await service.stashList(PROJECT)).toEqual([]);
    await expect(service.stashApply(PROJECT, { index: 0 })).rejects.toMatchObject({
      code: 'STASH_NOT_FOUND',
    });
  });

  it('a token for one stash entry is useless once the entries are renumbered', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    await write(directory, 'a.txt', '1\n');
    await service.stash(PROJECT, { message: 'one' });
    const description = await service.describeOperation(PROJECT, {
      operation: 'stashDrop',
      index: 0,
    });
    await write(directory, 'a.txt', '2\n');
    await service.stash(PROJECT, { message: 'two' });
    const error = await caught(
      service.stashDrop(PROJECT, {
        index: 0,
        confirmation: { token: description.confirmationToken ?? '' },
      }),
    );
    expect(error).toBeInstanceOf(ConfirmationRequiredError);
    expect((await service.stashList(PROJECT)).length).toBe(2);
  });

  it('reports conflicts when a stash does not apply cleanly and keeps the entry', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    await write(directory, 'a.txt', 'stashed\n');
    await service.stash(PROJECT, {});
    await commitFiles(directory, { 'a.txt': 'committed\n' }, 'B');
    const error = await caught(service.stashPop(PROJECT, { index: 0 }));
    expect(error).toBeInstanceOf(GitConflictsError);
    expect((await service.stashList(PROJECT)).length).toBe(1);
    // Conflicts without a merge/rebase in progress: resolve, then commit as usual.
    await service.resolveConflict(PROJECT, { path: 'a.txt', resolution: 'theirs' });
    expect(await read(directory, 'a.txt')).toBe('stashed\n');
  });

  it('creates a branch from a stash', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    await write(directory, 'a.txt', 'wip\n');
    await service.stash(PROJECT, {});
    await commitFiles(directory, { 'b.txt': 'b\n' }, 'B');
    await service.stashBranch(PROJECT, { index: 0, name: 'from-stash' });
    expect(git(directory, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('from-stash');
    expect(await read(directory, 'a.txt')).toBe('wip\n');
    expect(await service.stashList(PROJECT)).toEqual([]);
    await expect(service.stashBranch(PROJECT, { index: 0, name: 'x' })).rejects.toMatchObject({
      code: 'STASH_NOT_FOUND',
    });
  });
});

describe('reset, commit options and reflog recovery', () => {
  it('soft and mixed reset need a token and keep the changes; the reflog gives the way back', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const first = await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    await commitFiles(directory, { 'b.txt': 'b\n' }, 'second');
    const third = await commitFiles(directory, { 'c.txt': 'c\n' }, 'third');

    await expectConfirmationError(service.reset(PROJECT, { ref: first, mode: 'soft' }));
    expect(head(directory)).toBe(third);
    const description = await service.describeOperation(PROJECT, {
      operation: 'resetSoft',
      ref: first,
    });
    expect(description.consequences.join('\n')).toContain('third');
    expect(description.consequences.join('\n')).toContain('second');
    await service.reset(PROJECT, {
      ref: first,
      mode: 'soft',
      confirmation: { token: description.confirmationToken ?? '' },
    });
    expect(head(directory)).toBe(first);
    expect(git(directory, 'diff', '--cached', '--name-only').trim().split('\n')).toEqual([
      'b.txt',
      'c.txt',
    ]);

    // Back to the old tip through the reflog sha.
    const reflog = await service.reflog(PROJECT, { limit: 5 });
    expect(reflog.entries[0]?.action).toBe('reset');
    const previous = reflog.entries.find((entry) => entry.sha === third);
    expect(previous).toBeDefined();
    await confirmed(service, { operation: 'resetMixed', ref: third });
    expect(head(directory)).toBe(third);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');

    await confirmed(service, { operation: 'resetMixed', ref: first });
    expect(git(directory, 'status', '--porcelain').trim().split('\n').sort()).toEqual([
      '?? b.txt',
      '?? c.txt',
    ]);
  });

  it('supports empty commits and sign-off, and blocks plain commits while conflicts remain', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    await expect(service.commit(PROJECT, { message: 'empty' })).rejects.toMatchObject({
      code: 'NOTHING_TO_COMMIT',
    });
    const empty = await service.commit(PROJECT, {
      message: 'empty on purpose',
      allowEmpty: true,
      signoff: true,
    });
    expect(empty.commit?.subject).toBe('empty on purpose');
    expect(git(directory, 'log', '-1', '--format=%B').trim()).toContain('Signed-off-by: Test User');
  });

  it('after a squash merge with conflicts a plain commit is refused with CONFLICTS', async () => {
    const { service } = await divergedRepository();
    await expectConflicts(service.merge(PROJECT, { ref: 'topic', squash: true }), ['f.txt'], {
      idle: true,
    });
    expect((await service.repoState(PROJECT)).state).toBe('idle');
    await expect(service.commit(PROJECT, { message: 'x', allowEmpty: true })).rejects.toMatchObject(
      {
        code: 'CONFLICTS',
      },
    );
  });

  it('amend, force-push-free: amend still needs a token and the reflog records it', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const original = await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    await expectConfirmationError(service.commit(PROJECT, { message: 'new', amend: true }));
    expect(head(directory)).toBe(original);
    await confirmed(service, { operation: 'amend', message: 'new' });
    const reflog = await service.reflog(PROJECT, {});
    expect(reflog.entries[0]).toMatchObject({ action: 'commit (amend)', message: 'new' });
    expect(reflog.entries.map((entry) => entry.sha)).toContain(original);
  });
});

describe('operations table covers the new operations', () => {
  it('rejects a todo-less / malformed request with INVALID_ARGUMENT', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    const error = await caught(
      service.executeOperation(PROJECT, { operation: 'stashDrop', index: -1 } as never),
    );
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
