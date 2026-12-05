import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FileConflictError,
  FileGuardError,
  FileSystemGuard,
  type FileGuardLimits,
} from '../../src/files/file-system-guard';

let base: string;
let root: string;
let outside: string;
let backups: string;
let clock: number;

async function makeGuard(limits: Partial<FileGuardLimits> = {}): Promise<FileSystemGuard> {
  return new FileSystemGuard({
    allowedRoots: [root],
    backupDirectory: backups,
    limits,
    now: () => (clock += 1),
  });
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<FileGuardError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(FileGuardError);
  expect((error as FileGuardError).code).toBe(code);
  return error as FileGuardError;
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'dwp-files-')));
  root = join(base, 'project');
  outside = join(base, 'outside');
  backups = join(base, 'data', 'file-backups');
  clock = 1_700_000_000_000;
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(root, 'src', 'a.txt'), 'alpha\n');
  await writeFile(join(outside, 'secret.txt'), 'top secret\n');
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('resolve: traversal and symlinks', () => {
  it('accepts files inside the root and reports a root-relative path', async () => {
    const guard = await makeGuard();
    const resolved = await guard.resolve(join(root, 'src', 'a.txt'));
    expect(resolved).toMatchObject({ kind: 'file', relativePath: 'src/a.txt', root });
  });

  it('rejects parent segments, NUL, empty and relative paths without a base', async () => {
    const guard = await makeGuard();
    await expectCode(guard.resolve(`${root}/src/../../outside/secret.txt`), 'INVALID_PATH');
    await expectCode(guard.resolve(`${root}/src/a.txt\0.png`), 'INVALID_PATH');
    await expectCode(guard.resolve(''), 'INVALID_PATH');
    await expectCode(guard.resolve('src/a.txt'), 'INVALID_PATH');
    await expectCode(guard.resolve('..\\x', { base: root }), 'INVALID_PATH');
    expect((await guard.resolve('src/a.txt', { base: root })).relativePath).toBe('src/a.txt');
  });

  it('rejects absolute paths outside the root, including a sibling that shares the prefix', async () => {
    const guard = await makeGuard();
    await expectCode(guard.resolve(join(outside, 'secret.txt')), 'PATH_NOT_ALLOWED');
    await mkdir(`${root}-evil`);
    await writeFile(join(`${root}-evil`, 'x.txt'), 'x');
    await expectCode(guard.resolve(join(`${root}-evil`, 'x.txt')), 'PATH_NOT_ALLOWED');
    await expectCode(guard.resolve('/etc/passwd'), 'PATH_NOT_ALLOWED');
  });

  it('rejects a symlink that is the last element and points outside, including to /etc', async () => {
    const guard = await makeGuard();
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'));
    await symlink('/etc/passwd', join(root, 'passwd'));
    await expectCode(guard.resolve(join(root, 'leak.txt')), 'PATH_NOT_ALLOWED');
    await expectCode(guard.read(join(root, 'passwd')), 'PATH_NOT_ALLOWED');
    await expectCode(
      guard.write(join(root, 'leak.txt'), 'x', { expectedEtag: 'e' }),
      'PATH_NOT_ALLOWED',
    );
  });

  it('rejects an intermediate symlink that leaves the root', async () => {
    const guard = await makeGuard();
    await symlink(outside, join(root, 'out'));
    await expectCode(guard.resolve(join(root, 'out', 'secret.txt')), 'PATH_NOT_ALLOWED');
    await expectCode(guard.list(join(root, 'out')), 'PATH_NOT_ALLOWED');
    await expectCode(
      guard.write(join(root, 'out', 'new.txt'), 'x', { expectedEtag: null }),
      'PATH_NOT_ALLOWED',
    );
    await expect(readdir(outside)).resolves.toEqual(['secret.txt']);
  });

  it('rejects a dangling symlink and a symlink whose parent chain escapes for a missing target', async () => {
    const guard = await makeGuard();
    await symlink(join(outside, 'missing.txt'), join(root, 'dangling'));
    await expectCode(
      guard.resolve(join(root, 'dangling'), { mustExist: false }),
      'PATH_NOT_ALLOWED',
    );
    await symlink(outside, join(root, 'out'));
    await expectCode(
      guard.resolve(join(root, 'out', 'new', 'x.txt'), { mustExist: false }),
      'PATH_NOT_ALLOWED',
    );
  });

  it('allows a symlink that stays inside the root for reading but never for writing', async () => {
    const guard = await makeGuard();
    await symlink(join(root, 'src', 'a.txt'), join(root, 'alias.txt'));
    expect((await guard.read(join(root, 'alias.txt'))).content).toBe('alpha\n');
    await expectCode(
      guard.write(join(root, 'alias.txt'), 'x', { expectedEtag: 'e' }),
      'PATH_NOT_ALLOWED',
    );
  });

  it('rejects devices, FIFOs and sockets', async () => {
    const guard = await makeGuard();
    execFileSync('mkfifo', [join(root, 'pipe')]);
    await expectCode(guard.read(join(root, 'pipe')), 'NOT_A_REGULAR_FILE');
    await expectCode(guard.resolve(join(root, 'pipe')), 'NOT_A_REGULAR_FILE');
    await expectCode(
      guard.write(join(root, 'pipe'), 'x', { expectedEtag: 'e' }),
      'NOT_A_REGULAR_FILE',
    );
    const listing = await guard.list(root);
    expect(listing.entries.find((entry) => entry.name === 'pipe')?.kind).toBe('other');
  });

  it('refuses the backup directory and configured denied locations even under an allowed root', async () => {
    const data = join(root, 'data');
    await mkdir(data);
    await writeFile(join(data, 'secret.key'), 'k');
    const guard = new FileSystemGuard({
      allowedRoots: [root],
      backupDirectory: join(root, 'file-backups'),
      deniedRoots: [data],
    });
    await expectCode(guard.read(join(data, 'secret.key')), 'PATH_NOT_ALLOWED');
    await mkdir(join(root, 'file-backups'));
    await expectCode(guard.resolve(join(root, 'file-backups')), 'PATH_NOT_ALLOWED');
    const names = (await guard.list(root)).entries.map((entry) => entry.name);
    expect(names).not.toContain('data');
    expect(names).not.toContain('file-backups');
  });

  it('fails when there is no allowed root and exposes a FileSystemDriver adapter', async () => {
    const none = new FileSystemGuard({ allowedRoots: [], backupDirectory: backups });
    await expectCode(none.resolve(join(root, 'src')), 'PATH_NOT_ALLOWED');
    const driver = (await makeGuard()).asDriver();
    await expect(driver.resolveAllowedPath(join(root, 'src'), [root])).resolves.toBe(
      join(root, 'src'),
    );
    await expect(driver.resolveAllowedPath(outside, [root])).rejects.toBeInstanceOf(FileGuardError);
  });

  it('accepts a provider function for roots, evaluated on every call', async () => {
    const roots: string[] = [];
    const guard = new FileSystemGuard({ allowedRoots: () => roots, backupDirectory: backups });
    await expectCode(guard.resolve(join(root, 'src')), 'PATH_NOT_ALLOWED');
    roots.push(root);
    await expect(guard.resolve(join(root, 'src'))).resolves.toMatchObject({ relativePath: 'src' });
  });
});

