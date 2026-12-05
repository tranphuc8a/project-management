import { describeError, errorDetailsOf, formatDateTime, labelTable, translate } from '../../i18n';
import type {
  GitBranchStatus,
  GitChangeKind,
  GitOperationDescription,
  GitOperationId,
  GitStatus,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';

// Pure logic of the Repositories screen (diff parsing, status grouping, commit rules, the
// destructive-operation confirmation protocol, error mapping), kept apart for unit tests.

// --- Diff -----------------------------------------------------------------------------------

export type DiffLineKind = 'add' | 'del' | 'context' | 'hunk' | 'note';

export type DiffLine = {
  kind: DiffLineKind;
  oldNo: number | null;
  newNo: number | null;
  /** Content without the leading +, - or space. */
  text: string;
};

export type ParsedDiffFile = {
  path: string;
  oldPath: string | null;
  binary: boolean;
  additions: number;
  deletions: number;
  lines: DiffLine[];
};

/** Rows shown at once; the rest is behind "Hiển thị thêm" so a huge diff never freezes the page. */
export const DIFF_ROW_LIMIT = 1500;

function pathFromGitHeader(header: string): { oldPath: string; path: string } {
  // "diff --git a/x b/y": paths with spaces are ambiguous, so split at the " b/" that mirrors "a/".
  const body = header.slice('diff --git '.length);
  const half = Math.floor((body.length - 1) / 2);
  const left = body.slice(0, half);
  const right = body.slice(half + 1);
  if (left.startsWith('a/') && right.startsWith('b/')) {
    return { oldPath: left.slice(2), path: right.slice(2) };
  }
  const match = /^a\/(.+) b\/(.+)$/.exec(body);
  return match
    ? { oldPath: match[1] as string, path: match[2] as string }
    : { oldPath: body, path: body };
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/** Turns a unified diff into per-file display rows with old/new line numbers. */
export function parseUnifiedDiff(patch: string): ParsedDiffFile[] {
  const files: ParsedDiffFile[] = [];
  let file: ParsedDiffFile | null = null;
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;

  const ensureFile = (): ParsedDiffFile => {
    if (!file) {
      file = { path: '', oldPath: null, binary: false, additions: 0, deletions: 0, lines: [] };
      files.push(file);
    }
    return file;
  };

  const text = patch.endsWith('\n') ? patch.slice(0, -1) : patch;
  if (text === '') return files;
  for (const line of text.split('\n')) {
    // "\ No newline at end of file" follows the last line of a hunk, after its counts reached 0.
    if (line.startsWith('\\ ') && file && (file as ParsedDiffFile).lines.length > 0) {
      (file as ParsedDiffFile).lines.push({
        kind: 'note',
        oldNo: null,
        newNo: null,
        text: line.slice(2),
      });
      continue;
    }
    const inHunk = file !== null && (oldLeft > 0 || newLeft > 0);
    if (inHunk && file) {
      const current: ParsedDiffFile = file;
      if (line.startsWith('+')) {
        current.lines.push({ kind: 'add', oldNo: null, newNo, text: line.slice(1) });
        current.additions += 1;
        newNo += 1;
        newLeft -= 1;
        continue;
      }
      if (line.startsWith('-')) {
        current.lines.push({ kind: 'del', oldNo, newNo: null, text: line.slice(1) });
        current.deletions += 1;
        oldNo += 1;
        oldLeft -= 1;
        continue;
      }
      if (line.startsWith('\\')) {
        current.lines.push({ kind: 'note', oldNo: null, newNo: null, text: line.slice(2) });
        continue;
      }
      if (line.startsWith(' ') || line === '') {
        current.lines.push({ kind: 'context', oldNo, newNo, text: line.slice(1) });
        oldNo += 1;
        newNo += 1;
        oldLeft -= 1;
        newLeft -= 1;
        continue;
      }
    }
    if (line.startsWith('diff --git ')) {
      const { oldPath, path } = pathFromGitHeader(line);
      file = {
        path,
        oldPath: oldPath !== path ? oldPath : null,
        binary: false,
        additions: 0,
        deletions: 0,
        lines: [],
      };
      files.push(file);
      oldLeft = 0;
      newLeft = 0;
      continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk) {
      const target = ensureFile();
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[3]);
      oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);
      target.lines.push({ kind: 'hunk', oldNo: null, newNo: null, text: line });
      continue;
    }
    if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      ensureFile().binary = true;
      continue;
    }
    if (line.startsWith('rename from ') && file) {
      (file as ParsedDiffFile).oldPath = line.slice('rename from '.length);
      continue;
    }
    // index, ---, +++, mode and similarity lines: the file header already says what they would.
  }
  return files;
}

export function limitDiffRows<T>(rows: readonly T[], limit = DIFF_ROW_LIMIT) {
  return { rows: rows.slice(0, limit), hidden: Math.max(0, rows.length - limit) };
}

