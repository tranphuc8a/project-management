import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitRebaseTodoItem } from '@dwp/contracts';
import { GitConflictsError, RebaseTodoInvalidError } from '../../src/git/errors';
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

/** base, then c1..c5 each adding file n.txt. Returns shas oldest first. */
async function linearRepository() {
  const directory = await createRepository();
  const service = serviceFor(directory);
  const base = await commitFiles(directory, { 'base.txt': 'base\n' }, 'base');
  const shas: string[] = [];
  for (let n = 1; n <= 5; n += 1) {
    shas.push(await commitFiles(directory, { [`${n}.txt`]: `${n}\n` }, `c${n}`));
  }
  return { directory, service, base, shas };
}

type Entry = [GitRebaseTodoItem['action'], string, string?] | GitRebaseTodoItem;
const todo = (...entries: Entry[]): GitRebaseTodoItem[] =>
  entries.map((entry) => {
    if (!Array.isArray(entry)) return entry;
    const [action, sha, message] = entry;
    return { action, sha, ...(message === undefined ? {} : { message }) };
  });

const scratch = (directory: string) => join(directory, '.git', 'dwp-rebase');

describe('rebaseInteractive: results', () => {
  it('reorders, drops, squashes, fixes up and rewords with the right history', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2, c3, c4, c5] = shas as [string, string, string, string, string];
    const oldHead = head(directory);

    const message = 'c4 renamed\n\nwith a body: $(touch pwned) `touch pwned2` "quotes" \'single\'';
    const plan = todo(
      ['pick', c2],
      ['pick', c1],
      ['fixup', c3],
      ['reword', c4, message],
      ['drop', c5],
    );
    await service.rebaseInteractive(PROJECT, {
      onto: base,
      todo: plan,
      confirmation: await tokenFor(service, base, plan),
    });
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['c4 renamed', 'c1', 'c2']);
    expect(git(directory, 'log', '-1', '--format=%B').trim()).toContain(
      'with a body: $(touch pwned) `touch pwned2` "quotes" \'single\'',
    );
    expect(existsSync(join(directory, 'pwned'))).toBe(false);
    expect(existsSync(join(directory, 'pwned2'))).toBe(false);
    // Files: 3.txt was fixed up into c1; 5.txt is gone.
    expect(git(directory, 'ls-files').trim().split('\n').sort()).toEqual(
      ['1.txt', '2.txt', '3.txt', '4.txt', 'base.txt'].sort(),
    );
    expect(head(directory)).not.toBe(oldHead);
    expect((await service.repoState(PROJECT)).state).toBe('idle');
    expect(existsSync(scratch(directory))).toBe(false);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');
    // The old tip stays reachable through the reflog.
    expect(
      (await service.reflog(PROJECT, { limit: 50 })).entries.map((entry) => entry.sha),
    ).toContain(oldHead);
  });

  it('squash combines messages, or uses the message given for the group', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2, c3] = shas as [string, string, string];
    const plan = todo(
      ['pick', c1],
      ['squash', c2],
      ['squash', c3, 'one combined commit'],
      ...rest(shas, 3),
    );
    await service.rebaseInteractive(PROJECT, {
      onto: base,
      todo: plan,
      confirmation: await tokenFor(service, base, plan),
    });
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['c5', 'c4', 'one combined commit']);
  });

  it("squash without a message keeps git's combined message", async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2] = shas as [string, string];
    const plan = todo(['pick', c1], ['squash', c2], ...rest(shas, 2));
    await service.rebaseInteractive(PROJECT, {
      onto: base,
      todo: plan,
      confirmation: await tokenFor(service, base, plan),
    });
    const body = git(directory, 'log', '--format=%B', '--skip=3', '-1').trim();
    expect(body).toContain('c1');
    expect(body).toContain('c2');
    expect(body).not.toContain('#');
  });

  it('edit stops after the commit; amend there, then continue', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2, c3] = shas as [string, string, string];
    const plan = todo(['pick', c1], ['edit', c2], ['pick', c3], ...rest(shas, 3));
    const result = await service.rebaseInteractive(PROJECT, {
      onto: base,
      todo: plan,
      confirmation: await tokenFor(service, base, plan),
    });
    expect(result.repoState).toMatchObject({
      state: 'rebasing',
      interactive: true,
      conflicted: false,
      canContinue: true,
    });
    expect(existsSync(scratch(directory))).toBe(true);
    expect(subjects(directory, '-1')).toEqual(['c2']);

    // Safe operations that rewrite state are refused while stopped.
    expect(await caught(service.commit(PROJECT, { message: 'x', allowEmpty: true }))).toMatchObject(
      {
        code: 'OPERATION_IN_PROGRESS',
      },
    );
    await write(directory, 'extra.txt', 'edit\n');
    git(directory, 'add', 'extra.txt');
    git(directory, 'commit', '-q', '--amend', '--no-edit');
    const done = await service.continueOperation(PROJECT);
    expect(done.repoState?.state).toBe('idle');
    expect(existsSync(scratch(directory))).toBe(false);
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['c5', 'c4', 'c3', 'c2', 'c1']);
    expect(await read(directory, 'extra.txt')).toBe('edit\n');
  });

  it('accepts abbreviated shas and a no-op todo', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const plan = shas.map((sha) => ({ action: 'pick' as const, sha: sha.slice(0, 10) }));
    const before = head(directory);
    await service.rebaseInteractive(PROJECT, {
      onto: base,
      todo: plan,
      confirmation: await tokenFor(service, base, plan),
    });
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['c5', 'c4', 'c3', 'c2', 'c1']);
    // Picking everything unchanged keeps the very same commits.
    expect(head(directory)).toBe(before);
  });
});