describe('list', () => {
  it('lists kinds, sizes and shows symlinks as links without following them', async () => {
    const guard = await makeGuard();
    await symlink(outside, join(root, 'out'));
    await symlink(join(root, 'src'), join(root, 'inner'));
    const listing = await guard.list(root);
    const byName = Object.fromEntries(listing.entries.map((entry) => [entry.name, entry]));
    expect(byName.src).toMatchObject({ kind: 'directory', relativePath: 'src' });
    expect(byName.out).toMatchObject({ kind: 'symlink', linkTarget: outside, linkEscapes: true });
    expect(byName.inner).toMatchObject({ kind: 'symlink', linkEscapes: false });
    expect(listing.entries[0]?.kind).toBe('directory');
    const sub = await guard.list(join(root, 'src'));
    expect(sub.entries).toEqual([
      expect.objectContaining({ name: 'a.txt', kind: 'file', size: 6, relativePath: 'src/a.txt' }),
    ]);
  });

  it('truncates at the entry limit and rejects files as directories', async () => {
    const guard = await makeGuard({ maxListEntries: 2 });
    for (const name of ['b', 'c', 'd']) await writeFile(join(root, name), name);
    const listing = await guard.list(root);
    expect(listing.entries).toHaveLength(2);
    expect(listing.truncated).toBe(true);
    await expectCode(guard.list(join(root, 'b')), 'NOT_A_DIRECTORY');
  });
});

