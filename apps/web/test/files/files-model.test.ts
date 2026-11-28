import { describe, expect, it } from 'vitest';
import type { ExternalEditorInfoDto, FileEntryDto, FileSearchResultDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  baseName,
  breadcrumbs,
  conflictFromError,
  conflictKind,
  describeConflict,
  describeFileError,
  describeSearch,
  editorStatusText,
  entryAccess,
  formatSize,
  isDirty,
  isGitPath,
  joinPath,
  lineCount,
  lineDiffSummary,
  lineNumbers,
  lineRange,
  overwriteEtag,
  parentPath,
  pickEditor,
  shortEtag,
  sortEntries,
  validateNewFilePath,
} from '../../src/screens/files/files-model';

const error = (status: number, code: string, errorCode: string, details: object = {}) =>
  new ApiClientError(status, code as never, 'raw message', { errorCode, ...details });

const entry = (overrides: Partial<FileEntryDto> & { name: string }): FileEntryDto => ({
  path: overrides.name,
  kind: 'file',
  size: 1,
  mtimeMs: 1,
  linkTarget: null,
  linkEscapes: false,
  ...overrides,
});

describe('paths', () => {
  it('joins, splits and names project-relative paths', () => {
    expect(joinPath('', 'a')).toBe('a');
    expect(joinPath('a/b', 'c.ts')).toBe('a/b/c.ts');
    expect(parentPath('a/b/c.ts')).toBe('a/b');
    expect(parentPath('c.ts')).toBe('');
    expect(baseName('a/b/c.ts')).toBe('c.ts');
    expect(breadcrumbs('a/b', 'proj')).toEqual([
      { name: 'proj', path: '' },
      { name: 'a', path: 'a' },
      { name: 'b', path: 'a/b' },
    ]);
    expect(breadcrumbs('', 'proj')).toEqual([{ name: 'proj', path: '' }]);
  });

  it('recognises .git segments', () => {
    expect(isGitPath('.git/config')).toBe(true);
    expect(isGitPath('sub/.git/HEAD')).toBe(true);
    expect(isGitPath('.gitignore')).toBe(false);
    expect(isGitPath('src/.github/x')).toBe(false);
  });

  it('pre-checks a new file path (the server stays the authority)', () => {
    expect(validateNewFilePath('')).toContain('Nhập');
    expect(validateNewFilePath('/etc/passwd')).toContain('tương đối');
    expect(validateNewFilePath('C:\\x\\y')).toContain('tương đối');
    expect(validateNewFilePath('a/../b')).toContain('..');
    expect(validateNewFilePath('a/')).toContain('tên file');
    expect(validateNewFilePath('.git/hooks/x')).toContain('.git');
    expect(validateNewFilePath('src/new.ts')).toBeNull();
  });

  it('formats sizes', () => {
    expect(formatSize(12)).toBe('12 B');
    expect(formatSize(2048)).toBe('2 KiB');
    expect(formatSize(3 * 1024 * 1024)).toBe('3 MiB');
    expect(formatSize(null)).toBe('—');
  });
});

describe('entryAccess / sortEntries', () => {
  it('opens files and folders, flags .git read-only', () => {
    expect(entryAccess(entry({ name: 'a.ts' }))).toMatchObject({ openable: true, kind: 'file' });
    expect(entryAccess(entry({ name: 'src', kind: 'directory' }))).toMatchObject({
      openable: true,
      note: null,
    });
    expect(entryAccess(entry({ name: '.git', kind: 'directory' })).note).toBe('chỉ đọc');
  });

  it('blocks symlinks (escaping ones say so) and special files with a reason', () => {
    const escaping = entryAccess(
      entry({ name: 'l', kind: 'symlink', linkEscapes: true, linkTarget: '/etc' }),
    );
    expect(escaping.openable).toBe(false);
    expect(escaping.reason).toContain('ngoài project');
    const inside = entryAccess(entry({ name: 'l2', kind: 'symlink' }));
    expect(inside.openable).toBe(false);
    expect(inside.reason).toContain('không đi theo symlink');
    expect(entryAccess(entry({ name: 'sock', kind: 'other' })).reason).toContain(
      'Không phải file thường',
    );
  });

  it('lists folders before files, alphabetically', () => {
    const sorted = sortEntries([
      entry({ name: 'b.txt' }),
      entry({ name: 'z', kind: 'directory' }),
      entry({ name: 'a.txt' }),
      entry({ name: 'a', kind: 'directory' }),
    ]).map((item) => item.name);
    expect(sorted).toEqual(['a', 'z', 'a.txt', 'b.txt']);
  });
});