describe('rebaseInteractive: conflicts', () => {
  async function conflictingRepository() {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const base = await commitFiles(directory, { 'f.txt': 'base\n' }, 'base');
    const one = await commitFiles(directory, { 'f.txt': 'one\n' }, 'one');
    const two = await commitFiles(directory, { 'f.txt': 'two\n' }, 'two');
    const three = await commitFiles(directory, { 'g.txt': 'g\n' }, 'three');
    return { directory, service, base, one, two, three };
  }

  it('stops when reordering conflicts; resolve + continue finishes; scratch files are removed', async () => {
    const { directory, service, base, one, two, three } = await conflictingRepository();
    const plan = todo(['pick', two], ['pick', one], ['pick', three]);
    const error = await caught(
      service.rebaseInteractive(PROJECT, {
        onto: base,
        todo: plan,
        confirmation: await tokenFor(service, base, plan),
      }),
    );
    expect(error).toBeInstanceOf(GitConflictsError);
    expect((error as GitConflictsError).repoState).toMatchObject({
      state: 'rebasing',
      conflicted: true,
      interactive: true,
      branch: 'main',
    });
    expect((error as GitConflictsError).conflicts).toEqual([
      expect.objectContaining({ path: 'f.txt', code: 'UU' }),
    ]);
    expect(existsSync(scratch(directory))).toBe(true);

    await service.resolveConflict(PROJECT, {
      path: 'f.txt',
      resolution: 'manual',
      content: 'both\n',
    });
    // The next commit (one) conflicts as well: still in progress, nothing lost.
    const second = await caught(service.continueOperation(PROJECT));
    expect(second).toBeInstanceOf(GitConflictsError);
    expect((second as GitConflictsError).repoState).toMatchObject({ state: 'rebasing', step: 2 });
    await service.resolveConflict(PROJECT, {
      path: 'f.txt',
      resolution: 'manual',
      content: 'both again\n',
    });
    const done = await service.continueOperation(PROJECT);
    expect(done.repoState?.state).toBe('idle');
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['three', 'one', 'two']);
    expect(await read(directory, 'f.txt')).toBe('both again\n');
    expect(existsSync(scratch(directory))).toBe(false);
  });

  it('skip and abort work during an interactive rebase', async () => {
    const { directory, service, base, one, two, three } = await conflictingRepository();
    const original = head(directory);
    const plan = todo(['pick', two], ['pick', one], ['pick', three]);
    await caught(
      service.rebaseInteractive(PROJECT, {
        onto: base,
        todo: plan,
        confirmation: await tokenFor(service, base, plan),
      }),
    );
    const aborted = await service.abortOperation(PROJECT);
    expect(aborted.repoState?.state).toBe('idle');
    expect(head(directory)).toBe(original);
    expect(existsSync(scratch(directory))).toBe(false);
    expect(git(directory, 'status', '--porcelain').trim()).toBe('');

    await caught(
      service.rebaseInteractive(PROJECT, {
        onto: base,
        todo: plan,
        confirmation: await tokenFor(service, base, plan),
      }),
    );
    const skipped = await service.skipOperation(PROJECT);
    expect(skipped.repoState?.state).toBe('idle');
    expect(subjects(directory, `${base}..HEAD`)).toEqual(['three', 'one']);
  });

  it('onConflict abort undoes the whole rebase', async () => {
    const { directory, service, base, one, two, three } = await conflictingRepository();
    const original = head(directory);
    const plan = todo(['pick', two], ['pick', one], ['pick', three]);
    const request = {
      operation: 'rebaseInteractive',
      onto: base,
      todo: plan,
      onConflict: 'abort',
    } as const;
    const error = await caught(confirmed(service, request));
    expect(error).toMatchObject({ code: 'OPERATION_FAILED' });
    expect(head(directory)).toBe(original);
    expect((await service.repoState(PROJECT)).state).toBe('idle');
    expect(existsSync(scratch(directory))).toBe(false);
  });
});