describe('read', () => {
  it('returns text with etag and mtime', async () => {
    const guard = await makeGuard();
    const result = await guard.read(join(root, 'src', 'a.txt'));
    expect(result).toMatchObject({ content: 'alpha\n', size: 6, relativePath: 'src/a.txt' });
    expect(result.etag).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.mtimeMs).toBeGreaterThan(0);
  });

  it('preserves a UTF-8 BOM and multi-byte text', async () => {
    const guard = await makeGuard();
    await writeFile(join(root, 'bom.txt'), '﻿xin chào ✓');
    expect((await guard.read(join(root, 'bom.txt'))).content).toBe('﻿xin chào ✓');
  });

  it('rejects files over the size limit, binary files and invalid UTF-8', async () => {
    const guard = await makeGuard({ maxReadBytes: 10 });
    await writeFile(join(root, 'big.txt'), 'x'.repeat(11));
    await expectCode(guard.read(join(root, 'big.txt')), 'FILE_TOO_LARGE');
    await writeFile(join(root, 'bin.dat'), Buffer.from([0x41, 0x00, 0x42]));
    await expectCode(guard.read(join(root, 'bin.dat')), 'FILE_BINARY');
    await writeFile(join(root, 'latin1.txt'), Buffer.from([0xe9, 0xe8]));
    await expectCode(guard.read(join(root, 'latin1.txt')), 'FILE_BINARY');
    await expectCode(guard.read(join(root, 'src')), 'NOT_A_REGULAR_FILE');
    await expectCode(guard.read(join(root, 'nope.txt')), 'FILE_NOT_FOUND');
  });
});

