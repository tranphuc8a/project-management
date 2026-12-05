import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GitCli,
  GitCommandError,
  GitNotRepositoryError,
  GitUnavailableError,
  parseStatusPorcelainV2,
  redactRemoteUrl,
  redactUrlCredentials,
} from '../../src/git/cli';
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

const open = (directory: string) => GitCli.open(directory, { env: ISOLATED_GIT_ENV });

describe('redaction', () => {
  it.each([
    ['https://user:ghp_secret@github.com/org/repo.git', 'https://***@github.com/org/repo.git'],
    ['https://ghp_tokenonly@github.com/org/repo.git', 'https://***@github.com/org/repo.git'],
    ['ssh://git@host.example/org/repo.git', 'ssh://git@host.example/org/repo.git'],
    ['ssh://git:hunter2@host.example/repo.git', 'ssh://git:***@host.example/repo.git'],
    ['git@github.com:org/repo.git', 'git@github.com:org/repo.git'],
    ['/srv/git/repo.git', '/srv/git/repo.git'],
    ['https://host/repo.git?token=abc123&x=1', 'https://host/repo.git?token=***&x=1'],
  ])('masks %s', (input, expected) => {
    expect(redactRemoteUrl(input)).toBe(expected);
  });

  it('masks URLs embedded in free text such as git error output', () => {
    expect(redactUrlCredentials("fatal: unable to access 'https://bob:pw@host/x.git/'")).toBe(
      "fatal: unable to access 'https://***@host/x.git/'",
    );
  });
});

describe('GitCli.open', () => {
  it('rejects a directory that is not a repository with a clear error', async () => {
    const directory = await tempDirectory();
    await expect(open(directory)).rejects.toBeInstanceOf(GitNotRepositoryError);
  });

  it('rejects a missing directory', async () => {
    const directory = await tempDirectory();
    await expect(open(join(directory, 'nope'))).rejects.toBeInstanceOf(GitNotRepositoryError);
  });

  it('rejects a sub-directory of a repository (cwd must be the root)', async () => {
    const directory = await createRepository();
    await mkdir(join(directory, 'sub'));
    await expect(open(join(directory, 'sub'))).rejects.toThrow(/not its root/);
  });

  it('accepts the repository root, also through a symlink', async () => {
    const directory = await createRepository();
    const links = await tempDirectory();
    await symlink(directory, join(links, 'link'));
    const cli = await open(join(links, 'link'));
    expect(cli.root).toBe(directory);
  });

  it('reports a missing git executable', async () => {
    const directory = await createRepository();
    await expect(
      GitCli.open(directory, { executable: '/nonexistent/git-binary' }),
    ).rejects.toBeInstanceOf(GitUnavailableError);
  });
});

describe('GitCli.run', () => {
  it('passes arguments verbatim without a shell', async () => {
    const directory = await createRepository();
    const cli = await open(directory);
    const result = await cli.run(['rev-parse', '--verify', '--quiet', 'HEAD; touch pwned']);
    expect(result.exitCode).toBe(1);
    await expect(open(directory).then((c) => c.run(['status', '--short']))).resolves.toMatchObject({
      stdout: '',
    });
  });

  it('uses a clean environment: no prompts, C locale, no inherited secrets', async () => {
    const directory = await createRepository();
    const script = join(await tempDirectory(), 'fake-git.sh');
    await writeFile(script, '#!/bin/sh\nenv\n');
    await chmod(script, 0o755);
    process.env.DWP_TEST_SECRET = 'must-not-leak';
    try {
      const cli = new (
        GitCli as unknown as {
          new (root: string, options: object): GitCli;
        }
      )(directory, { executable: script });
      const { stdout } = await cli.run(['anything']);
      expect(stdout).toContain('GIT_TERMINAL_PROMPT=0');
      expect(stdout).toContain('LC_ALL=C');
      expect(stdout).toContain('GIT_LITERAL_PATHSPECS=1');
      expect(stdout).not.toContain('DWP_TEST_SECRET');
    } finally {
      delete process.env.DWP_TEST_SECRET;
    }
  });

  it('kills a command that exceeds the timeout', async () => {
    const directory = await createRepository();
    const script = join(await tempDirectory(), 'slow-git.sh');
    await writeFile(script, '#!/bin/sh\nsleep 10\n');
    await chmod(script, 0o755);
    const cli = new (
      GitCli as unknown as {
        new (root: string, options: object): GitCli;
      }
    )(directory, { executable: script });
    const started = Date.now();
    const result = await cli.run(['x'], { timeoutMs: 150 });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
    await expect(cli.runChecked(['x'], { timeoutMs: 150 })).rejects.toBeInstanceOf(GitCommandError);
  });

  it('caps output size and flags truncation', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'big.txt': 'x'.repeat(5000) }, 'big');
    const cli = await open(directory);
    const result = await cli.run(['show', 'HEAD:big.txt'], { maxOutputBytes: 1000 });
    expect(result.truncated).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(1000);
    await expect(
      cli.runChecked(['show', 'HEAD:big.txt'], { maxOutputBytes: 1000 }),
    ).rejects.toThrow(/more output than allowed/);
  });

  it('never leaks remote credentials in stderr or error messages', async () => {
    const directory = await createRepository();
    git(directory, 'remote', 'add', 'origin', 'https://bob:supersecret@127.0.0.1:1/repo.git');
    const cli = await open(directory);
    const error = await cli.runChecked(['fetch', 'origin'], { timeoutMs: 20_000 }).catch((e) => e);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(String(error.message)).not.toContain('supersecret');
    expect(error.stderr).not.toContain('supersecret');
  });
});