describe('describeFileError', () => {
  it('binary and oversized files say why and point to the external editor', () => {
    const binary = describeFileError(error(422, 'VALIDATION_FAILED', 'FILE_BINARY'));
    expect(binary.kind).toBe('binary');
    expect(binary.description).toContain('editor ngoài');
    const large = describeFileError(error(413, 'VALIDATION_FAILED', 'FILE_TOO_LARGE'));
    expect(large.kind).toBe('too-large');
    expect(large.description).toContain('2 MiB');
  });

  it('blocked paths (traversal, escaping symlink, protected) are all "blocked"', () => {
    for (const code of [
      'INVALID_PATH',
      'PATH_NOT_ALLOWED',
      'PROTECTED_PATH',
      'NOT_A_REGULAR_FILE',
    ]) {
      expect(describeFileError(error(403, 'PATH_NOT_ALLOWED', code)).kind).toBe('blocked');
    }
    expect(
      describeFileError(error(403, 'PATH_NOT_ALLOWED', 'PROTECTED_PATH')).description,
    ).toContain('.git');
  });

  it('missing, conflict and directory errors', () => {
    expect(describeFileError(error(404, 'NOT_FOUND', 'FILE_NOT_FOUND')).kind).toBe('not-found');
    expect(describeFileError(error(404, 'NOT_FOUND', 'BACKUP_NOT_FOUND')).title).toContain(
      'Bản sao',
    );
    expect(describeFileError(error(422, 'VALIDATION_FAILED', 'NOT_A_DIRECTORY')).kind).toBe(
      'not-directory',
    );
    expect(describeFileError(error(409, 'CONFLICT', 'FILE_CONFLICT')).kind).toBe('conflict');
    expect(describeFileError(error(413, 'VALIDATION_FAILED', 'PAYLOAD_TOO_LARGE')).kind).toBe(
      'payload',
    );
  });

  it('an unavailable editor names the reason and promises no substitute', () => {
    const failure = describeFileError(
      error(409, 'CONFLICT', 'EDITOR_UNAVAILABLE', {
        reason: 'executable_not_found',
        editorId: 'e',
      }),
    );
    expect(failure.kind).toBe('editor-unavailable');
    expect(failure.description).toContain('Không tìm thấy chương trình');
    expect(failure.description).toContain('không tự chuyển sang editor khác');
  });

  it('outside-access denials explain the reason', () => {
    const used = describeFileError(
      error(403, 'CONFIRMATION_REQUIRED', 'OUTSIDE_ACCESS_DENIED', { reason: 'used' }),
    );
    expect(used.kind).toBe('outside-denied');
    expect(used.description).toContain('đã được dùng');
    expect(
      describeFileError(
        error(403, 'CONFIRMATION_REQUIRED', 'OUTSIDE_ACCESS_DENIED', { reason: 'expired' }),
      ).description,
    ).toContain('hết hạn');
  });

  it('falls back to the labelled server message', () => {
    expect(describeFileError(new Error('boom'))).toMatchObject({
      kind: 'other',
      description: 'Nội dung từ máy chủ: boom',
    });
    expect(describeFileError(new ApiClientError(404, 'NOT_FOUND', 'x')).kind).toBe('not-found');
  });
});

describe('etag conflicts', () => {
  const conflict = error(409, 'CONFLICT', 'FILE_CONFLICT', {
    path: 'a.ts',
    currentEtag: 'etag-new-123456789',
    currentMtimeMs: 99,
  });

  it('reads the version now on disk from a 409', () => {
    expect(conflictFromError(conflict)).toEqual({
      path: 'a.ts',
      currentEtag: 'etag-new-123456789',
      currentMtimeMs: 99,
    });
  });

  it('a file that no longer exists has null etag and mtime', () => {
    const gone = error(409, 'CONFLICT', 'FILE_CONFLICT', {
      path: 'a.ts',
      currentEtag: null,
      currentMtimeMs: null,
    });
    expect(conflictFromError(gone)).toEqual({
      path: 'a.ts',
      currentEtag: null,
      currentMtimeMs: null,
    });
  });

  it('ignores other errors, including other 409s', () => {
    expect(conflictFromError(error(409, 'CONFLICT', 'EDITOR_UNAVAILABLE'))).toBeNull();
    expect(conflictFromError(error(404, 'NOT_FOUND', 'FILE_NOT_FOUND'))).toBeNull();
    expect(conflictFromError(new Error('x'))).toBeNull();
  });

  it('tells changed, deleted and already-exists apart', () => {
    const info = { path: 'a', currentEtag: 'e2', currentMtimeMs: 1 };
    expect(conflictKind(info, 'e1')).toBe('changed');
    expect(conflictKind(info, null)).toBe('exists');
    expect(conflictKind({ ...info, currentEtag: null }, 'e1')).toBe('deleted');
    expect(describeConflict('deleted').description).toContain('tạo lại');
    expect(describeConflict('exists').title).toBe('File đã tồn tại');
    expect(describeConflict('changed').description).toContain('Chưa ghi gì');
  });

  it('overwrite keeps the write version-checked against the disk etag', () => {
    expect(overwriteEtag({ path: 'a', currentEtag: 'e2', currentMtimeMs: 1 })).toBe('e2');
    expect(overwriteEtag({ path: 'a', currentEtag: null, currentMtimeMs: null })).toBeNull();
    expect(shortEtag('abcdefghijklmnop')).toBe('abcdefghijkl…');
    expect(shortEtag(null)).toBe('—');
  });
});

