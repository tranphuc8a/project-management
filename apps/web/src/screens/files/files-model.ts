import {
  compareText,
  describeError,
  formatFileSize,
  hasMessageKey,
  translate,
  translateDynamic,
} from '../../i18n';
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
  if (value === '') return translate('files.path.empty');
  if (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\')) {
    return translate('files.path.absolute');
  }
  if (value.split(/[\\/]/).includes('..')) return translate('files.path.dotdot');
  if (value.endsWith('/')) return translate('files.path.trailingSlash');
  if (isGitPath(value)) return translate('files.path.git');
  if (value.length > 4096) return translate('files.path.tooLong');
  return null;
}

export const formatSize = formatFileSize;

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
        note: entry.name === '.git' ? translate('files.entry.readOnly') : null,
      };
    case 'file':
      return { openable: true, kind: 'file', reason: null, note: null };
    case 'symlink':
      return {
        openable: false,
        kind: 'symlink',
        reason: entry.linkEscapes
          ? translate('files.entry.symlinkEscapes')
          : translate('files.entry.symlinkNoFollow'),
        note: null,
      };
    default:
      return {
        openable: false,
        kind: 'other',
        reason: translate('files.entry.other'),
        note: null,
      };
  }
}

/** Directories first, then files, each alphabetically (stable and locale-aware). */
export function sortEntries(entries: readonly FileEntryDto[]): FileEntryDto[] {
  const rank = (entry: FileEntryDto) => (entry.kind === 'directory' ? 0 : 1);
  return [...entries].sort(
    (left, right) => rank(left) - rank(right) || compareText(left.name, right.name),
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

/** Wording of an editor "unavailable" reason; an unknown reason is shown as received. */
export function describeEditorReason(reason: string | null | undefined): string {
  if (!reason) return translate('files.editorReason.unknown');
  const key = `files.editorReason.${reason}`;
  return hasMessageKey(key) ? translateDynamic(key) : reason;
}

function describeOutsideReason(reason: string): string {
  const key = `files.outsideReason.${reason}`;
  return hasMessageKey(key) ? translateDynamic(key) : reason;
}

const FAILURE_KIND_BY_CODE: Record<string, FileFailureKind> = {
  FILE_BINARY: 'binary',
  FILE_TOO_LARGE: 'too-large',
  PAYLOAD_TOO_LARGE: 'payload',
  INVALID_PATH: 'blocked',
  PATH_NOT_ALLOWED: 'blocked',
  PROTECTED_PATH: 'blocked',
  NOT_A_REGULAR_FILE: 'blocked',
  FILE_NOT_FOUND: 'not-found',
  BACKUP_NOT_FOUND: 'not-found',
  NOT_A_DIRECTORY: 'not-directory',
  FILE_CONFLICT: 'conflict',
  EDITOR_UNAVAILABLE: 'editor-unavailable',
  OUTSIDE_ACCESS_DENIED: 'outside-denied',
};

/** Maps an API error of any files route to wording the user can act on. */
export function describeFileError(error: unknown): FileFailure {
  const code = errorDomainCode(error);
  const view = describeError(error, {
    scope: 'files',
    fallbackTitle: 'files.error.generic',
    byStatus: {
      404: { title: 'files.error.notFound.title', description: 'files.error.notFound.desc' },
    },
    params: (details) => {
      const reason = typeof details.reason === 'string' ? details.reason : null;
      return {
        reasonText: describeEditorReason(reason),
        lead: reason
          ? translate('files.outsideLead', { reason: describeOutsideReason(reason) })
          : '',
      };
    },
  });
  const known = code !== undefined ? FAILURE_KIND_BY_CODE[code] : undefined;
  const notFound = error instanceof ApiClientError && error.status === 404;
  return {
    kind: known ?? (notFound ? 'not-found' : 'other'),
    title: view.title,
    description: view.description,
  };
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
  return {
    title: translateDynamic(`files.conflict.${kind}.title`),
    description: translateDynamic(`files.conflict.${kind}.desc`),
  };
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
  const found = translate('files.search.found', {
    n: result.matches.length,
    scanned: result.scannedFiles,
  });
  if (!result.truncated) return `${found}.`;
  return result.truncatedReason === 'timeout'
    ? `${found}. ${translate('files.search.timeout')}`
    : `${found}. ${translate('files.search.capped', { max: maxResults })}`;
}

// --- Backups --------------------------------------------------------------------------------

export function describeBackupReason(reason: FileBackupDto['reason']): string {
  return translate(
    reason === 'restore' ? 'files.backup.reason.restore' : 'files.backup.reason.overwrite',
  );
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
    ? translate('files.editorStatus.ready')
    : translate('files.editorStatus.unavailable', {
        reason: describeEditorReason(editor.unavailableReason),
      });
}