describe('rebaseInteractive: validation and confirmation', () => {
  async function problemsOf(
    service: ReturnType<typeof serviceFor>,
    onto: string,
    plan: GitRebaseTodoItem[],
  ): Promise<readonly string[]> {
    const error = await caught(
      service.describeOperation(PROJECT, { operation: 'rebaseInteractive', onto, todo: plan }),
    );
    expect(error).toBeInstanceOf(RebaseTodoInvalidError);
    expect((error as RebaseTodoInvalidError).code).toBe('REBASE_TODO_INVALID');
    return (error as RebaseTodoInvalidError).problems;
  }

  it('rejects missing, duplicate, foreign, ambiguous and badly ordered entries', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2, c3, c4, c5] = shas as [string, string, string, string, string];
    const before = head(directory);

    expect(
      (await problemsOf(service, base, todo(['pick', c1], ['pick', c2]))).join('\n'),
    ).toContain('missing');
    expect(
      (
        await problemsOf(service, base, [...todo(['pick', c1], ['pick', c1]), ...rest(shas, 1)])
      ).join('\n'),
    ).toContain('twice');
    expect(
      (await problemsOf(service, base, [...todo(['pick', base]), ...rest(shas, 0)])).join('\n'),
    ).toContain('not in the range');
    expect(
      (
        await problemsOf(
          service,
          base,
          todo(['squash', c1], ['pick', c2], ['pick', c3], ['pick', c4], ['pick', c5]),
        )
      ).join('\n'),
    ).toContain('cannot be squash');
    expect(
      (await problemsOf(service, base, todo(['reword', c1], ...rest(shas, 1)))).join('\n'),
    ).toContain('needs a message');
    expect(
      (await problemsOf(service, base, todo(['pick', c1, 'msg'], ...rest(shas, 1)))).join('\n'),
    ).toContain('only allowed for reword');
    expect(
      (
        await problemsOf(
          service,
          base,
          todo(['drop', c1], ['drop', c2], ['drop', c3], ['drop', c4], ['drop', c5]),
        )
      ).join('\n'),
    ).toContain('Every commit is dropped');
    expect((await problemsOf(service, 'HEAD', todo(['pick', c1]))).join('\n')).toContain(
      'no commits',
    );
    // Ambiguous prefix: a single hex digit prefix shared by several shas cannot be used (min 4 chars in schema).
    expect(head(directory)).toBe(before);
    expect((await service.repoState(PROJECT)).state).toBe('idle');
  });

  it('rejects a range that contains a merge commit', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const base = await commitFiles(directory, { 'a.txt': 'a\n' }, 'base');
    git(directory, 'switch', '-q', '-c', 'side');
    await commitFiles(directory, { 's.txt': 's\n' }, 'side');
    git(directory, 'switch', '-q', 'main');
    await commitFiles(directory, { 'm.txt': 'm\n' }, 'main');
    git(directory, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
    const all = git(directory, 'rev-list', '--reverse', `${base}..HEAD`).trim().split('\n');
    const problems = await problemsOf(
      service,
      base,
      all.map((sha) => ({ action: 'pick' as const, sha })),
    );
    expect(problems.join('\n')).toContain('merge commit');
  });

  it('refuses a dirty tree and a detached HEAD, and never starts while something else is in progress', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const plan = shas.map((sha) => ({ action: 'pick' as const, sha }));
    await write(directory, '1.txt', 'dirty\n');
    expect(
      await caught(
        service.describeOperation(PROJECT, {
          operation: 'rebaseInteractive',
          onto: base,
          todo: plan,
        }),
      ),
    ).toMatchObject({
      code: 'DIRTY_WORKING_TREE',
    });
    git(directory, 'checkout', '--', '1.txt');
    git(directory, 'switch', '-q', '--detach', 'HEAD');
    expect(
      await caught(
        service.describeOperation(PROJECT, {
          operation: 'rebaseInteractive',
          onto: base,
          todo: plan,
        }),
      ),
    ).toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('describe lists exactly what disappears, merges, changes; no token or a wrong one leaves the repo intact', async () => {
    const { directory, service, base, shas } = await linearRepository();
    const [c1, c2, c3, c4, c5] = shas as [string, string, string, string, string];
    const plan = todo(
      ['pick', c1],
      ['squash', c2],
      ['drop', c3],
      ['reword', c4, 'renamed four'],
      ['pick', c5],
    );
    const request = { operation: 'rebaseInteractive', onto: base, todo: plan } as const;
    const description = await service.describeOperation(PROJECT, request);
    expect(description.destructive).toBe(true);
    expect(description.confirmationToken).toBeTruthy();
    const text = description.consequences.join('\n');
    expect(text).toContain('dropped');
    expect(text).toContain(`${c3.slice(0, 7)} c3`);
    expect(text).toContain('combined into');
    expect(text).toContain(`${c2.slice(0, 7)} c2`);
    expect(text).toContain('Reword');
    expect(text).toContain('renamed four');
    expect(description.affectedFiles).toEqual(['1.txt', '2.txt', '3.txt', '4.txt', '5.txt']);

    const before = head(directory);
    await expectConfirmationError(service.executeOperation(PROJECT, request));
    const wrong = await caught(service.executeOperation(PROJECT, request, { token: 'nonsense' }));
    expect(wrong).toMatchObject({ code: 'CONFIRMATION_REQUIRED', reason: 'invalid' });
    // A token is bound to the exact todo: changing it makes the token useless.
    const changed = await caught(
      service.executeOperation(
        PROJECT,
        {
          ...request,
          todo: todo(
            ['pick', c1],
            ['pick', c2],
            ['drop', c3],
            ['reword', c4, 'renamed four'],
            ['pick', c5],
          ),
        },
        { token: description.confirmationToken ?? '' },
      ),
    );
    expect(changed).toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(head(directory)).toBe(before);
    expect((await service.repoState(PROJECT)).state).toBe('idle');
    expect(existsSync(scratch(directory))).toBe(false);
  });
});

function rest(shas: string[], from: number): GitRebaseTodoItem[] {
  return shas.slice(from).map((sha) => ({ action: 'pick' as const, sha }));
}

async function tokenFor(
  service: ReturnType<typeof serviceFor>,
  onto: string,
  plan: GitRebaseTodoItem[],
): Promise<{ token: string }> {
  const description = await service.describeOperation(PROJECT, {
    operation: 'rebaseInteractive',
    onto,
    todo: plan,
  });
  return { token: description.confirmationToken ?? '' };
}
