import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ExternalEditorInfoDto,
  FileBackupListDto,
  FileListingDto,
  FileOpenInEditorResultDto,
  FileOutsideAccessGrantDto,
  FileReadDto,
  FileSearchResultDto,
  FileWriteResultDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** The "editor": records which file and line it was asked to open next to that file. */
const RECORDING_EDITOR_ARGS = [
  '-e',
  "require('fs').writeFileSync(process.argv[1] + '.opened', 'line=' + process.argv[2])",
  '{file}',
  '{line}',
];

describe('file API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);
  const files = (suffix = '') => `/api/v1/projects/${fixture.projectId}/files${suffix}`;
  const query = (path: string) => `?path=${encodeURIComponent(path)}`;

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  async function readFileDto(path: string): Promise<FileReadDto> {
    const response = await api('GET', files(`/content${query(path)}`));
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as FileReadDto;
  }

  async function writeFileDto(
    path: string,
    content: string,
    etag: string | null,
  ): Promise<FileWriteResultDto> {
    const response = await api('PUT', files('/content'), { path, content, etag });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as FileWriteResultDto;
  }

  async function createEditor(name: string, executable = process.execPath): Promise<string> {
    const response = await api('POST', '/api/v1/editors/config', {
      name,
      executable,
      argsTemplate: RECORDING_EDITOR_ARGS,
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data.id as string;
  }

  describe('browse and read', () => {
    it('lists a directory with sizes and shows an escaping symlink without following it', async () => {
      await writeFile(join(fixture.projectPath, 'readme.md'), '# hello\n');
      const response = await api('GET', files());
      expect(response.statusCode, response.body).toBe(200);
      const listing = response.json().data as FileListingDto;
      expect(listing.path).toBe('');
      const byName = new Map(listing.entries.map((entry) => [entry.name, entry]));
      expect(byName.get('readme.md')).toMatchObject({ kind: 'file', size: 8, path: 'readme.md' });
      expect(byName.get('sub')).toMatchObject({ kind: 'directory' });
      expect(byName.get('linked-outside')).toMatchObject({ kind: 'symlink', linkEscapes: true });
    });

    it('reads a text file with an etag and flags .git content as read-only', async () => {
      await mkdir(join(fixture.projectPath, '.git'), { recursive: true });
      await writeFile(join(fixture.projectPath, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      await writeFile(join(fixture.projectPath, 'sub', 'a.txt'), 'alpha\n');
      const file = await readFileDto('sub/a.txt');
      expect(file).toMatchObject({
        path: 'sub/a.txt',
        content: 'alpha\n',
        encoding: 'utf-8',
        size: 6,
        readOnly: false,
      });
      expect(file.etag.length).toBeGreaterThan(0);
      expect((await readFileDto('.git/HEAD')).readOnly).toBe(true);
    });

    it('rejects binary and oversized files and unusable targets', async () => {
      await writeFile(join(fixture.projectPath, 'blob.bin'), Buffer.from([0x68, 0x00, 0x69]));
      await writeFile(join(fixture.projectPath, 'big.txt'), 'x'.repeat(2 * 1024 * 1024 + 1));
      expectApiError(
        await api('GET', files(`/content${query('blob.bin')}`)),
        422,
        'VALIDATION_FAILED',
        'FILE_BINARY',
      );
      expectApiError(
        await api('GET', files(`/content${query('big.txt')}`)),
        413,
        'VALIDATION_FAILED',
        'FILE_TOO_LARGE',
      );
      expectApiError(
        await api('GET', files(`/content${query('missing.txt')}`)),
        404,
        'NOT_FOUND',
        'FILE_NOT_FOUND',
      );
      expectApiError(
        await api('GET', files(`/content${query('sub')}`)),
        403,
        'PATH_NOT_ALLOWED',
        'NOT_A_REGULAR_FILE',
      );
      expectApiError(
        await api('GET', files(query('readme-not-here'))),
        404,
        'NOT_FOUND',
        'FILE_NOT_FOUND',
      );
      await writeFile(join(fixture.projectPath, 'plain.txt'), 'x');
      expectApiError(
        await api('GET', files(query('plain.txt'))),
        422,
        'VALIDATION_FAILED',
        'NOT_A_DIRECTORY',
      );
      expectApiError(await api('GET', files('/content')), 400, 'VALIDATION_FAILED');
    });

    it('404s an unknown project', async () => {
      expectApiError(await api('GET', '/api/v1/projects/nope/files'), 404, 'NOT_FOUND');
      expectApiError(
        await api('PUT', '/api/v1/projects/nope/files/content', {
          path: 'a',
          content: '',
          etag: null,
        }),
        404,
        'NOT_FOUND',
      );
    });
  });

  describe('write, etag conflicts and backups', () => {
    it('creates a file, edits it with the etag, and keeps the replaced version', async () => {
      const created = await writeFileDto('notes/new.txt'.replace('notes/', 'sub/'), 'v1\n', null);
      expect(created).toMatchObject({ changed: true, backup: null, size: 3 });
      expect(await readFile(join(fixture.projectPath, 'sub', 'new.txt'), 'utf8')).toBe('v1\n');

      const edited = await writeFileDto('sub/new.txt', 'v2\n', created.etag);
      expect(edited.changed).toBe(true);
      expect(edited.etag).not.toBe(created.etag);
      expect(edited.backup).toMatchObject({ reason: 'write', size: 3, etag: created.etag });
      expect(await readFile(join(fixture.projectPath, 'sub', 'new.txt'), 'utf8')).toBe('v2\n');

      const unchanged = await writeFileDto('sub/new.txt', 'v2\n', edited.etag);
      expect(unchanged).toMatchObject({ changed: false, backup: null, etag: edited.etag });
    });

    it('refuses a stale etag with the current version in the details and writes nothing', async () => {
      const first = await writeFileDto('conflict.txt', 'mine\n', null);
      // Somebody else changes the file on disk after it was read.
      await writeFile(join(fixture.projectPath, 'conflict.txt'), 'theirs\n');
      const current = await readFileDto('conflict.txt');

      const response = await api('PUT', files('/content'), {
        path: 'conflict.txt',
        content: 'overwrite\n',
        etag: first.etag,
      });
      const details = expectApiError(response, 409, 'CONFLICT', 'FILE_CONFLICT');
      expect(details).toMatchObject({
        path: expect.stringContaining('conflict.txt'),
        currentEtag: current.etag,
        currentMtimeMs: current.mtimeMs,
      });
      expect(await readFile(join(fixture.projectPath, 'conflict.txt'), 'utf8')).toBe('theirs\n');
    });

    it('refuses to create a file that exists and to edit one that vanished', async () => {
      await writeFile(join(fixture.projectPath, 'exists.txt'), 'here\n');
      const details = expectApiError(
        await api('PUT', files('/content'), { path: 'exists.txt', content: 'x', etag: null }),
        409,
        'CONFLICT',
        'FILE_CONFLICT',
      );
      expect(details.currentEtag).toEqual(expect.any(String));
      expect(await readFile(join(fixture.projectPath, 'exists.txt'), 'utf8')).toBe('here\n');

      const gone = expectApiError(
        await api('PUT', files('/content'), { path: 'gone.txt', content: 'x', etag: 'abc' }),
        409,
        'CONFLICT',
        'FILE_CONFLICT',
      );
      expect(gone.currentEtag).toBeNull();
      expect(existsSync(join(fixture.projectPath, 'gone.txt'))).toBe(false);
    });

    it('validates the body, content size and NUL characters', async () => {
      expectApiError(
        await api('PUT', files('/content'), { path: 'a.txt', content: 'x' }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PUT', files('/content'), { path: 'a.txt', content: 'a\u0000b', etag: null }),
        422,
        'VALIDATION_FAILED',
        'FILE_BINARY',
      );
      expectApiError(
        await api('PUT', files('/content'), {
          path: 'big.txt',
          content: 'x'.repeat(2 * 1024 * 1024 + 1),
          etag: null,
        }),
        413,
        'VALIDATION_FAILED',
        'FILE_TOO_LARGE',
      );
      expect(existsSync(join(fixture.projectPath, 'big.txt'))).toBe(false);
    });

    it('rejects a body larger than the route accepts', async () => {
      const response = await api('PUT', files('/content'), {
        path: 'huge.txt',
        content: 'x'.repeat(9 * 1024 * 1024),
        etag: null,
      });
      expectApiError(response, 413, 'VALIDATION_FAILED', 'PAYLOAD_TOO_LARGE');
      expect(existsSync(join(fixture.projectPath, 'huge.txt'))).toBe(false);
    });

    it('lists recoverable copies and restores one, backing up what it replaces', async () => {
      const v1 = await writeFileDto('doc.txt', 'one\n', null);
      const v2 = await writeFileDto('doc.txt', 'two\n', v1.etag);
      const v3 = await writeFileDto('doc.txt', 'three\n', v2.etag);

      const list = (await api('GET', files(`/backups${query('doc.txt')}`))).json()
        .data as FileBackupListDto;
      expect(list.path).toBe('doc.txt');
      expect(list.backups).toHaveLength(2);
      expect(list.backups.map((backup) => backup.etag)).toEqual([v2.etag, v1.etag]);

      const oldest = list.backups[1];
      const restored = await api('POST', files('/backups/restore'), {
        path: 'doc.txt',
        backupId: oldest?.id,
        etag: v3.etag,
      });
      expect(restored.statusCode, restored.body).toBe(200);
      expect(await readFile(join(fixture.projectPath, 'doc.txt'), 'utf8')).toBe('one\n');
      expect(restored.json().data.backup).toMatchObject({ etag: v3.etag });
      const after = (await api('GET', files(`/backups${query('doc.txt')}`))).json()
        .data as FileBackupListDto;
      expect(after.backups).toHaveLength(3);
      // The version that was replaced by the restore is itself recoverable.
      expect(after.backups.find((backup) => backup.reason === 'restore')).toMatchObject({
        etag: v3.etag,
      });
    });

    it('refuses a restore from a stale etag and an unknown backup', async () => {
      const v1 = await writeFileDto('doc.txt', 'one\n', null);
      await writeFileDto('doc.txt', 'two\n', v1.etag);
      const list = (await api('GET', files(`/backups${query('doc.txt')}`))).json()
        .data as FileBackupListDto;
      expectApiError(
        await api('POST', files('/backups/restore'), {
          path: 'doc.txt',
          backupId: list.backups[0]?.id,
          etag: v1.etag,
        }),
        409,
        'CONFLICT',
        'FILE_CONFLICT',
      );
      expectApiError(
        await api('POST', files('/backups/restore'), {
          path: 'doc.txt',
          backupId: '1234567890123',
          etag: null,
        }),
        404,
        'NOT_FOUND',
        'BACKUP_NOT_FOUND',
      );
      expectApiError(
        await api('POST', files('/backups/restore'), {
          path: 'doc.txt',
          backupId: 'x/../y',
          etag: null,
        }),
        400,
        'VALIDATION_FAILED',
      );
      expect(await readFile(join(fixture.projectPath, 'doc.txt'), 'utf8')).toBe('two\n');
    });
  });

  describe('path safety', () => {
    it('refuses traversal and absolute paths on every operation', async () => {
      await writeFile(join(fixture.outsidePath, 'secret.txt'), 'top secret\n');
      const outsideFile = join(fixture.outsidePath, 'secret.txt');
      for (const path of ['../secret.txt', 'sub/../../secret.txt', outsideFile, 'a/\u0000b']) {
        expectApiError(
          await api('GET', files(`/content${query(path)}`)),
          403,
          'PATH_NOT_ALLOWED',
          'INVALID_PATH',
        );
        expectApiError(
          await api('PUT', files('/content'), { path, content: 'x', etag: null }),
          403,
          'PATH_NOT_ALLOWED',
          'INVALID_PATH',
        );
        expectApiError(
          await api('GET', files(query(path))),
          403,
          'PATH_NOT_ALLOWED',
          'INVALID_PATH',
        );
        expectApiError(
          await api('GET', files(`/backups${query(path)}`)),
          403,
          'PATH_NOT_ALLOWED',
          'INVALID_PATH',
        );
      }
      expect(await readFile(outsideFile, 'utf8')).toBe('top secret\n');
    });

    it('never follows a symlink out of the project, for reads, writes or listings', async () => {
      await writeFile(join(fixture.outsidePath, 'secret.txt'), 'top secret\n');
      await symlink(join(fixture.outsidePath, 'secret.txt'), join(fixture.projectPath, 'link.txt'));
      for (const path of ['linked-outside/secret.txt', 'link.txt']) {
        const read = await api('GET', files(`/content${query(path)}`));
        expect(read.statusCode, path).toBe(403);
        expect(read.body).not.toContain('top secret');
        expectApiError(
          await api('PUT', files('/content'), { path, content: 'pwned', etag: null }),
          403,
          'PATH_NOT_ALLOWED',
        );
      }
      expectApiError(await api('GET', files(query('linked-outside'))), 403, 'PATH_NOT_ALLOWED');
      expectApiError(
        await api('GET', files(`/search?query=secret&mode=content&path=linked-outside`)),
        403,
        'PATH_NOT_ALLOWED',
      );
      expect(await readFile(join(fixture.outsidePath, 'secret.txt'), 'utf8')).toBe('top secret\n');
    });

    it('does not write inside .git, nested ones included', async () => {
      await mkdir(join(fixture.projectPath, '.git'), { recursive: true });
      await mkdir(join(fixture.projectPath, 'vendor', '.git'), { recursive: true });
      await writeFile(join(fixture.projectPath, '.git', 'config'), '[core]\n');
      for (const path of ['.git/config', '.git/hooks/pre-commit', 'vendor/.git/config']) {
        expectApiError(
          await api('PUT', files('/content'), { path, content: 'x', etag: null }),
          403,
          'PATH_NOT_ALLOWED',
          'PROTECTED_PATH',
        );
      }
      expect(await readFile(join(fixture.projectPath, '.git', 'config'), 'utf8')).toBe('[core]\n');
      expect(existsSync(join(fixture.projectPath, '.git', 'hooks'))).toBe(false);
    });

    it('does not expose the portal database or secret key, even for a project that contains them', async () => {
      const created = await api('POST', '/api/v1/projects', {
        name: 'data-dir',
        path: fixture.dataDirectory,
      });
      expect(created.statusCode, created.body).toBe(201);
      const projectId = created.json().data.id as string;
      for (const name of ['app.db', 'secret.key']) {
        const response = await api(
          'GET',
          `/api/v1/projects/${projectId}/files/content?path=${name}`,
        );
        expectApiError(response, 403, 'PATH_NOT_ALLOWED');
      }
      expectApiError(
        await api('PUT', `/api/v1/projects/${projectId}/files/content`, {
          path: 'secret.key',
          content: 'x',
          etag: null,
        }),
        403,
        'PATH_NOT_ALLOWED',
      );
    });
  });

  describe('search', () => {
    beforeEach(async () => {
      await mkdir(join(fixture.projectPath, 'src'), { recursive: true });
      await mkdir(join(fixture.projectPath, 'node_modules', 'dep'), { recursive: true });
      await writeFile(
        join(fixture.projectPath, 'src', 'alpha.ts'),
        'const needle = 1;\nneedle();\n',
      );
      await writeFile(join(fixture.projectPath, 'src', 'beta.ts'), 'export const Needle = 2;\n');
      await writeFile(join(fixture.projectPath, 'node_modules', 'dep', 'needle.js'), 'needle\n');
    });

    it('finds by name and by content, case-insensitive by default, skipping node_modules', async () => {
      const byName = (await api('GET', files('/search?query=ALPHA'))).json()
        .data as FileSearchResultDto;
      expect(byName.matches.map((match) => match.path)).toEqual(['src/alpha.ts']);
      expect(byName.matches[0]?.kind).toBe('name');

      const byContent = (await api('GET', files('/search?query=needle&mode=content'))).json()
        .data as FileSearchResultDto;
      const paths = byContent.matches.map((match) => match.path);
      expect(paths).toContain('src/alpha.ts');
      expect(paths).toContain('src/beta.ts');
      expect(paths.some((path) => path.startsWith('node_modules'))).toBe(false);
      expect(byContent.matches.find((match) => match.path === 'src/alpha.ts')).toMatchObject({
        kind: 'content',
        line: 1,
        column: 7,
      });

      const sensitive = (
        await api('GET', files('/search?query=Needle&mode=content&caseSensitive=true'))
      ).json().data as FileSearchResultDto;
      expect(sensitive.matches.map((match) => match.path)).toEqual(['src/beta.ts']);

      const ignored = (
        await api('GET', files('/search?query=needle&mode=content&includeIgnored=true'))
      ).json().data as FileSearchResultDto;
      expect(ignored.matches.some((match) => match.path.startsWith('node_modules'))).toBe(true);
    });

    it('limits the number of results and says when it stopped early', async () => {
      const limited = (
        await api('GET', files('/search?query=needle&mode=content&maxResults=1'))
      ).json().data as FileSearchResultDto;
      expect(limited.matches).toHaveLength(1);
      expect(limited).toMatchObject({ truncated: true, truncatedReason: 'results' });
      expectApiError(
        await api('GET', files('/search?query=needle&maxResults=501')),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(await api('GET', files('/search')), 400, 'VALIDATION_FAILED');
      expectApiError(
        await api('GET', files('/search?query=x&mode=regex')),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('editors and outside access', () => {
    it('lists configured editors with their availability', async () => {
      const good = await createEditor('Recorder');
      await createEditor('Missing', '/definitely/not/an/editor');
      const response = await api('GET', '/api/v1/editors');
      expect(response.statusCode).toBe(200);
      const editors = response.json().data as ExternalEditorInfoDto[];
      expect(editors.find((editor) => editor.id === good)).toMatchObject({
        name: 'Recorder',
        available: true,
        unavailableReason: null,
      });
      const missing = editors.find((editor) => editor.name === 'Missing');
      expect(missing?.available).toBe(false);
      expect(missing?.unavailableReason).toEqual(expect.any(String));
    });

    it('opens a project file in the chosen editor at a line', async () => {
      const editorId = await createEditor('Recorder');
      await writeFile(join(fixture.projectPath, 'open-me.txt'), 'x\n');
      const response = await api('POST', files('/open-in-editor'), {
        path: 'open-me.txt',
        editorId,
        line: 12,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().data as FileOpenInEditorResultDto).toMatchObject({ editorId });
      const marker = join(fixture.projectPath, 'open-me.txt.opened');
      await waitUntil(() => existsSync(marker));
      expect(await readFile(marker, 'utf8')).toBe('line=12');
    });

    it('reports an unavailable editor with its reason and never uses another one', async () => {
      const working = await createEditor('Working');
      const broken = await createEditor('Broken', '/definitely/not/an/editor');
      await writeFile(join(fixture.projectPath, 'target.txt'), 'x\n');

      const details = expectApiError(
        await api('POST', files('/open-in-editor'), {
          path: 'target.txt',
          editorId: broken,
          line: 1,
        }),
        409,
        'CONFLICT',
        'EDITOR_UNAVAILABLE',
      );
      expect(details).toMatchObject({ editorId: broken, reason: 'executable_not_found' });
      const unknown = expectApiError(
        await api('POST', files('/open-in-editor'), { path: 'target.txt', editorId: 'nope' }),
        409,
        'CONFLICT',
        'EDITOR_UNAVAILABLE',
      );
      expect(unknown).toMatchObject({ editorId: 'nope', reason: 'not_configured' });

      // The working editor was available the whole time, yet it was not started as a fallback.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(existsSync(join(fixture.projectPath, 'target.txt.opened'))).toBe(false);
      expect(working).toEqual(expect.any(String));
    });

    it('only opens files inside the project unless a one-time permission was granted', async () => {
      const editorId = await createEditor('Recorder');
      const outside = join(fixture.outsidePath, 'elsewhere.txt');
      await writeFile(outside, 'x\n');
      expectApiError(
        await api('POST', files('/open-in-editor'), { path: outside, editorId }),
        403,
        'PATH_NOT_ALLOWED',
        'INVALID_PATH',
      );
      expectApiError(
        await api('POST', files('/open-in-editor'), { path: '../elsewhere.txt', editorId }),
        403,
        'PATH_NOT_ALLOWED',
      );
      expect(existsSync(`${outside}.opened`)).toBe(false);
    });

    it('grants a single-use token for one confirmed outside file, without widening the roots', async () => {
      const editorId = await createEditor('Recorder');
      const outside = join(fixture.outsidePath, 'elsewhere.txt');
      await writeFile(outside, 'x\n');

      // No confirmation, a relative path and a missing file are all refused.
      expectApiError(
        await api('POST', files('/outside-access'), { path: outside }),
        403,
        'CONFIRMATION_REQUIRED',
        'OUTSIDE_ACCESS_DENIED',
      );
      expectApiError(
        await api('POST', files('/outside-access'), { path: outside, confirm: false }),
        403,
        'CONFIRMATION_REQUIRED',
        'OUTSIDE_ACCESS_DENIED',
      );
      expectApiError(
        await api('POST', files('/outside-access'), { path: 'relative.txt', confirm: true }),
        403,
        'PATH_NOT_ALLOWED',
        'INVALID_PATH',
      );
      expectApiError(
        await api('POST', files('/outside-access'), {
          path: join(fixture.outsidePath, 'nope.txt'),
          confirm: true,
        }),
        404,
        'NOT_FOUND',
        'FILE_NOT_FOUND',
      );

      const grantResponse = await api('POST', files('/outside-access'), {
        path: outside,
        confirm: true,
      });
      expect(grantResponse.statusCode, grantResponse.body).toBe(200);
      const grant = grantResponse.json().data as FileOutsideAccessGrantDto;
      expect(grant.expiresAt).toBeGreaterThan(Date.now());

      const opened = await api('POST', files('/open-in-editor'), {
        path: outside,
        editorId,
        line: 3,
        outsideToken: grant.token,
      });
      expect(opened.statusCode, opened.body).toBe(200);
      await waitUntil(() => existsSync(`${outside}.opened`));

      // The token is spent; the same call is refused, and so is a different path.
      const again = expectApiError(
        await api('POST', files('/open-in-editor'), {
          path: outside,
          editorId,
          outsideToken: grant.token,
        }),
        403,
        'CONFIRMATION_REQUIRED',
        'OUTSIDE_ACCESS_DENIED',
      );
      expect(again.reason).toBe('used');

      // No permanent root was added: the project API still cannot reach the outside file.
      expectApiError(await api('GET', files(`/content${query(outside)}`)), 403, 'PATH_NOT_ALLOWED');
    });

    it('binds the token to the approved file', async () => {
      const editorId = await createEditor('Recorder');
      const approved = join(fixture.outsidePath, 'approved.txt');
      const other = join(fixture.outsidePath, 'other.txt');
      await writeFile(approved, 'x\n');
      await writeFile(other, 'x\n');
      const grant = (
        await api('POST', files('/outside-access'), { path: approved, confirm: true })
      ).json().data as FileOutsideAccessGrantDto;
      const details = expectApiError(
        await api('POST', files('/open-in-editor'), {
          path: other,
          editorId,
          outsideToken: grant.token,
        }),
        403,
        'CONFIRMATION_REQUIRED',
        'OUTSIDE_ACCESS_DENIED',
      );
      expect(details.reason).toBe('invalid');
      expectApiError(
        await api('POST', files('/open-in-editor'), {
          path: approved,
          editorId,
          outsideToken: 'forged-token',
        }),
        403,
        'CONFIRMATION_REQUIRED',
        'OUTSIDE_ACCESS_DENIED',
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(existsSync(`${other}.opened`)).toBe(false);
      expect(existsSync(`${approved}.opened`)).toBe(false);
    });
  });
});