describe('lines and diffs', () => {
  it('counts lines and builds a gutter', () => {
    expect(lineCount('')).toBe(1);
    expect(lineCount('a\nb\nc')).toBe(3);
    expect(lineCount('a\n')).toBe(2);
    expect(lineNumbers('a\nb\nc')).toBe('1\n2\n3');
    expect(isDirty('a', 'a')).toBe(false);
    expect(isDirty('a', 'b')).toBe(true);
  });

  it('summarises how much differs and where it starts', () => {
    expect(lineDiffSummary('a\nb', 'a\nb')).toEqual({
      same: true,
      removed: 0,
      added: 0,
      firstChangedLine: null,
    });
    expect(lineDiffSummary('a\nb\nc', 'a\nX\nY\nc')).toEqual({
      same: false,
      removed: 1,
      added: 2,
      firstChangedLine: 2,
    });
    expect(lineDiffSummary('', 'new')).toMatchObject({ removed: 0, added: 1, firstChangedLine: 1 });
    expect(lineDiffSummary('a\r\nb', 'a\nb').same).toBe(false);
  });

  it('finds the selection range of a line, clamped', () => {
    const text = 'one\ntwo\nthree';
    expect(lineRange(text, 1)).toEqual({ start: 0, end: 3 });
    expect(lineRange(text, 2)).toEqual({ start: 4, end: 7 });
    expect(lineRange(text, 3)).toEqual({ start: 8, end: 13 });
    expect(lineRange(text, 99)).toEqual({ start: 8, end: 13 });
    expect(lineRange(text, 0)).toEqual({ start: 0, end: 3 });
  });
});

describe('search summary', () => {
  const result = (overrides: Partial<FileSearchResultDto>): FileSearchResultDto => ({
    query: 'x',
    mode: 'name',
    matches: [],
    truncated: false,
    truncatedReason: null,
    scannedFiles: 10,
    ...overrides,
  });

  it('states limits and timeouts honestly', () => {
    expect(describeSearch(result({}), 100)).toBe('0 kết quả, đã quét 10 file.');
    expect(describeSearch(result({ truncated: true, truncatedReason: 'results' }), 100)).toContain(
      'tối đa 100 kết quả',
    );
    expect(describeSearch(result({ truncated: true, truncatedReason: 'timeout' }), 100)).toContain(
      'hết thời gian',
    );
  });
});

describe('editors', () => {
  const editors: ExternalEditorInfoDto[] = [
    { id: 'a', name: 'A', available: false, unavailableReason: 'executable_not_found' },
    { id: 'b', name: 'B', available: true, unavailableReason: null },
    { id: 'c', name: 'C', available: true, unavailableReason: null },
  ];

  it('preselects a usable editor and never substitutes for a chosen unusable one', () => {
    expect(pickEditor(editors, null)).toBe('b');
    expect(pickEditor(editors, 'c')).toBe('c');
    expect(pickEditor(editors, 'a')).toBe('b');
    expect(pickEditor([editors[0] as ExternalEditorInfoDto], null)).toBeNull();
    expect(pickEditor([], 'b')).toBeNull();
  });

  it('shows the status, with the reason when unavailable', () => {
    expect(editorStatusText(editors[1] as ExternalEditorInfoDto)).toBe('Sẵn sàng');
    expect(editorStatusText(editors[0] as ExternalEditorInfoDto)).toBe(
      'Không khả dụng: Không tìm thấy chương trình của editor trên máy.',
    );
  });
});