export const diffSymbols: Record<DiffLineKind, string> = {
  add: '+',
  del: '-',
  context: ' ',
  hunk: '@@',
  note: '\\',
};

/** Spoken prefix for a diff row: colour alone never carries the meaning. */
export const diffSpoken: Record<DiffLineKind, string> = Object.defineProperty(
  labelTable({
    add: 'git.diff.spoken.add',
    del: 'git.diff.spoken.del',
    hunk: 'git.diff.spoken.hunk',
    note: 'git.diff.spoken.note',
  }),
  'context',
  { enumerable: true, value: '' },
) as Record<DiffLineKind, string>;

// --- Status ---------------------------------------------------------------------------------

export type ChangeArea = 'conflict' | 'staged' | 'unstaged' | 'untracked';
export type ChangeKindLabel = GitChangeKind | 'untracked' | 'conflict';

export type ChangeEntry = {
  area: ChangeArea;
  path: string;
  originalPath?: string;
  kind: ChangeKindLabel;
  /** Porcelain code of a conflict, for example `UU`. */
  code?: string;
};

export const changeKindLabels = labelTable<ChangeKindLabel>({
  added: 'git.kind.added',
  modified: 'git.kind.modified',
  deleted: 'git.kind.deleted',
  renamed: 'git.kind.renamed',
  copied: 'git.kind.copied',
  typechange: 'git.kind.typechange',
  untracked: 'git.kind.untracked',
  conflict: 'git.kind.conflict',
});

export const changeKindLetters: Record<ChangeKindLabel, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typechange: 'T',
  untracked: 'U',
  conflict: '!',
};

export const areaTitles = labelTable<ChangeArea>({
  conflict: 'git.area.conflict',
  staged: 'git.area.staged',
  unstaged: 'git.area.unstaged',
  untracked: 'git.area.untracked',
});

export type GroupedStatus = Record<ChangeArea, ChangeEntry[]> & { total: number };

export function groupStatus(status: GitStatus): GroupedStatus {
  const withOriginal = (entry: { path: string; originalPath?: string | undefined }) =>
    entry.originalPath ? { originalPath: entry.originalPath } : {};
  const conflict: ChangeEntry[] = status.conflicts.map((item) => ({
    area: 'conflict',
    path: item.path,
    kind: 'conflict',
    code: item.code,
  }));
  const staged: ChangeEntry[] = status.staged.map((item) => ({
    area: 'staged',
    path: item.path,
    kind: item.kind,
    ...withOriginal(item),
  }));
  const unstaged: ChangeEntry[] = status.unstaged.map((item) => ({
    area: 'unstaged',
    path: item.path,
    kind: item.kind,
    ...withOriginal(item),
  }));
  const untracked: ChangeEntry[] = status.untracked.map((path) => ({
    area: 'untracked',
    path,
    kind: 'untracked',
  }));
  return {
    conflict,
    staged,
    unstaged,
    untracked,
    total: conflict.length + staged.length + unstaged.length + untracked.length,
  };
}

export function entryKey(entry: Pick<ChangeEntry, 'area' | 'path'>): string {
  return `${entry.area}:${entry.path}`;
}

/** Paths "Stage tất cả" sends: every unstaged and untracked file (conflicts need manual work). */
export function pathsToStage(grouped: GroupedStatus): string[] {
  return [...grouped.unstaged, ...grouped.untracked].map((entry) => entry.path);
}

export function pathsToUnstage(grouped: GroupedStatus): string[] {
  return grouped.staged.map((entry) => entry.path);
}

/** The diff an entry opens: staged files against HEAD, everything else against the index. */
export function diffTargetFor(entry: ChangeEntry): { path: string; staged: boolean } {
  return { path: entry.path, staged: entry.area === 'staged' };
}

export function describeBranch(branch: GitBranchStatus): string {
  if (branch.detached || branch.name === null) {
    return branch.oid
      ? translate('git.branch.detachedAt', { sha: branch.oid.slice(0, 7) })
      : translate('git.branch.detached');
  }
  return branch.name;
}

export function syncText(branch: GitBranchStatus): string {
  if (branch.detached) return translate('git.sync.detached');
  const { upstream, ahead, behind } = branch;
  if (!upstream) return translate('git.sync.noUpstream');
  if (ahead === 0 && behind === 0) return translate('git.sync.inSync', { upstream });
  if (ahead > 0 && behind > 0) return translate('git.sync.diverged', { ahead, behind, upstream });
  return ahead > 0
    ? translate('git.sync.ahead', { n: ahead, upstream })
    : translate('git.sync.behind', { n: behind, upstream });
}

// --- Commit ---------------------------------------------------------------------------------

export type CommitCheck = { ok: true } | { ok: false; reason: string };

