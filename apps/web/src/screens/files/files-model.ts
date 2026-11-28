import type {
  ExternalEditorInfoDto,
  FileBackupDto,
  FileEntryDto,
  FileSearchResultDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';

// Pure logic of the file screen (docs/18 Files): paths, errors, etag conflicts, line numbers,
// search summaries and editor availability. Components stay thin and these stay testable.

// --- Paths ----------------------------------------------------------------------------------

export function joinPath(directory: string, name: string): string {
  return directory === '' ? name : `${directory}/${name}`;
}

export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

export function baseName(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? path : path.slice(index + 1);
}

export type Crumb = { name: string; path: string };

/** `a/b` -> root, `a`, `a/b`. The root crumb is the project itself. */
export function breadcrumbs(path: string, rootName: string): Crumb[] {
  const crumbs: Crumb[] = [{ name: rootName, path: '' }];
  let current = '';
  for (const part of path.split('/').filter(Boolean)) {
    current = joinPath(current, part);
    crumbs.push({ name: part, path: current });
  }
  return crumbs;
}

/** True when a `.git` segment is part of the path (such paths are read-only). */
export function isGitPath(path: string): boolean {
  return path.split('/').includes('.git');
}

/**
 * Light client-side check of a path typed for a new file; the server stays the authority.
 * Returns a Vietnamese reason, or null when the path looks acceptable.
 */
export function validateNewFilePath(path: string): string | null {
  const value = path.trim();
  if (value === '') return 'Nhập đường dẫn file mới, tính từ gốc project.';
  if (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\')) {
    return 'Dùng đường dẫn tương đối trong project, không dùng đường dẫn tuyệt đối.';
  }
  if (value.split(/[\\/]/).includes('..')) return 'Đường dẫn không được chứa “..”.';
  if (value.endsWith('/')) return 'Đường dẫn phải kết thúc bằng tên file.';
  if (isGitPath(value)) return 'Không tạo file trong .git (chỉ đọc).';
  if (value.length > 4096) return 'Đường dẫn quá dài.';
  return null;
}

export function formatSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KiB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MiB`;
}

// --- Directory entries ----------------------------------------------------------------------

export type EntryAccess = {
  openable: boolean;
  kind: 'directory' | 'file' | 'symlink' | 'other';
  /** Why the entry cannot be opened; null when it can. */
  reason: string | null;
  /** Extra note shown beside an openable entry (for example read-only `.git`). */
  note: string | null;
};

export function entryAccess(entry: FileEntryDto): EntryAccess {
  switch (entry.kind) {
    case 'directory':
      return {
        openable: true,
        kind: 'directory',
        reason: null,
        note: entry.name === '.git' ? 'chỉ đọc' : null,
      };
    case 'file':
      return { openable: true, kind: 'file', reason: null, note: null };
    case 'symlink':
      return {
        openable: false,
        kind: 'symlink',
        reason: entry.linkEscapes
          ? 'Symlink trỏ ra ngoài project nên bị chặn.'
          : 'Portal không đi theo symlink; mở file đích bằng đường dẫn thật của nó.',
        note: null,
      };
    default:
      return {
        openable: false,
        kind: 'other',
        reason: 'Không phải file thường (thiết bị, socket…) nên không mở được.',
        note: null,
      };
  }
}

/** Directories first, then files, each alphabetically (stable and locale-aware). */
export function sortEntries(entries: readonly FileEntryDto[]): FileEntryDto[] {
  const rank = (entry: FileEntryDto) => (entry.kind === 'directory' ? 0 : 1);
  return [...entries].sort(
    (left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name, 'vi'),
  );
}

// --- Errors ---------------------------------------------------------------------------------

export function errorDomainCode(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError)) return undefined;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : undefined;
}

export type FileFailureKind =
  | 'binary'
  | 'too-large'
  | 'blocked'
  | 'not-found'
  | 'not-directory'
  | 'conflict'
  | 'editor-unavailable'
  | 'outside-denied'
  | 'payload'
  | 'other';

export type FileFailure = { kind: FileFailureKind; title: string; description: string };

export const EDITOR_REASON_TEXT: Record<string, string> = {
  not_configured: 'Editor chưa được cấu hình.',
  disabled: 'Editor đang bị tắt.',
  invalid_definition: 'Định nghĩa editor không hợp lệ.',
  executable_not_found: 'Không tìm thấy chương trình của editor trên máy.',
  executable_not_runnable: 'Chương trình của editor không chạy được.',
  spawn_failed: 'Không khởi chạy được editor.',
  not_a_file: 'Đường dẫn chương trình của editor không phải file.',
};

export function describeEditorReason(reason: string | null | undefined): string {
  if (!reason) return 'Không rõ lý do.';
  return EDITOR_REASON_TEXT[reason] ?? reason;
}

const OUTSIDE_REASON_TEXT: Record<string, string> = {
  missing: 'chưa cấp quyền cho file này',
  invalid: 'quyền không khớp file này',
  expired: 'quyền đã hết hạn (chỉ hiệu lực khoảng 1 phút)',
  used: 'quyền đã được dùng (chỉ dùng được một lần)',
};

/** Maps an API error of any files route to wording the user can act on. */
export function describeFileError(error: unknown): FileFailure {
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const details = error instanceof ApiClientError ? error.details : undefined;
  switch (errorDomainCode(error)) {
    case 'FILE_BINARY':
      return {
        kind: 'binary',
        title: 'File nhị phân hoặc không phải UTF-8',
        description:
          'Portal chỉ xem và sửa file văn bản UTF-8. Mở file này bằng editor ngoài nếu cần.',
      };
    case 'FILE_TOO_LARGE':
      return {
        kind: 'too-large',
        title: 'File quá lớn để mở trong portal',
        description: 'Giới hạn là 2 MiB. Mở file bằng editor ngoài.',
      };
    case 'PAYLOAD_TOO_LARGE':
      return {
        kind: 'payload',
        title: 'Nội dung quá lớn để lưu',
        description: 'Nội dung vượt giới hạn 2 MiB của portal; chưa ghi gì.',
      };
    case 'INVALID_PATH':
      return {
        kind: 'blocked',
        title: 'Đường dẫn không hợp lệ',
        description:
          'Đường dẫn phải tương đối trong project: không tuyệt đối, không chứa “..”, không có ký tự lạ.',
      };
    case 'PATH_NOT_ALLOWED':
      return {
        kind: 'blocked',
        title: 'Đường dẫn bị chặn',
        description:
          'Đường dẫn nằm ngoài project, đi qua symlink thoát project hoặc là dữ liệu được bảo vệ của portal.',
      };
    case 'PROTECTED_PATH':
      return {
        kind: 'blocked',
        title: 'Đường dẫn được bảo vệ',
        description: 'Thư mục .git chỉ đọc, và dữ liệu nội bộ của portal không được sửa qua đây.',
      };
    case 'NOT_A_REGULAR_FILE':
      return {
        kind: 'blocked',
        title: 'Không phải file thường',
        description: 'Thiết bị, socket và loại đặc biệt khác không mở được.',
      };
    case 'FILE_NOT_FOUND':
      return {
        kind: 'not-found',
        title: 'Không tìm thấy file hoặc thư mục',
        description: 'Nó đã bị xóa hoặc đổi tên. Làm mới danh sách thư mục.',
      };
    case 'BACKUP_NOT_FOUND':
      return {
        kind: 'not-found',
        title: 'Bản sao phục hồi không còn',
        description: 'Bản sao này đã bị dọn. Làm mới danh sách bản sao.',
      };
    case 'NOT_A_DIRECTORY':
      return {
        kind: 'not-directory',
        title: 'Đây không phải thư mục',
        description: 'Mục này là file; mở nó trong trình sửa.',
      };
    case 'FILE_CONFLICT':
      return {
        kind: 'conflict',
        title: 'File đã đổi trên đĩa',
        description: 'Chưa ghi gì. Xem bản trên đĩa rồi quyết định tải lại hoặc ghi đè.',
      };
    case 'EDITOR_UNAVAILABLE': {
      const reason = typeof details?.reason === 'string' ? details.reason : null;
      return {
        kind: 'editor-unavailable',
        title: 'Editor này không khả dụng',
        description: `${describeEditorReason(reason)} Portal không tự chuyển sang editor khác; chọn editor khác hoặc sửa cấu hình editor.`,
      };
    }
    case 'OUTSIDE_ACCESS_DENIED': {
      const reason = typeof details?.reason === 'string' ? details.reason : null;
      return {
        kind: 'outside-denied',
        title: 'Không được phép mở file ngoài project',
        description: `${reason ? `Lý do: ${OUTSIDE_REASON_TEXT[reason] ?? reason}. ` : ''}Hãy xác nhận và cấp quyền lại cho đúng file đó.`,
      };
    }
    default:
      if (error instanceof ApiClientError && error.status === 404) {
        return {
          kind: 'not-found',
          title: 'Không tìm thấy',
          description: 'Project hoặc đường dẫn không còn tồn tại.',
        };
      }
      return { kind: 'other', title: 'Thao tác với file thất bại', description: message };
  }
}

// --- Etag conflicts -------------------------------------------------------------------------

export type ConflictInfo = {
  path: string;
  /** Etag of the version now on disk; null when the file no longer exists. */
  currentEtag: string | null;
  currentMtimeMs: number | null;
};

/** The `FILE_CONFLICT` details of a 409, or null when the error is something else. */
export function conflictFromError(error: unknown): ConflictInfo | null {
  if (!(error instanceof ApiClientError) || error.status !== 409) return null;
  if (errorDomainCode(error) !== 'FILE_CONFLICT') return null;
  const details = error.details ?? {};
  return {
    path: typeof details.path === 'string' ? details.path : '',
    currentEtag: typeof details.currentEtag === 'string' ? details.currentEtag : null,
    currentMtimeMs: typeof details.currentMtimeMs === 'number' ? details.currentMtimeMs : null,
  };
}

export type ConflictKind = 'changed' | 'deleted' | 'exists';

/**
 * What the conflict means for the user: the file changed under them, it is gone, or they tried to
 * create a file that already exists (`baseEtag === null`).
 */
export function conflictKind(conflict: ConflictInfo, baseEtag: string | null): ConflictKind {
  if (conflict.currentEtag === null) return 'deleted';
  return baseEtag === null ? 'exists' : 'changed';
}

export function describeConflict(kind: ConflictKind): { title: string; description: string } {
  switch (kind) {
    case 'deleted':
      return {
        title: 'File đã bị xóa trên đĩa',
        description:
          'File không còn nữa kể từ khi bạn mở. Chưa ghi gì. Bạn có thể tạo lại file với nội dung của mình hoặc bỏ thay đổi.',
      };
    case 'exists':
      return {
        title: 'File đã tồn tại',
        description:
          'Đã có file ở đường dẫn này (do người khác hoặc công cụ khác tạo). Chưa ghi gì. Xem bản có sẵn rồi quyết định.',
      };
    default:
      return {
        title: 'File đã đổi trên đĩa',
        description:
          'Có người hoặc công cụ khác đã sửa file kể từ khi bạn mở. Chưa ghi gì. Xem bản trên đĩa rồi quyết định.',
      };
  }
}

/**
 * Etag to send when the user chooses to overwrite: the one currently on disk (so the write is
 * still version-checked) or `null` to re-create a file that vanished.
 */
export function overwriteEtag(conflict: ConflictInfo): string | null {
  return conflict.currentEtag;
}

export function shortEtag(etag: string | null): string {
  if (!etag) return '—';
  return etag.length > 12 ? `${etag.slice(0, 12)}…` : etag;
}

// --- Text, lines, diffs ---------------------------------------------------------------------

export function splitLines(text: string): string[] {
  return text === '' ? [] : text.replace(/\r\n/g, '\n').split('\n');
}

export function lineCount(text: string): number {
  return Math.max(1, text.split('\n').length);
}

/** Gutter text "1\n2\n…" for `lineCount(text)` lines. */
export function lineNumbers(text: string): string {
  const total = lineCount(text);
  const rows: string[] = [];
  for (let line = 1; line <= total; line += 1) rows.push(String(line));
  return rows.join('\n');
}

export function isDirty(baseline: string, draft: string): boolean {
  return baseline !== draft;
}

export type DiffSummary = {
  same: boolean;
  removed: number;
  added: number;
  firstChangedLine: number | null;
};

/**
 * Cheap line diff for the conflict view: trims the common head and tail and counts what is left
 * on each side. Not a patch, just "how much differs" and "where it starts".
 */
export function lineDiffSummary(mine: string, theirs: string): DiffSummary {
  if (mine === theirs) return { same: true, removed: 0, added: 0, firstChangedLine: null };
  const a = splitLines(mine);
  const b = splitLines(theirs);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail += 1;
  }
  return {
    same: false,
    removed: a.length - head - tail,
    added: b.length - head - tail,
    firstChangedLine: head + 1,
  };
}

/** Selection offsets of line `line` (1-based) so a textarea can highlight it. */
export function lineRange(text: string, line: number): { start: number; end: number } {
  const lines = text.split('\n');
  const index = Math.min(Math.max(1, line), lines.length) - 1;
  let start = 0;
  for (let i = 0; i < index; i += 1) start += (lines[i] as string).length + 1;
  return { start, end: start + (lines[index] as string).length };
}

// --- Search ---------------------------------------------------------------------------------

export function describeSearch(result: FileSearchResultDto, maxResults: number): string {
  const found = `${result.matches.length} kết quả, đã quét ${result.scannedFiles} file`;
  if (!result.truncated) return `${found}.`;
  return result.truncatedReason === 'timeout'
    ? `${found}. Tìm kiếm dừng vì hết thời gian nên có thể còn kết quả khác; thu hẹp thư mục hoặc từ khóa.`
    : `${found}. Chỉ hiện tối đa ${maxResults} kết quả đầu; thu hẹp từ khóa để thấy phần còn lại.`;
}

// --- Backups --------------------------------------------------------------------------------

export function describeBackupReason(reason: FileBackupDto['reason']): string {
  return reason === 'restore' ? 'Trước khi khôi phục' : 'Trước khi ghi đè';
}

// --- Editors --------------------------------------------------------------------------------

export function usableEditors(editors: readonly ExternalEditorInfoDto[]): ExternalEditorInfoDto[] {
  return editors.filter((editor) => editor.available);
}

/**
 * The editor to preselect: the previous choice while it is still usable, otherwise the first
 * usable one. Unavailable editors are never substituted for a chosen one.
 */
export function pickEditor(
  editors: readonly ExternalEditorInfoDto[],
  current: string | null,
): string | null {
  const usable = usableEditors(editors);
  if (current && usable.some((editor) => editor.id === current)) return current;
  return usable[0]?.id ?? null;
}

export function editorStatusText(editor: ExternalEditorInfoDto): string {
  return editor.available
    ? 'Sẵn sàng'
    : `Không khả dụng: ${describeEditorReason(editor.unavailableReason)}`;
}