describe('search', () => {
  beforeEach(async () => {
    await mkdir(join(root, 'node_modules', 'dep'), { recursive: true });
    await mkdir(join(root, '.git'), { recursive: true });
    await mkdir(join(root, 'src', 'deep', 'deeper'), { recursive: true });
    await writeFile(join(root, 'node_modules', 'dep', 'needle.js'), 'needle');
    await writeFile(join(root, '.git', 'needle-config'), 'needle');
    await writeFile(join(root, 'src', 'needle.ts'), 'const a = 1;\nconst Needle = 2;\n');
    await writeFile(join(root, 'src', 'deep', 'deeper', 'needle-deep.ts'), 'needle deep');
  });

  it('matches names case-insensitively and skips .git and node_modules by default', async () => {
    const guard = await makeGuard();
    const result = await guard.search(root, { query: 'NEEDLE', mode: 'name' });
    expect(result.matches.map((match) => match.relativePath).sort()).toEqual([
      'src/deep/deeper/needle-deep.ts',
      'src/needle.ts',
    ]);
    const all = await guard.search(root, { query: 'needle', mode: 'name', includeIgnored: true });
    expect(all.matches.map((match) => match.relativePath)).toEqual(
      expect.arrayContaining(['node_modules/dep/needle.js', '.git/needle-config']),
    );
  });

  it('finds content with line and column and honours case sensitivity', async () => {
    const guard = await makeGuard();
    const result = await guard.search(root, { query: 'needle', mode: 'content' });
    expect(result.matches).toContainEqual({
      relativePath: 'src/needle.ts',
      kind: 'content',
      line: 2,
      column: 7,
      preview: 'const Needle = 2;',
    });
    const exact = await guard.search(root, {
      query: 'needle',
      mode: 'content',
      caseSensitive: true,
    });
    expect(exact.matches.map((match) => match.relativePath)).toEqual([
      'src/deep/deeper/needle-deep.ts',
    ]);
  });

  it('limits depth, results, file size and time', async () => {
    const guard = await makeGuard();
    const shallow = await guard.search(root, { query: 'needle', mode: 'name', maxDepth: 1 });
    expect(shallow.matches.map((match) => match.relativePath)).toEqual(['src/needle.ts']);

    const capped = await guard.search(root, { query: 'needle', mode: 'name', maxResults: 1 });
    expect(capped).toMatchObject({ truncated: true, truncatedReason: 'results' });
    expect(capped.matches).toHaveLength(1);

    await writeFile(join(root, 'huge.txt'), `needle ${'x'.repeat(5000)}`);
    const small = await guard.search(root, {
      query: 'needle',
      mode: 'content',
      maxFileBytes: 1000,
    });
    expect(small.matches.map((match) => match.relativePath)).not.toContain('huge.txt');

    const timedOut = await guard.search(root, { query: 'needle', mode: 'name', timeoutMs: 0 });
    expect(timedOut).toMatchObject({ truncated: true, truncatedReason: 'timeout' });
  });

  it('does not follow symlinks and skips binary files', async () => {
    const guard = await makeGuard();
    await writeFile(join(outside, 'needle-outside.txt'), 'needle');
    await symlink(outside, join(root, 'out'));
    await writeFile(join(root, 'bin.dat'), Buffer.from('needle\0binary'));
    const names = await guard.search(root, { query: 'needle', mode: 'name' });
    expect(names.matches.map((match) => match.relativePath)).not.toContain(
      'out/needle-outside.txt',
    );
    const content = await guard.search(root, { query: 'needle', mode: 'content' });
    const paths = content.matches.map((match) => match.relativePath);
    expect(paths).not.toContain('bin.dat');
    expect(paths.some((path) => path.startsWith('out/'))).toBe(false);
  });

  it('refuses to start outside the root', async () => {
    const guard = await makeGuard();
    await expectCode(guard.search(outside, { query: 'x', mode: 'name' }), 'PATH_NOT_ALLOWED');
  });
});