describe('status', () => {
  it('reports an empty repository on an unborn branch', async () => {
    const directory = await createRepository();
    const status = await (await open(directory)).status();
    expect(status.branch).toMatchObject({ name: 'main', oid: null, detached: false });
    expect(status.clean).toBe(true);
  });

  it('separates staged, unstaged, untracked and renames', async () => {
    const directory = await createRepository();
    await commitFiles(
      directory,
      { 'a.txt': 'one\n', 'b.txt': 'two\n', 'old name.txt': 'rename me\nrename me\n' },
      'init',
    );
    await write(directory, 'a.txt', 'one changed\n'); // unstaged
    await write(directory, 'b.txt', 'two changed\n');
    git(directory, 'add', 'b.txt'); // staged
    await write(directory, 'b.txt', 'two changed twice\n'); // staged + unstaged
    await write(directory, 'new file.txt', 'n\n'); // untracked, with a space
    git(directory, 'mv', 'old name.txt', 'renamed.txt');
    const status = await (await open(directory)).status();

    expect(status.clean).toBe(false);
    expect(status.unstaged.map((change) => [change.path, change.kind])).toEqual([
      ['a.txt', 'modified'],
      ['b.txt', 'modified'],
    ]);
    expect(status.staged).toEqual(
      expect.arrayContaining([
        { path: 'b.txt', kind: 'modified' },
        { path: 'renamed.txt', kind: 'renamed', originalPath: 'old name.txt' },
      ]),
    );
    expect(status.untracked).toEqual(['new file.txt']);
    expect(status.conflicts).toEqual([]);
  });

  it('lists untracked files inside new directories individually', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'init');
    await mkdir(join(directory, 'dir/deep'), { recursive: true });
    await write(directory, 'dir/x.txt', 'x');
    await write(directory, 'dir/deep/y.txt', 'y');
    const status = await (await open(directory)).status();
    expect(status.untracked.sort()).toEqual(['dir/deep/y.txt', 'dir/x.txt']);
  });

  it('reports merge conflicts separately', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'c.txt': 'base\n' }, 'base');
    git(directory, 'checkout', '-q', '-b', 'feature');
    await commitFiles(directory, { 'c.txt': 'feature\n' }, 'feature');
    git(directory, 'checkout', '-q', 'main');
    await commitFiles(directory, { 'c.txt': 'main\n' }, 'main change');
    expect(() => git(directory, 'merge', 'feature')).toThrow();
    const status = await (await open(directory)).status();
    expect(status.conflicts).toEqual([{ path: 'c.txt', code: 'UU' }]);
    expect(status.clean).toBe(false);
  });

  it('computes ahead and behind against the upstream', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    const bare = await attachBareRemote(directory);

    // A second clone pushes two commits, we add one locally.
    const other = await tempDirectory();
    git(other, 'clone', '-q', bare, 'clone');
    const clone = join(other, 'clone');
    git(clone, 'config', 'user.name', 'Other');
    git(clone, 'config', 'user.email', 'other@example.com');
    await commitFiles(clone, { 'r1.txt': '1' }, 'remote 1');
    await commitFiles(clone, { 'r2.txt': '2' }, 'remote 2');
    git(clone, 'push', '-q', 'origin', 'main');
    await commitFiles(directory, { 'l1.txt': 'l' }, 'local 1');

    const cli = await open(directory);
    await cli.runChecked(['fetch', 'origin']);
    const status = await cli.status();
    expect(status.branch).toMatchObject({
      name: 'main',
      upstream: 'origin/main',
      ahead: 1,
      behind: 2,
    });
  });

  it('flags a detached HEAD', async () => {
    const directory = await createRepository();
    const sha = await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    git(directory, 'checkout', '-q', '--detach', sha);
    const status = await (await open(directory)).status();
    expect(status.branch).toMatchObject({ name: null, detached: true, oid: sha });
  });

  it('parses porcelain v2 records with spaces in paths', () => {
    const raw = [
      '# branch.oid abc',
      '# branch.head feature/x',
      '1 .M N... 100644 100644 100644 h1 h2 dir/my file.txt',
      '2 R. N... 100644 100644 100644 h1 h2 R100 new name.txt',
      'old name.txt',
      'u UU N... 100644 100644 100644 100644 a b c conflict file.txt',
      '? untracked file.txt',
      '! ignored.log',
      '',
    ].join('\0');
    const status = parseStatusPorcelainV2(raw);
    expect(status.branch.name).toBe('feature/x');
    expect(status.unstaged).toEqual([{ path: 'dir/my file.txt', kind: 'modified' }]);
    expect(status.staged).toEqual([
      { path: 'new name.txt', kind: 'renamed', originalPath: 'old name.txt' },
    ]);
    expect(status.conflicts).toEqual([{ path: 'conflict file.txt', code: 'UU' }]);
    expect(status.untracked).toEqual(['untracked file.txt']);
  });
});