/** Why a commit cannot be made yet; the reason is shown next to the disabled button. */
export function commitCheck(
  status: GitStatus,
  message: string,
  options: { allowEmpty?: boolean } = {},
): CommitCheck {
  if (status.conflicts.length > 0) {
    return { ok: false, reason: translate('git.commit.check.conflicts') };
  }
  if (status.staged.length === 0 && !options.allowEmpty) {
    return { ok: false, reason: translate('git.commit.check.noStaged') };
  }
  if (message.trim() === '') return { ok: false, reason: translate('git.commit.check.noMessage') };
  return { ok: true };
}

/** First line length, for the soft 72-character hint (never blocks a commit). */
export function subjectLength(message: string): number {
  return (message.split('\n')[0] ?? '').trim().length;
}

export const SUBJECT_SOFT_LIMIT = 72;

// --- Destructive operations -----------------------------------------------------------------

export const DESTRUCTIVE_OPERATIONS: readonly GitOperationId[] = [
  'checkoutForce',
  'discardChanges',
  'resetHard',
  'cleanUntracked',
  'forcePush',
  'deleteBranchForce',
  'amend',
  'rebase',
  'remoteRemove',
  'pullRebase',
  'rebaseInteractive',
  'resetSoft',
  'resetMixed',
  'stashDrop',
];

export function isDestructiveOperation(operation: GitOperationId): boolean {
  return DESTRUCTIVE_OPERATIONS.includes(operation);
}

/** The confirm button is named after the dangerous action itself, never a bare "OK". */
export const destructiveLabels: Partial<Record<GitOperationId, string>> = labelTable({
  discardChanges: 'git.destructive.discardChanges',
  resetHard: 'git.destructive.resetHard',
  cleanUntracked: 'git.destructive.cleanUntracked',
  forcePush: 'git.destructive.forcePush',
  deleteBranchForce: 'git.destructive.deleteBranchForce',
  amend: 'git.destructive.amend',
  rebase: 'git.destructive.rebase',
  remoteRemove: 'git.destructive.remoteRemove',
  pullRebase: 'git.destructive.pullRebase',
  rebaseInteractive: 'git.destructive.rebaseInteractive',
  resetSoft: 'git.destructive.resetSoft',
  resetMixed: 'git.destructive.resetMixed',
  stashDrop: 'git.destructive.stashDrop',
  checkoutForce: 'git.destructive.checkoutForce',
});

export function destructiveLabel(operation: GitOperationId): string {
  return destructiveLabels[operation] ?? translate('git.destructive.default');
}

/** A description needs the user's explicit confirmation when it is destructive. */
export function needsConfirmation(description: GitOperationDescription): boolean {
  return description.destructive;
}

export type ConfirmGate = { ok: true } | { ok: false; reason: 'no_token' | 'expired' };

/** Whether the confirm button may be enabled: a destructive description needs a live token. */
export function confirmGate(description: GitOperationDescription, now: number): ConfirmGate {
  if (!needsConfirmation(description)) return { ok: true };
  if (!description.confirmationToken) return { ok: false, reason: 'no_token' };
  if (description.expiresAt && Date.parse(description.expiresAt) <= now) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true };
}

export function secondsUntilExpiry(
  description: GitOperationDescription,
  now: number,
): number | null {
  if (!description.expiresAt) return null;
  const expires = Date.parse(description.expiresAt);
  return Number.isNaN(expires) ? null : Math.max(0, Math.ceil((expires - now) / 1000));
}

export type ConfirmationReason = 'missing' | 'invalid' | 'expired' | 'used' | 'stale';

export const confirmationReasonText = labelTable<ConfirmationReason>({
  missing: 'git.confirm.missing',
  invalid: 'git.confirm.invalid',
  expired: 'git.confirm.expired',
  used: 'git.confirm.used',
  stale: 'git.confirm.stale',
});

export type ConfirmationFailure = {
  reason: ConfirmationReason | null;
  /** The description of what the operation would do *now*, with a fresh token. */
  description: GitOperationDescription | null;
};

/** A 412 from `operations/execute`: nothing ran; show the new description and ask again. */
export function parseConfirmationFailure(error: unknown): ConfirmationFailure | null {
  if (!(error instanceof ApiClientError)) return null;
  if (error.code !== 'CONFIRMATION_REQUIRED' && error.status !== 412) return null;
  const reason = error.details?.reason;
  const description = error.details?.description;
  const known = ['missing', 'invalid', 'expired', 'used', 'stale'] as const;
  return {
    reason: known.find((item) => item === reason) ?? null,
    description: isDescription(description) ? description : null,
  };
}

function isDescription(value: unknown): value is GitOperationDescription {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<GitOperationDescription>;
  return (
    typeof item.summary === 'string' &&
    typeof item.destructive === 'boolean' &&
    Array.isArray(item.affectedFiles) &&
    Array.isArray(item.consequences)
  );
}

