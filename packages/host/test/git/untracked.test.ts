import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitCli, GitUntrackedPathError, buildUntrackedDiff } from '../../src/git/cli';
import {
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
const untracked = async (directory: string, path: string, maxBytes?: number) =>
  (await open(directory)).diff({
    path,
    untracked: true,
    ...(maxBytes === undefined ? {} : { maxBytes }),
  });

async function repo(): Promise<string> {
  const directory = await createRepository();
  await commitFiles(directory, { 'a.txt': 'a\n' }, 'init');
  return directory;
}

describe('diff of an untracked file', () => {
  it('shows the whole file as added lines of a new file', async () => {
    const directory = await repo();
    await write(directory, 'new.txt', 'one\ntwo\nthree\n');
    const diff = await untracked(directory, 'new.txt');
    expect(diff).toMatchObject({ untracked: true, truncated: false, staged: false, size: 14 });
    expect(diff.files).toEqual([
      { path: 'new.txt', kind: 'added', additions: 3, deletions: 0, binary: false },
    ]);
    expect(diff.patch).toBe(
      [
        'diff --git a/new.txt b/new.txt',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/new.txt',
        '@@ -0,0 +1,3 @@',
        '+one',
        '+two',
        '+three',
        '',
      ].join('\n'),
    );
  });

  it('has the shape of the patch Git itself writes once the file is staged', async () => {
    const directory = await repo();
    await write(directory, 'new.txt', 'one\ntwo\n');
    const mine = (await untracked(directory, 'new.txt')).patch;
    git(directory, 'add', 'new.txt');
    const real = (await (await open(directory)).diff({ path: 'new.txt', staged: true })).patch;
    // Git adds an `index` line; everything else must match.
    expect(real.split('\n').filter((line) => !line.startsWith('index '))).toEqual(mine.split('\n'));
  });

  it('marks a missing final newline like Git does', async () => {
    const directory = await repo();
    await write(directory, 'n.txt', 'x\ny');
    const diff = await untracked(directory, 'n.txt');
    expect(diff.patch).toContain('@@ -0,0 +1,2 @@\n+x\n+y\n\\ No newline at end of file\n');
    expect(diff.files[0]?.additions).toBe(2);
  });

  it('keeps carriage returns of CRLF files in the lines', async () => {
    const directory = await repo();
    await write(directory, 'crlf.txt', 'a\r\nb\r\n');
    const diff = await untracked(directory, 'crlf.txt');
    expect(diff.patch).toContain('+a\r\n+b\r\n');
    expect(diff.files[0]?.additions).toBe(2);
  });

  it('reports an empty file with no hunk', async () => {
    const directory = await repo();
    await write(directory, 'empty.txt', '');
    const diff = await untracked(directory, 'empty.txt');
    expect(diff).toMatchObject({ untracked: true, size: 0, truncated: false });
    expect(diff.files).toEqual([
      { path: 'empty.txt', kind: 'added', additions: 0, deletions: 0, binary: false },
    ]);
    expect(diff.patch).not.toContain('@@');
  });

  it('flags a binary file and leaves its bytes out', async () => {
    const directory = await repo();
    await writeFile(join(directory, 'image.bin'), Buffer.from([1, 2, 0, 3, 255, 0, 9]));
    const diff = await untracked(directory, 'image.bin');
    expect(diff.files).toEqual([
      { path: 'image.bin', kind: 'added', additions: null, deletions: null, binary: true },
    ]);
    expect(diff.patch).toContain('Binary files /dev/null and b/image.bin differ');
    expect(diff.size).toBe(7);
    expect(diff.patch).not.toContain('\0');
  });

  it('cuts a big file after a whole line and still shows its start', async () => {
    const directory = await repo();
    await write(directory, 'big.txt', 'line of text\n'.repeat(5_000));
    const diff = await untracked(directory, 'big.txt', 1_000);
    expect(diff.truncated).toBe(true);
    expect(diff.size).toBe(65_000);
    const shown = diff.files[0]?.additions ?? 0;
    expect(shown).toBe(76);
    expect(diff.patch).toContain(`@@ -0,0 +1,${shown} @@`);
    expect(diff.patch.endsWith('+line of text\n')).toBe(true);
    expect(diff.patch).not.toContain('No newline');
  });

  it('does not split a multi-byte character when a long line is cut', async () => {
    const directory = await repo();
    await write(directory, 'long.txt', 'é'.repeat(3_000));
    const diff = await untracked(directory, 'long.txt', 1_001);
    expect(diff.truncated).toBe(true);
    expect(diff.patch).not.toContain('�');
  });

  it('handles names with spaces, quotes, unicode and a leading dash', async () => {
    const directory = await repo();
    await mkdir(join(directory, 'thư mục'));
    const names = ['tệp mới.txt', 'a "b".txt', '-dash.txt', 'thư mục/ünï.txt', 'star*.txt'];
    for (const name of names) await write(directory, name, `${name}\n`);
    for (const name of names) {
      const diff = await untracked(directory, name);
      expect(diff.untracked, name).toBe(true);
      expect(diff.files[0]?.path).toBe(name);
      expect(diff.patch).toContain(`+${name}\n`);
    }
  });

  it('keeps a name with a line break on one header line and reports the real path', async () => {
    const directory = await repo();
    await write(directory, 'two\nlines.txt', 'x\n');
    const diff = await untracked(directory, 'two\nlines.txt');
    expect(diff.files[0]?.path).toBe('two\nlines.txt');
    expect(diff.patch.split('\n')[0]).toBe('diff --git a/two?lines.txt b/two?lines.txt');
  });

  it('does not read a glob match: the path must name the untracked file itself', async () => {
    const directory = await repo();
    await write(directory, 'one.txt', 'secret one\n');
    const diff = await untracked(directory, '*.txt');
    expect(diff.untracked).toBeUndefined();
    expect(diff.patch).toBe('');
  });

  it('does not show an ignored file', async () => {
    const directory = await repo();
    await write(directory, '.gitignore', 'secret.env\n');
    await write(directory, 'secret.env', 'TOKEN=abc\n');
    const diff = await untracked(directory, 'secret.env');
    expect(diff.untracked).toBeUndefined();
    expect(diff.patch).toBe('');
  });

  it('falls back to the ordinary diff for a tracked file', async () => {
    const directory = await repo();
    await write(directory, 'a.txt', 'changed\n');
    const diff = await untracked(directory, 'a.txt');
    expect(diff.untracked).toBeUndefined();
    expect(diff.files[0]).toMatchObject({ path: 'a.txt', kind: 'modified' });
  });

  it('leaves the index, the status and the file untouched', async () => {
    const directory = await repo();
    await write(directory, 'new.txt', 'x\n');
    const before = git(directory, 'status', '--porcelain=v2', '-z', '--untracked-files=all');
    const index = git(directory, 'ls-files', '--stage');
    await untracked(directory, 'new.txt');
    expect(git(directory, 'status', '--porcelain=v2', '-z', '--untracked-files=all')).toBe(before);
    expect(git(directory, 'ls-files', '--stage')).toBe(index);
  });

  it('works on a repository without commits', async () => {
    const directory = await createRepository();
    await write(directory, 'first.txt', 'hello\n');
    const diff = await untracked(directory, 'first.txt');
    expect(diff.files[0]).toMatchObject({ path: 'first.txt', additions: 1 });
  });

  it('shows a symbolic link as the text it holds and never follows it', async () => {
    const directory = await repo();
    const outside = await tempDirectory('dwp-outside-');
    await writeFile(join(outside, 'secret.txt'), 'outside secret\n');
    await write(directory, 'inside.txt', 'inside\n');
    await symlink('inside.txt', join(directory, 'link-in'));
    await symlink(join(outside, 'secret.txt'), join(directory, 'link-out'));
    const inside = await untracked(directory, 'link-in');
    expect(inside.patch).toContain('new file mode 120000');
    expect(inside.patch).toContain('+inside.txt\n');
    expect(inside.patch).not.toContain('inside\n+');
    const out = await untracked(directory, 'link-out');
    expect(out.patch).not.toContain('outside secret');
  });
});

describe('buildUntrackedDiff guards', () => {
  it.each([
    '../outside.txt',
    'a/../../outside.txt',
    '/etc/passwd',
    '.git/config',
    '.GIT/HEAD',
    'a//b',
  ])('rejects %s', async (path) => {
    const directory = await repo();
    await expect(buildUntrackedDiff(directory, path, 1000)).rejects.toBeInstanceOf(
      GitUntrackedPathError,
    );
  });

  it('rejects an empty path and a NUL byte', async () => {
    const directory = await repo();
    await expect(buildUntrackedDiff(directory, '', 1000)).rejects.toBeInstanceOf(
      GitUntrackedPathError,
    );
    await expect(buildUntrackedDiff(directory, 'a\0b', 1000)).rejects.toBeInstanceOf(
      GitUntrackedPathError,
    );
  });

  it('rejects a file reached through a folder that links outside the repository', async () => {
    const directory = await repo();
    const outside = await tempDirectory('dwp-outside-');
    await writeFile(join(outside, 'secret.txt'), 'outside secret\n');
    await symlink(outside, join(directory, 'escape'));
    await expect(buildUntrackedDiff(directory, 'escape/secret.txt', 1000)).rejects.toBeInstanceOf(
      GitUntrackedPathError,
    );
  });

  it('returns null for a missing path and for a folder', async () => {
    const directory = await repo();
    await mkdir(join(directory, 'dir'));
    expect(await buildUntrackedDiff(directory, 'nope.txt', 1000)).toBeNull();
    expect(await buildUntrackedDiff(directory, 'missing/x.txt', 1000)).toBeNull();
    expect(await buildUntrackedDiff(directory, 'dir', 1000)).toBeNull();
  });
});