describe('log', () => {
  it('returns no commits for an empty repository', async () => {
    const directory = await createRepository();
    const history = await (await open(directory)).log();
    expect(history).toMatchObject({ commits: [], hasMore: false });
  });

  it('pages newest first with a bounded limit and ref decorations', async () => {
    const directory = await createRepository();
    for (let index = 1; index <= 5; index += 1) {
      await commitFiles(directory, { [`f${index}.txt`]: String(index) }, `commit ${index}`);
    }
    git(directory, 'tag', 'v1');
    const cli = await open(directory);

    const first = await cli.log({ limit: 2 });
    expect(first.commits.map((commit) => commit.subject)).toEqual(['commit 5', 'commit 4']);
    expect(first.hasMore).toBe(true);
    expect(first.commits[0]).toMatchObject({
      authorName: 'Test User',
      authorEmail: 'test@example.com',
    });
    expect(first.commits[0]?.sha).toHaveLength(40);
    expect(first.commits[0]?.refs).toEqual(expect.arrayContaining(['HEAD -> main', 'tag: v1']));
    expect(first.commits[1]?.parents).toHaveLength(1);

    const last = await cli.log({ limit: 2, offset: 4 });
    expect(last.commits.map((commit) => commit.subject)).toEqual(['commit 1']);
    expect(last.hasMore).toBe(false);
    expect(last.commits[0]?.parents).toEqual([]);

    const clamped = await cli.log({ limit: 100_000 });
    expect(clamped.limit).toBe(500);
  });
});