// --- Errors ---------------------------------------------------------------------------------

export type GitFailureKind =
  | 'not_repository'
  | 'git_unavailable'
  | 'dirty'
  | 'nothing_to_commit'
  | 'path'
  | 'ref_not_found'
  | 'remote_not_found'
  | 'operation_failed'
  | 'timeout'
  | 'invalid'
  | 'confirmation'
  | 'not_found'
  | 'auth_failed'
  | 'remote_unreachable'
  | 'invalid_url'
  | 'remote_required'
  | 'branch_required'
  | 'branch_not_found'
  | 'tag_not_found'
  | 'already_exists'
  | 'cancelled'
  | 'conflicts'
  | 'in_progress'
  | 'nothing_to_continue'
  | 'todo_invalid'
  | 'nothing_to_stash'
  | 'markers_remain'
  | 'other';

export type GitFailure = {
  kind: GitFailureKind;
  title: string;
  description: string;
  /** Files of a DirtyWorkingTree. */
  files: string[];
  /** Git's own (credential-masked) output of a failed operation. */
  stderr: string | null;
};

function conflictPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    typeof item === 'object' &&
    item !== null &&
    typeof (item as { path?: unknown }).path === 'string'
      ? [(item as { path: string }).path]
      : [],
  );
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** Git's own (credential-masked) output of a failed operation. */
function stderrOf(details: Record<string, unknown>): string | null {
  const stderr = typeof details.stderr === 'string' ? details.stderr.trim() : '';
  return stderr || null;
}

/** Failure kind of each Git `details.errorCode` the server sends (docs/04-api-contract.md). */
const FAILURE_KINDS: Record<string, GitFailureKind> = {
  NOT_A_REPOSITORY: 'not_repository',
  GIT_UNAVAILABLE: 'git_unavailable',
  DIRTY_WORKING_TREE: 'dirty',
  NOTHING_TO_COMMIT: 'nothing_to_commit',
  PATH_NOT_ALLOWED: 'path',
  REF_NOT_FOUND: 'ref_not_found',
  REMOTE_NOT_FOUND: 'remote_not_found',
  OPERATION_FAILED: 'operation_failed',
  TIMEOUT: 'timeout',
  AUTH_FAILED: 'auth_failed',
  REMOTE_UNREACHABLE: 'remote_unreachable',
  INVALID_URL: 'invalid_url',
  REMOTE_REQUIRED: 'remote_required',
  BRANCH_REQUIRED: 'branch_required',
  BRANCH_NOT_FOUND: 'branch_not_found',
  TAG_NOT_FOUND: 'tag_not_found',
  ALREADY_EXISTS: 'already_exists',
  CANCELLED: 'cancelled',
  INVALID_ARGUMENT: 'invalid',
  CONFIRMATION_REQUIRED: 'confirmation',
  CONFLICTS: 'conflicts',
  OPERATION_IN_PROGRESS: 'in_progress',
  NOTHING_TO_CONTINUE: 'nothing_to_continue',
  REBASE_TODO_INVALID: 'todo_invalid',
  NOTHING_TO_STASH: 'nothing_to_stash',
  STASH_NOT_FOUND: 'not_found',
  CONFLICT_NOT_FOUND: 'not_found',
  CONFLICT_MARKERS_REMAIN: 'markers_remain',
};

/** Words come from the dictionary (`err.git.<CODE>.title/desc`); the kind drives the layout. */
export function describeGitError(error: unknown): GitFailure {
  const view = describeError(error, {
    scope: 'git',
    byStatus: { 404: { title: 'err.git.status404.title', description: 'err.git.status404.desc' } },
  });
  const details = errorDetailsOf(error);
  const byCode = view.known && view.code !== null ? FAILURE_KINDS[view.code] : undefined;
  const kind: GitFailureKind = byCode ?? (view.known ? 'not_found' : 'other');
  const stderr =
    kind === 'operation_failed' || kind === 'auth_failed' || kind === 'remote_unreachable'
      ? stderrOf(details)
      : null;
  const files =
    kind === 'dirty'
      ? strings(details.files)
      : kind === 'conflicts'
        ? conflictPaths(details.conflicts)
        : kind === 'todo_invalid'
          ? strings(details.problems)
          : [];
  return { kind, title: view.title, description: view.description, files, stderr };
}

// --- Remotes --------------------------------------------------------------------------------

/** The server already masks credentials; this guarantees it for whatever reaches the DOM. */
export function maskRemoteUrl(url: string | null): string {
  if (!url) return '—';
  return url.replace(/\/\/[^/@\s]+@/g, '//***@');
}

// --- Misc -----------------------------------------------------------------------------------

export function formatCommitTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(date);
}

export function pluralFiles(count: number): string {
  return translate('git.fileCount', { n: count });
}