describe('write', () => {
  async function etagOf(guard: FileSystemGuard, path: string): Promise<string> {
    return (await guard.read(path)).etag;
  }

  it('replaces atomically, keeps permissions and leaves no temporary file', async () => {
    const guard = await makeGuard();
    const path = join(root, 'run.sh');
    await writeFile(path, '#!/bin/sh\necho 1\n');
    await chmod(path, 0o750);
    const result = await guard.write(path, '#!/bin/sh\necho 2\n', {
      expectedEtag: await etagOf(guard, path),
    });
    expect(result.changed).toBe(true);
    expect(await readFile(path, 'utf8')).toBe('#!/bin/sh\necho 2\n');
    expect((await stat(path)).mode & 0o7777).toBe(0o750);
    expect(await readdir(root)).not.toContainEqual(expect.stringContaining('.tmp'));
    expect(result.etag).toBe(await etagOf(guard, path));
  });

  it('creates a new file only when no etag is expected', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'new.txt');
    const created = await guard.write(path, 'hello', { expectedEtag: null });
    expect(created).toMatchObject({
      changed: true,
      backup: null,
      size: 5,
      relativePath: 'src/new.txt',
    });
    const clash = await expectCode(
      guard.write(path, 'again', { expectedEtag: null }),
      'FILE_CONFLICT',
    );
    expect((clash as FileConflictError).currentEtag).toBe(created.etag);
    await expectCode(
      guard.write(join(root, 'ghost.txt'), 'x', { expectedEtag: 'sha256:stale' }),
      'FILE_CONFLICT',
    );
    await expectCode(
      guard.write(join(root, 'missing-dir', 'x.txt'), 'x', { expectedEtag: null }),
      'FILE_NOT_FOUND',
    );
  });

  it('detects a stale etag and reports the current one without writing', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const stale = await etagOf(guard, path);
    await writeFile(path, 'changed elsewhere\n');
    const error = (await expectCode(
      guard.write(path, 'mine', { expectedEtag: stale }),
      'FILE_CONFLICT',
    )) as FileConflictError;
    expect(error.currentEtag).toBe(await etagOf(guard, path));
    expect(error.currentMtimeMs).toBeGreaterThan(0);
    expect(await readFile(path, 'utf8')).toBe('changed elsewhere\n');
    expect(await guard.listBackups(path)).toEqual([]);
  });

  it('checks the expected mtime when given', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const read = await guard.read(path);
    await expectCode(
      guard.write(path, 'x', { expectedEtag: read.etag, expectedMtimeMs: read.mtimeMs - 1000 }),
      'FILE_CONFLICT',
    );
    await expect(
      guard.write(path, 'x', { expectedEtag: read.etag, expectedMtimeMs: read.mtimeMs }),
    ).resolves.toMatchObject({ changed: true });
  });

  it('lets exactly one of two concurrent writes from the same version win', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const etag = await etagOf(guard, path);
    const outcomes = await Promise.allSettled([
      guard.write(path, 'writer one\n', { expectedEtag: etag }),
      guard.write(path, 'writer two\n', { expectedEtag: etag }),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(FileConflictError);
  });

  it('does not write or back up when the content is unchanged', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const result = await guard.write(path, 'alpha\n', { expectedEtag: await etagOf(guard, path) });
    expect(result).toMatchObject({ changed: false, backup: null });
    expect(await guard.listBackups(path)).toEqual([]);
  });

  it('rejects oversized and binary content and protected or directory targets', async () => {
    const guard = await makeGuard({ maxWriteBytes: 8 });
    const path = join(root, 'src', 'a.txt');
    const etag = await etagOf(guard, path);
    await expectCode(guard.write(path, 'x'.repeat(9), { expectedEtag: etag }), 'FILE_TOO_LARGE');
    await expectCode(guard.write(path, 'a\0b', { expectedEtag: etag }), 'FILE_BINARY');
    await expectCode(
      guard.write(path, 'ok', { expectedEtag: etag, protect: (rel) => rel.startsWith('src/') }),
      'PROTECTED_PATH',
    );
    await expectCode(
      guard.write(join(root, 'src'), 'x', { expectedEtag: null }),
      'NOT_A_REGULAR_FILE',
    );
    await expectCode(guard.write(root, 'x', { expectedEtag: null }), 'NOT_A_REGULAR_FILE');
    expect(await readFile(path, 'utf8')).toBe('alpha\n');
  });

  it('refuses to replace an existing file larger than the read limit (cannot be backed up)', async () => {
    const guard = await makeGuard({ maxReadBytes: 4 });
    await writeFile(join(root, 'big.txt'), 'x'.repeat(10));
    await expectCode(
      guard.write(join(root, 'big.txt'), 'y', { expectedEtag: 'sha256:x' }),
      'FILE_TOO_LARGE',
    );
  });
});