describe('diff', () => {
  it('returns files and a unified diff for unstaged and staged changes', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'one\ntwo\n', 'b.txt': 'b\n' }, 'init');
    await write(directory, 'a.txt', 'one\nTWO\nthree\n');
    await write(directory, 'b.txt', 'bb\n');
    git(directory, 'add', 'b.txt');
    const cli = await open(directory);

    const unstaged = await cli.diff();
    expect(unstaged.staged).toBe(false);
    expect(unstaged.files).toEqual([
      { path: 'a.txt', kind: 'modified', additions: 2, deletions: 1, binary: false },
    ]);
    expect(unstaged.patch).toContain('+TWO');
    expect(unstaged.patch).not.toContain('bb');
    expect(unstaged.truncated).toBe(false);

    const staged = await cli.diff({ staged: true });
    expect(staged.files.map((file) => file.path)).toEqual(['b.txt']);
    expect(staged.patch).toContain('+bb');

    const filtered = await cli.diff({ path: 'a.txt' });
    expect(filtered.path).toBe('a.txt');
    expect(filtered.files).toHaveLength(1);
  });

  it('marks binary files and keeps their content out of the patch', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'init');
    await writeFile(join(directory, 'image.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 0, 9]));
    git(directory, 'add', 'image.bin');
    const diff = await (await open(directory)).diff({ staged: true });
    expect(diff.files).toEqual([
      { path: 'image.bin', kind: 'added', additions: null, deletions: null, binary: true },
    ]);
    expect(diff.patch).toContain('Binary files');
  });

  it('truncates a huge diff at the byte limit and says so', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'big.txt': 'x\n' }, 'init');
    await write(directory, 'big.txt', 'line of text\n'.repeat(20_000));
    const diff = await (await open(directory)).diff({ maxBytes: 2_000 });
    expect(diff.truncated).toBe(true);
    expect(Buffer.byteLength(diff.patch)).toBeLessThanOrEqual(2_000);
    expect(diff.files[0]).toMatchObject({ path: 'big.txt', additions: 20_000 });
  });

  it('handles renames and file names that begin with a dash', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { '-dash.txt': 'content content\nmore\nmore\n' }, 'init');
    git(directory, 'mv', '--', '-dash.txt', '-renamed.txt');
    const cli = await open(directory);
    const diff = await cli.diff({ staged: true });
    expect(diff.files).toEqual([
      {
        path: '-renamed.txt',
        originalPath: '-dash.txt',
        kind: 'renamed',
        additions: 0,
        deletions: 0,
        binary: false,
      },
    ]);
    // A path that looks like an option is only ever passed after `--`.
    expect((await cli.diff({ path: '-renamed.txt', staged: true })).files).toHaveLength(1);
  });

  it('works on a repository without commits', async () => {
    const directory = await createRepository();
    await write(directory, 'first.txt', 'hello\n');
    git(directory, 'add', 'first.txt');
    const diff = await (await open(directory)).diff({ staged: true });
    expect(diff.files.map((file) => file.path)).toEqual(['first.txt']);
  });
});

describe('branches and remotes', () => {
  it('lists local and remote branches with the current one and tracking info', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    const bare = await attachBareRemote(directory);
    git(directory, 'branch', 'feature');
    git(directory, 'checkout', '-q', '-b', 'topic');
    await commitFiles(directory, { 't.txt': 't\n' }, 'topic work');
    git(directory, 'push', '-q', '-u', 'origin', 'topic');
    await commitFiles(directory, { 't2.txt': 't2\n' }, 'topic more');
    void bare;

    const list = await (await open(directory)).branches();
    expect(list).toMatchObject({ current: 'topic', detached: false });
    const byName = new Map(list.branches.map((branch) => [branch.name, branch]));
    expect([...byName.keys()].sort()).toEqual(
      ['feature', 'main', 'origin/main', 'origin/topic', 'topic'].sort(),
    );
    expect(byName.get('topic')).toMatchObject({
      kind: 'local',
      current: true,
      upstream: 'origin/topic',
      ahead: 1,
      behind: 0,
      subject: 'topic more',
    });
    expect(byName.get('feature')).toMatchObject({ kind: 'local', current: false, upstream: null });
    expect(byName.get('origin/main')).toMatchObject({ kind: 'remote', current: false });
    expect(byName.has('origin')).toBe(false); // origin/HEAD pointer is not a branch
  });

  it('reports a detached HEAD and an unborn branch name', async () => {
    const directory = await createRepository();
    expect(await (await open(directory)).branches()).toMatchObject({
      current: 'main',
      branches: [],
    });
    const sha = await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    git(directory, 'checkout', '-q', '--detach', sha);
    expect(await (await open(directory)).branches()).toMatchObject({
      current: null,
      detached: true,
    });
  });

  it('lists remotes and masks credentials in their URLs', async () => {
    const directory = await createRepository();
    git(
      directory,
      'remote',
      'add',
      'origin',
      'https://alice:ghp_topsecret@github.com/org/repo.git',
    );
    git(directory, 'remote', 'add', 'upstream.v2', 'git@github.com:org/repo.git');
    git(
      directory,
      'remote',
      'set-url',
      '--push',
      'origin',
      'https://ghp_pushtoken@github.com/o/r.git',
    );
    const remotes = await (await open(directory)).remotes();
    expect(remotes).toEqual([
      {
        name: 'origin',
        fetchUrl: 'https://***@github.com/org/repo.git',
        pushUrl: 'https://***@github.com/o/r.git',
      },
      {
        name: 'upstream.v2',
        fetchUrl: 'git@github.com:org/repo.git',
        pushUrl: 'git@github.com:org/repo.git',
      },
    ]);
    expect(JSON.stringify(remotes)).not.toMatch(/topsecret|pushtoken/);
  });

  it('returns an empty list when there are no remotes', async () => {
    const directory = await createRepository();
    expect(await (await open(directory)).remotes()).toEqual([]);
  });
});
