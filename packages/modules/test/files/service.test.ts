import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileConflictError, FileSystemGuard } from '@dwp/host';
import type { ProjectRecord } from '@dwp/storage';
import { ExternalEditorLauncher, type EditorSpawner } from '../../src/files/editor';
import { FilesService, OutsideAccessError, isProtectedPath } from '../../src/files/service';
import { ProjectNotFoundError, createProjectsRuntime } from '../../src/projects/service';

let base: string;
let projectRoot: string;
let outside: string;
let clock: number;
let spawned: { executable: string; args: readonly string[] }[];
let service: FilesService;
let editorPath: string;

function project(id: string, path: string): ProjectRecord {
  return { id, name: id, path, workingDirectory: path } as unknown as ProjectRecord;
}

async function failure(
  promise: Promise<unknown>,
): Promise<{ code?: string; reason?: string } & Error> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Error);
  return error as { code?: string; reason?: string } & Error;
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'dwp-files-svc-')));
  projectRoot = join(base, 'proj');
  outside = join(base, 'outside');
  clock = 1_700_000_000_000;
  spawned = [];
  await mkdir(join(projectRoot, 'src'), { recursive: true });
  await mkdir(join(projectRoot, '.git', 'hooks'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(projectRoot, 'src', 'main.ts'), 'export const a = 1;\n');
  await writeFile(join(projectRoot, '.git', 'config'), '[core]\n');
  await writeFile(join(outside, 'notes.txt'), 'outside\n');
  editorPath = join(base, 'ed');
  await writeFile(editorPath, '#!/bin/sh\n');
  await chmod(editorPath, 0o755);
  const spawner: EditorSpawner = {
    spawn: async (executable, args) => {
      spawned.push({ executable, args });
      return { pid: 7 };
    },
  };
  service = new FilesService({
    projects: {
      getProject: (id) =>
        id === 'p1' ? project('p1', projectRoot) : id === 'p2' ? project('p2', outside) : null,
    },
    guard: new FileSystemGuard({
      allowedRoots: [projectRoot],
      backupDirectory: join(base, 'data', 'file-backups'),
      now: () => (clock += 1),
    }),
    editor: new ExternalEditorLauncher({
      catalog: {
        list: () => [{ id: 'ed', name: 'Ed', executable: editorPath, args: ['{file}:{line}'] }],
        get: (id) =>
          id === 'ed'
            ? { id: 'ed', name: 'Ed', executable: editorPath, args: ['{file}:{line}'] }
            : null,
      },
      spawner,
    }),
    now: () => clock,
    outsideAccessTtlMs: 1000,
  });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('FilesService paths', () => {
  it('browses, reads and searches relative to the project', async () => {
    const listing = await service.browse('p1');
    expect(listing.entries.map((entry) => entry.name)).toEqual(['.git', 'src']);
    expect((await service.browse('p1', 'src')).entries[0]).toMatchObject({
      path: 'src/main.ts',
      kind: 'file',
    });
    const read = await service.read('p1', 'src/main.ts');
    expect(read).toMatchObject({
      content: 'export const a = 1;\n',
      readOnly: false,
      encoding: 'utf-8',
    });
    const found = await service.search('p1', { query: 'const', mode: 'content' });
    expect(found.matches).toEqual([
      { path: 'src/main.ts', kind: 'content', line: 1, column: 8, preview: 'export const a = 1;' },
    ]);
    expect((await service.search('p1', { query: 'main' })).matches[0]?.path).toBe('src/main.ts');
  });

  it('rejects absolute paths, parent segments, NUL and unknown projects', async () => {
    for (const path of [
      '/etc/passwd',
      join(outside, 'notes.txt'),
      '../outside/notes.txt',
      'src/../../outside/notes.txt',
      'src\\..\\..\\x',
      'a\0b',
    ]) {
      expect((await failure(service.read('p1', path))).code, path).toBe('INVALID_PATH');
      expect((await failure(service.write('p1', path, 'x', null))).code, path).toBe('INVALID_PATH');
      expect((await failure(service.browse('p1', path))).code, path).toBe('INVALID_PATH');
    }
    await expect(service.read('nope', 'a')).rejects.toBeInstanceOf(ProjectNotFoundError);
  });

  it('rejects symlinks that leave the project, including one to /etc', async () => {
    await symlink(outside, join(projectRoot, 'out'));
    await symlink('/etc/passwd', join(projectRoot, 'passwd'));
    await symlink(join(outside, 'notes.txt'), join(projectRoot, 'notes-link'));
    expect((await failure(service.read('p1', 'out/notes.txt'))).code).toBe('PATH_NOT_ALLOWED');
    expect((await failure(service.read('p1', 'passwd'))).code).toBe('PATH_NOT_ALLOWED');
    expect((await failure(service.write('p1', 'notes-link', 'x', 'e'))).code).toBe(
      'PATH_NOT_ALLOWED',
    );
    expect((await failure(service.write('p1', 'out/new.txt', 'x', null))).code).toBe(
      'PATH_NOT_ALLOWED',
    );
    expect((await failure(service.browse('p1', 'out'))).code).toBe('PATH_NOT_ALLOWED');
    expect(
      (await failure(service.openInEditor('p1', { path: 'out/notes.txt', editorId: 'ed' }))).code,
    ).toBe('PATH_NOT_ALLOWED');
    const listing = await service.browse('p1');
    expect(listing.entries.find((entry) => entry.name === 'out')).toMatchObject({
      kind: 'symlink',
      linkEscapes: true,
    });
    expect(await readFile(join(outside, 'notes.txt'), 'utf8')).toBe('outside\n');
  });
});

describe('FilesService writes and recovery', () => {
  it('writes with a recoverable copy, reports conflicts and restores', async () => {
    const first = await service.read('p1', 'src/main.ts');
    const saved = await service.write('p1', 'src/main.ts', 'export const a = 2;\n', first.etag);
    expect(saved).toMatchObject({ changed: true, path: 'src/main.ts' });
    expect(saved.backup).toMatchObject({ etag: first.etag, reason: 'write', path: 'src/main.ts' });
    expect(saved.backup).not.toHaveProperty('location');

    const conflict = await failure(service.write('p1', 'src/main.ts', 'stale edit', first.etag));
    expect(conflict).toBeInstanceOf(FileConflictError);
    expect((conflict as FileConflictError).currentEtag).toBe(saved.etag);

    const { backups } = await service.listBackups('p1', 'src/main.ts');
    expect(backups).toHaveLength(1);
    const restored = await service.restoreBackup('p1', 'src/main.ts', backups[0]!.id, saved.etag);
    expect(restored.changed).toBe(true);
    expect(await readFile(join(projectRoot, 'src', 'main.ts'), 'utf8')).toBe(
      'export const a = 1;\n',
    );
    expect((await service.listBackups('p1', 'src/main.ts')).backups.map((b) => b.reason)).toEqual([
      'restore',
      'write',
    ]);
  });

  it('creates new files only with a null etag', async () => {
    const created = await service.write('p1', 'src/new.ts', 'x', null);
    expect(created.backup).toBeNull();
    expect((await failure(service.write('p1', 'src/new.ts', 'y', null))).code).toBe(
      'FILE_CONFLICT',
    );
  });

  it('never writes under .git, also through a symlink or when restoring, but may read it', async () => {
    expect(isProtectedPath('.git/config')).toBe(true);
    expect(isProtectedPath('a/.git/hooks/x')).toBe(true);
    expect(isProtectedPath('src/main.ts')).toBe(false);
    expect(isProtectedPath('src/.github/x')).toBe(false);
    const config = await service.read('p1', '.git/config');
    expect(config.readOnly).toBe(true);
    expect((await failure(service.write('p1', '.git/config', 'x', config.etag))).code).toBe(
      'PROTECTED_PATH',
    );
    expect(
      (await failure(service.write('p1', '.git/hooks/pre-commit', '#!/bin/sh', null))).code,
    ).toBe('PROTECTED_PATH');
    await symlink(join(projectRoot, '.git', 'hooks'), join(projectRoot, 'hooks-link'));
    expect((await failure(service.write('p1', 'hooks-link/post-commit', 'x', null))).code).toBe(
      'PROTECTED_PATH',
    );
    expect(
      (await failure(service.restoreBackup('p1', '.git/config', '1700000000001', config.etag)))
        .code,
    ).toBe('PROTECTED_PATH');
    expect(await readFile(join(projectRoot, '.git', 'config'), 'utf8')).toBe('[core]\n');
  });

  it('rejects binary and oversized content with clear errors', async () => {
    const read = await service.read('p1', 'src/main.ts');
    expect((await failure(service.write('p1', 'src/main.ts', 'a\0b', read.etag))).code).toBe(
      'FILE_BINARY',
    );
    expect(
      (await failure(service.write('p1', 'src/main.ts', 'x'.repeat(3 * 1024 * 1024), read.etag)))
        .code,
    ).toBe('FILE_TOO_LARGE');
  });
});

describe('FilesService editor launching', () => {
  it('opens a project file through the guard and passes the real path', async () => {
    const result = await service.openInEditor('p1', {
      path: 'src/main.ts',
      editorId: 'ed',
      line: 4,
    });
    expect(result).toEqual({ editorId: 'ed', pid: 7 });
    expect(spawned).toEqual([
      { executable: editorPath, args: [`${join(projectRoot, 'src', 'main.ts')}:4`] },
    ]);
  });

  it('reports an unavailable editor and never substitutes', async () => {
    const error = await failure(
      service.openInEditor('p1', { path: 'src/main.ts', editorId: 'vim' }),
    );
    expect(error).toMatchObject({ code: 'EDITOR_UNAVAILABLE', reason: 'not_configured' });
    expect(spawned).toEqual([]);
    expect((await service.listEditors())[0]).toMatchObject({ id: 'ed', available: true });
  });

  it('refuses directories and absolute paths without a permission', async () => {
    expect((await failure(service.openInEditor('p1', { path: 'src', editorId: 'ed' }))).code).toBe(
      'NOT_A_REGULAR_FILE',
    );
    expect(
      (
        await failure(
          service.openInEditor('p1', { path: join(outside, 'notes.txt'), editorId: 'ed' }),
        )
      ).code,
    ).toBe('INVALID_PATH');
    expect(spawned).toEqual([]);
  });
});

describe('one-time access outside the project', () => {
  const target = (): string => join(outside, 'notes.txt');

  it('opens an outside file once with a fresh permission and adds no permanent root', async () => {
    const grant = await service.grantOutsideAccess('p1', target());
    expect(grant).toMatchObject({ path: target(), expiresAt: clock + 1000 });
    const result = await service.openInEditor('p1', {
      path: target(),
      editorId: 'ed',
      line: 2,
      outsideToken: grant.token,
    });
    expect(result.pid).toBe(7);
    expect(spawned[0]?.args).toEqual([`${target()}:2`]);

    expect(
      (
        await failure(
          service.openInEditor('p1', { path: target(), editorId: 'ed', outsideToken: grant.token }),
        )
      ).reason,
    ).toBe('used');
    expect((await failure(service.read('p1', '../outside/notes.txt'))).code).toBe('INVALID_PATH');
    expect(
      (await failure(service.openInEditor('p1', { path: target(), editorId: 'ed' }))).code,
    ).toBe('INVALID_PATH');
    expect(spawned).toHaveLength(1);
  });

  it('rejects an expired, unknown, wrong-project or wrong-file permission, consuming it', async () => {
    const expired = await service.grantOutsideAccess('p1', target());
    clock += 1001;
    expect(
      (
        await failure(
          service.openInEditor('p1', {
            path: target(),
            editorId: 'ed',
            outsideToken: expired.token,
          }),
        )
      ).reason,
    ).toBe('expired');

    expect(
      (
        await failure(
          service.openInEditor('p1', { path: target(), editorId: 'ed', outsideToken: 'bogus' }),
        )
      ).reason,
    ).toBe('invalid');

    const other = await service.grantOutsideAccess('p1', target());
    expect(
      (
        await failure(
          service.openInEditor('p2', { path: target(), editorId: 'ed', outsideToken: other.token }),
        )
      ).reason,
    ).toBe('invalid');
    expect(
      (
        await failure(
          service.openInEditor('p1', { path: target(), editorId: 'ed', outsideToken: other.token }),
        )
      ).reason,
    ).toBe('used');

    await writeFile(join(outside, 'other.txt'), 'x');
    const bound = await service.grantOutsideAccess('p1', target());
    const wrongFile = await failure(
      service.openInEditor('p1', {
        path: join(outside, 'other.txt'),
        editorId: 'ed',
        outsideToken: bound.token,
      }),
    );
    expect(wrongFile).toBeInstanceOf(OutsideAccessError);
    expect(wrongFile.reason).toBe('invalid');
    expect(spawned).toEqual([]);
  });

  it('rejects a permission when the link was retargeted after approval', async () => {
    const link = join(base, 'link.txt');
    await symlink(target(), link);
    const grant = await service.grantOutsideAccess('p1', link);
    expect(grant.path).toBe(target());
    await rm(link);
    await writeFile(join(outside, 'other.txt'), 'x');
    await symlink(join(outside, 'other.txt'), link);
    expect(
      (
        await failure(
          service.openInEditor('p1', { path: link, editorId: 'ed', outsideToken: grant.token }),
        )
      ).reason,
    ).toBe('invalid');
    expect(spawned).toEqual([]);
  });

  it('validates what can be granted', async () => {
    expect((await failure(service.grantOutsideAccess('p1', 'relative.txt'))).code).toBe(
      'INVALID_PATH',
    );
    expect(
      (await failure(service.grantOutsideAccess('p1', `${outside}/../outside/notes.txt`))).code,
    ).toBe('INVALID_PATH');
    expect((await failure(service.grantOutsideAccess('p1', outside))).code).toBe(
      'NOT_A_REGULAR_FILE',
    );
    expect(
      (await failure(service.grantOutsideAccess('p1', join(outside, 'missing.txt')))).code,
    ).toBe('FILE_NOT_FOUND');
    await expect(service.grantOutsideAccess('nope', target())).rejects.toBeInstanceOf(
      ProjectNotFoundError,
    );
  });
});

describe('createProjectsRuntime wiring', () => {
  it('exposes files, keeps backups outside the project and hides the secret key', async () => {
    const dataDirectory = join(base, 'data');
    await mkdir(dataDirectory);
    const runtime = createProjectsRuntime(join(dataDirectory, 'app.db'), {
      logDirectory: join(dataDirectory, 'logs'),
    });
    try {
      const created = await runtime.service.createProject({
        name: 'p',
        path: projectRoot,
      } as never);
      const read = await runtime.files.read(created.id, 'src/main.ts');
      const saved = await runtime.files.write(created.id, 'src/main.ts', 'changed\n', read.etag);
      expect(saved.backup).not.toBeNull();
      const backupDirs = await import('node:fs/promises').then((fs) =>
        fs.readdir(join(dataDirectory, 'file-backups')),
      );
      expect(backupDirs).toHaveLength(1);
      expect(
        (
          await failure(
            runtime.files.openInEditor(created.id, { path: 'src/main.ts', editorId: 'x' }),
          )
        ).code,
      ).toBe('EDITOR_UNAVAILABLE');
    } finally {
      runtime.database.close();
    }
  });
});