describe('recoverable copies', () => {
  it('creates a copy of the previous content before each overwrite and restores it', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const v1 = await guard.read(path);
    const second = await guard.write(path, 'beta\n', { expectedEtag: v1.etag });
    expect(second.backup).toMatchObject({
      reason: 'write',
      size: 6,
      etag: v1.etag,
      createdAt: clock,
    });
    const third = await guard.write(path, 'gamma\n', { expectedEtag: second.etag });

    const list = await guard.listBackups(path);
    expect(list.map((entry) => entry.etag)).toEqual([second.etag, v1.etag]);
    expect(list[0]?.location.startsWith(backups)).toBe(true);
    expect(await readFile(list[1]!.location, 'utf8')).toBe('alpha\n');
    expect((await stat(list[0]!.location)).mode & 0o777).toBe(0o600);

    const restored = await guard.restoreBackup(path, list[1]!.id, { expectedEtag: third.etag });
    expect(restored.changed).toBe(true);
    expect(await readFile(path, 'utf8')).toBe('alpha\n');
    expect(restored.backup?.reason).toBe('restore');
    expect(restored.backup?.etag).toBe(third.etag);
    // The restore is itself undoable.
    const afterRestore = await guard.listBackups(path);
    expect(afterRestore[0]?.reason).toBe('restore');
    expect(await readFile(afterRestore[0]!.location, 'utf8')).toBe('gamma\n');
  });

  it('keeps copies grouped by path hash under the backup directory', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    await guard.write(path, 'x', { expectedEtag: await etagOf2(guard, path) });
    const folders = await readdir(backups);
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(await readdir(join(backups, folders[0]!))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^\d{13}$/),
        expect.stringMatching(/^\d{13}\.json$/),
      ]),
    );
  });

  it('prunes beyond the count limit, keeping the newest, and by total size', async () => {
    const guard = await makeGuard({ maxBackupsPerFile: 3 });
    const path = join(root, 'src', 'a.txt');
    let etag = await etagOf2(guard, path);
    for (let index = 0; index < 6; index += 1) {
      etag = (await guard.write(path, `version ${index}\n`, { expectedEtag: etag })).etag;
    }
    const list = await guard.listBackups(path);
    expect(list).toHaveLength(3);
    expect(await readFile(list[0]!.location, 'utf8')).toBe('version 4\n');

    const small = await makeGuard({ maxBackupBytesPerFile: 20 });
    const other = join(root, 'src', 'b.txt');
    await writeFile(other, 'x'.repeat(12));
    let tag = await etagOf2(small, other);
    for (const text of ['y'.repeat(12), 'z'.repeat(12), 'w'.repeat(12)]) {
      tag = (await small.write(other, text, { expectedEtag: tag })).etag;
    }
    expect((await small.listBackups(other)).length).toBe(1);
  });

  it('lists copies of a deleted file, rejects unknown ids and cannot restore into protected paths', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    const written = await guard.write(path, 'v2', { expectedEtag: await etagOf2(guard, path) });
    await rm(path);
    const [backup] = await guard.listBackups(path);
    expect(backup).toBeDefined();
    const restored = await guard.restoreBackup(path, backup!.id, { expectedEtag: null });
    expect(restored.changed).toBe(true);
    expect(await readFile(path, 'utf8')).toBe('alpha\n');
    expect(written.etag).not.toBe(restored.etag);
    await expectCode(
      guard.restoreBackup(path, '1700000000000-99', { expectedEtag: restored.etag }),
      'BACKUP_NOT_FOUND',
    );
    await expectCode(
      guard.restoreBackup(path, '../../etc/passwd', { expectedEtag: restored.etag }),
      'BACKUP_NOT_FOUND',
    );
    await expectCode(
      guard.restoreBackup(path, backup!.id, { expectedEtag: restored.etag, protect: () => true }),
      'PROTECTED_PATH',
    );
  });

  it('detects a tampered backup instead of restoring it', async () => {
    const guard = await makeGuard();
    const path = join(root, 'src', 'a.txt');
    await guard.write(path, 'v2', { expectedEtag: await etagOf2(guard, path) });
    const [backup] = await guard.listBackups(path);
    await writeFile(backup!.location, 'tampered');
    await expectCode(
      guard.restoreBackup(path, backup!.id, { expectedEtag: await etagOf2(guard, path) }),
      'BACKUP_NOT_FOUND',
    );
  });
});

async function etagOf2(guard: FileSystemGuard, path: string): Promise<string> {
  return (await guard.read(path)).etag;
}
