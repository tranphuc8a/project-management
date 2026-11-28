import { formatDateTime } from '../../i18n';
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
export const diffSpoken: Record<DiffLineKind, string> = {
  add: 'Thêm: ',
  del: 'Xóa: ',
  context: '',
  hunk: 'Đoạn: ',
  note: 'Ghi chú: ',
};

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

export const changeKindLabels: Record<ChangeKindLabel, string> = {
  added: 'Thêm mới',
  modified: 'Đã sửa',
  deleted: 'Đã xóa',
  renamed: 'Đổi tên',
  copied: 'Sao chép',
  typechange: 'Đổi kiểu',
  untracked: 'Chưa theo dõi',
  conflict: 'Xung đột',
};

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

export const areaTitles: Record<ChangeArea, string> = {
  conflict: 'Xung đột',
  staged: 'Đã stage',
  unstaged: 'Chưa stage',
  untracked: 'Chưa theo dõi',
};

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
    return `HEAD tách rời${branch.oid ? ` tại ${branch.oid.slice(0, 7)}` : ''}`;
  }
  return branch.name;
}

export function syncText(branch: GitBranchStatus): string {
  if (branch.detached) return 'Không theo dõi upstream';
  if (!branch.upstream) return 'Chưa có upstream';
  if (branch.ahead === 0 && branch.behind === 0) return `Đồng bộ với ${branch.upstream}`;
  const parts: string[] = [];
  if (branch.ahead > 0) parts.push(`đi trước ${branch.ahead} commit`);
  if (branch.behind > 0) parts.push(`phía sau ${branch.behind} commit`);
  return `${parts.join(', ')} so với ${branch.upstream}`;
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
    return { ok: false, reason: 'Còn file xung đột: giải quyết rồi stage trước khi commit.' };
  }
  if (status.staged.length === 0 && !options.allowEmpty) {
    return { ok: false, reason: 'Chưa có file nào được stage.' };
  }
  if (message.trim() === '') return { ok: false, reason: 'Nhập thông điệp commit.' };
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
export const destructiveLabels: Partial<Record<GitOperationId, string>> = {
  discardChanges: 'Bỏ thay đổi',
  resetHard: 'Reset cứng (reset --hard)',
  cleanUntracked: 'Xóa file chưa theo dõi',
  forcePush: 'Force push',
  deleteBranchForce: 'Xóa nhánh (force)',
  amend: 'Sửa commit cuối (amend)',
  rebase: 'Rebase',
  remoteRemove: 'Xóa remote',
  pullRebase: 'Pull bằng rebase',
  rebaseInteractive: 'Rebase tương tác (rebase -i)',
  resetSoft: 'Reset mềm (reset --soft)',
  resetMixed: 'Reset (reset --mixed)',
  stashDrop: 'Xóa stash',
  checkoutForce: 'Checkout và bỏ thay đổi',
};

export function destructiveLabel(operation: GitOperationId): string {
  return destructiveLabels[operation] ?? 'Thực hiện';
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

export const confirmationReasonText: Record<ConfirmationReason, string> = {
  missing: 'Thiếu mã xác nhận.',
  invalid: 'Mã xác nhận không hợp lệ.',
  expired: 'Mã xác nhận đã hết hạn.',
  used: 'Mã xác nhận đã được dùng.',
  stale: 'Trạng thái repository đã thay đổi kể từ lần mô tả trước.',
};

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

/** What to do when a remote refuses the credentials the machine has. */
export const AUTH_HINT =
  'Xác thực dùng ssh key hoặc credential helper của máy chạy portal; portal không lưu và không hỏi mật khẩu.';

function stderrOf(error: ApiClientError): string | null {
  const stderr = typeof error.details?.stderr === 'string' ? error.details.stderr.trim() : '';
  return stderr || null;
}

export function describeGitError(error: unknown): GitFailure {
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const base = { files: [] as string[], stderr: null as string | null };
  if (!(error instanceof ApiClientError)) {
    return { kind: 'other', title: 'Thao tác thất bại', description: message, ...base };
  }
  const code = typeof error.details?.errorCode === 'string' ? error.details.errorCode : null;
  switch (code) {
    case 'NOT_A_REPOSITORY':
      return {
        kind: 'not_repository',
        title: 'Thư mục này chưa phải repository Git',
        description:
          'Thư mục không phải gốc của một working tree Git (hoặc không còn tồn tại). Khởi tạo git (git init) cho thư mục hoặc làm mới trạng thái repository.',
        ...base,
      };
    case 'GIT_UNAVAILABLE':
      return {
        kind: 'git_unavailable',
        title: 'Không chạy được git',
        description:
          'Máy chủ không tìm thấy hoặc không chạy được lệnh git. Kiểm tra git đã được cài đặt.',
        ...base,
      };
    case 'DIRTY_WORKING_TREE':
      return {
        kind: 'dirty',
        title: 'Working tree có thay đổi chưa commit',
        description:
          'Thao tác bị từ chối để không mất thay đổi. Commit hoặc bỏ các file dưới đây trước, hoặc dùng thao tác force có xác nhận.',
        ...base,
        files: strings(error.details?.files),
      };
    case 'NOTHING_TO_COMMIT':
      return {
        kind: 'nothing_to_commit',
        title: 'Không có gì để commit',
        description: 'Chưa có thay đổi nào được stage.',
        ...base,
      };
    case 'PATH_NOT_ALLOWED':
      return {
        kind: 'path',
        title: 'Đường dẫn không được phép',
        description:
          'File nằm ngoài repository, trong .git hoặc đi qua symlink thoát khỏi repository.',
        ...base,
      };
    case 'REF_NOT_FOUND':
      return {
        kind: 'ref_not_found',
        title: 'Không tìm thấy nhánh hoặc commit',
        description: 'Nhánh, tag hoặc commit này không tồn tại. Làm mới danh sách nhánh.',
        ...base,
      };
    case 'REMOTE_NOT_FOUND':
      return {
        kind: 'remote_not_found',
        title: 'Không tìm thấy remote',
        description: 'Remote này không tồn tại trong repository.',
        ...base,
      };
    case 'OPERATION_FAILED': {
      const stderr = typeof error.details?.stderr === 'string' ? error.details.stderr.trim() : '';
      return {
        kind: 'operation_failed',
        title: 'Git báo lỗi',
        description:
          'Git đã chạy nhưng thao tác thất bại (ví dụ non-fast-forward hoặc xung đột). Repository không bị thay đổi thêm.',
        files: [],
        stderr: stderr || null,
      };
    }
    case 'TIMEOUT':
      return {
        kind: 'timeout',
        title: 'Git quá thời gian',
        description: 'Thao tác chạy quá lâu và đã bị dừng. Kiểm tra mạng/remote rồi thử lại.',
        ...base,
      };
    case 'AUTH_FAILED':
      return {
        kind: 'auth_failed',
        title: 'Remote từ chối xác thực',
        description: `${AUTH_HINT} Chưa có gì bị thay đổi.`,
        files: [],
        stderr: stderrOf(error),
      };
    case 'REMOTE_UNREACHABLE':
      return {
        kind: 'remote_unreachable',
        title: 'Không kết nối được remote',
        description:
          'Không phân giải được máy chủ, không kết nối được, remote không tồn tại hoặc lỗi TLS. Kiểm tra URL của remote và mạng rồi thử lại.',
        files: [],
        stderr: stderrOf(error),
      };
    case 'INVALID_URL':
      return {
        kind: 'invalid_url',
        title: 'URL không hợp lệ hoặc không an toàn',
        description:
          'Chỉ nhận https://, ssh://, user@host:đường-dẫn, file:// hoặc đường dẫn cục bộ tuyệt đối. URL không được chứa mật khẩu/token (portal không lưu thông tin xác thực).',
        ...base,
      };
    case 'REMOTE_REQUIRED':
      return {
        kind: 'remote_required',
        title: 'Cần chọn remote',
        description: 'Portal không đoán remote: chọn remote cụ thể trước khi chạy.',
        ...base,
      };
    case 'BRANCH_REQUIRED':
      return {
        kind: 'branch_required',
        title: 'Cần chọn nhánh',
        description: 'Portal không đoán nhánh: chọn nhánh cụ thể trước khi pull hoặc push.',
        ...base,
      };
    case 'BRANCH_NOT_FOUND':
      return {
        kind: 'branch_not_found',
        title: 'Không tìm thấy nhánh',
        description:
          'Nhánh này không có trên remote (hoặc chưa có tracking ref: fetch nhánh đó trước). Kiểm tra tên nhánh.',
        ...base,
      };
    case 'TAG_NOT_FOUND':
      return {
        kind: 'tag_not_found',
        title: 'Không tìm thấy tag',
        description: 'Tag này không tồn tại trong repository. Làm mới danh sách tag.',
        ...base,
      };
    case 'ALREADY_EXISTS':
      return {
        kind: 'already_exists',
        title: 'Tên đã được dùng',
        description: 'Remote, nhánh hoặc tag với tên này đã tồn tại. Chọn tên khác.',
        ...base,
      };
    case 'CANCELLED':
      return {
        kind: 'cancelled',
        title: 'Đã hủy',
        description: 'Thao tác đã bị hủy; không có thay đổi nào được giữ lại.',
        ...base,
      };
    case 'INVALID_ARGUMENT':
      return { kind: 'invalid', title: 'Tham số không hợp lệ', description: message, ...base };
    case 'CONFIRMATION_REQUIRED':
      return {
        kind: 'confirmation',
        title: 'Cần xác nhận lại',
        description: 'Thao tác cần xác nhận mới. Xem mô tả mới và xác nhận lại.',
        ...base,
      };
    case 'CONFLICTS':
      return {
        kind: 'conflicts',
        title: 'Thao tác dừng vì xung đột',
        description:
          'Repository ở lại giữa thao tác để bạn giải quyết: mở tab Xung đột, chọn cách giải quyết từng file rồi Tiếp tục (hoặc Bỏ qua / Hủy thao tác). Portal không tự hủy.',
        ...base,
        files: conflictPaths(error.details?.conflicts),
      };
    case 'OPERATION_IN_PROGRESS':
      return {
        kind: 'in_progress',
        title: 'Repository đang ở giữa một thao tác',
        description:
          'Thao tác ghi bị chặn cho tới khi thao tác đang dở kết thúc. Tiếp tục, bỏ qua hoặc hủy thao tác đang dở trước.',
        ...base,
      };
    case 'NOTHING_TO_CONTINUE':
      return {
        kind: 'nothing_to_continue',
        title: 'Không có thao tác nào đang dở',
        description: 'Repository đang ở trạng thái bình thường nên không có gì để tiếp tục.',
        ...base,
      };
    case 'REBASE_TODO_INVALID':
      return {
        kind: 'todo_invalid',
        title: 'Danh sách rebase không hợp lệ',
        description:
          'Máy chủ từ chối danh sách commit. Chưa có gì bị thay đổi. Sửa các điểm dưới đây rồi thử lại.',
        ...base,
        files: strings(error.details?.problems),
      };
    case 'NOTHING_TO_STASH':
      return {
        kind: 'nothing_to_stash',
        title: 'Không có gì để cất vào stash',
        description: 'Không có thay đổi nào đang theo dõi (hoặc chưa theo dõi nếu bật tùy chọn).',
        ...base,
      };
    case 'STASH_NOT_FOUND':
      return {
        kind: 'not_found',
        title: 'Không tìm thấy stash',
        description: 'Stash này không còn tồn tại. Làm mới danh sách stash.',
        ...base,
      };
    case 'CONFLICT_NOT_FOUND':
      return {
        kind: 'not_found',
        title: 'File không còn xung đột',
        description: 'File này không nằm trong danh sách xung đột. Làm mới danh sách xung đột.',
        ...base,
      };
    case 'CONFLICT_MARKERS_REMAIN':
      return {
        kind: 'markers_remain',
        title: 'Nội dung còn dấu xung đột',
        description:
          'File vẫn còn dòng <<<<<<<, ======= hoặc >>>>>>>. File chưa được ghi. Xóa các dòng này hoặc chọn Lấy ours / Lấy theirs.',
        ...base,
      };
    default:
      break;
  }
  if (error.status === 404) {
    return {
      kind: 'not_found',
      title: 'Không còn tồn tại',
      description: 'Repository hoặc đối tượng này không còn tồn tại. Làm mới danh sách.',
      ...base,
    };
  }
  return { kind: 'other', title: 'Thao tác thất bại', description: message, ...base };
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
  return `${count} file`;
}
