import type {
  GitConflictKind,
  GitGraphRef,
  GitOperationResult,
  GitRepoState,
  GitRepoStateKind,
} from '@dwp/contracts';
import { ApiClientError } from '../../../api/client';

// Pure logic shared by the advanced Git screens: repository state, lock reasons, error details.

export type AdvancedTabKey = 'graph' | 'operations' | 'stash' | 'reflog' | 'conflicts';

/** Props of every tab of the advanced Git area. `onOpenTab` is optional: tabs work standalone. */
export type AdvancedTabProps = {
  target: import('../../../api/git-target').GitTarget;
  onOpenTab?: (tab: AdvancedTabKey) => void;
};

export const stateLabels: Record<GitRepoStateKind, string> = {
  idle: 'bình thường',
  merging: 'đang merge',
  rebasing: 'đang rebase',
  'cherry-picking': 'đang cherry-pick',
  reverting: 'đang revert',
  bisecting: 'đang bisect',
};

/** Short noun used in sentences such as "Hủy merge". */
export const stateNouns: Record<GitRepoStateKind, string> = {
  idle: 'thao tác',
  merging: 'merge',
  rebasing: 'rebase',
  'cherry-picking': 'cherry-pick',
  reverting: 'revert',
  bisecting: 'bisect',
};

export function isBusy(state: GitRepoState | null | undefined): state is GitRepoState {
  return Boolean(state && state.state !== 'idle');
}

export function stepText(state: GitRepoState): string | null {
  if (state.step !== null && state.total !== null && state.total > 0) {
    return `bước ${state.step}/${state.total}`;
  }
  return null;
}

/**
 * Why a history/tree-changing write is unavailable right now, or `null` when it is allowed.
 * Mirrors the server (`OPERATION_IN_PROGRESS`): the UI states the reason instead of hiding the
 * button, and the only ways out are continue / skip / abort / resolve.
 */
export function lockReason(state: GitRepoState | null | undefined): string | null {
  if (!isBusy(state)) return null;
  const step = stepText(state);
  return `Repository ${stateLabels[state.state]}${step ? ` (${step})` : ''}. Hoàn tất bằng Tiếp tục, Bỏ qua hoặc Hủy ${stateNouns[state.state]} trước khi làm thao tác khác.`;
}

/** What the user must do next, in one sentence, for the banner. */
export function nextStepText(state: GitRepoState): string {
  if (state.conflicted) {
    return 'Còn file xung đột: giải quyết từng file ở tab Xung đột rồi Tiếp tục.';
  }
  if (state.canContinue) {
    return state.state === 'rebasing' && state.interactive
      ? 'Không còn xung đột. Bấm Tiếp tục để chạy các bước còn lại (nếu dừng ở edit: sửa/commit/amend rồi Tiếp tục).'
      : 'Không còn xung đột. Bấm Tiếp tục để hoàn tất.';
  }
  return 'Dùng Hủy để quay về trạng thái trước thao tác.';
}

export function abortConsequences(state: GitRepoState): string[] {
  const noun = stateNouns[state.state];
  return [
    `Hủy ${noun} đưa repository về trạng thái trước khi bắt đầu.`,
    'Phần xung đột bạn đã giải quyết trong lần này sẽ mất.',
    ...(state.state === 'rebasing'
      ? ['Các commit đã được áp dụng trong lần rebase này bị bỏ; nhánh trở lại như cũ.']
      : []),
  ];
}

export function skipConsequences(state: GitRepoState): string[] {
  return [
    'Commit đang được áp dụng bị bỏ qua: thay đổi của nó không có trong kết quả.',
    ...(state.state === 'rebasing' ? ['Rebase tiếp tục với commit kế tiếp.'] : []),
  ];
}

// --- Errors ---------------------------------------------------------------------------------

function isRepoState(value: unknown): value is GitRepoState {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { state?: unknown }).state === 'string' &&
    typeof (value as { canAbort?: unknown }).canAbort === 'boolean'
  );
}

/** The repository state a failed write carries in `error.details.repoState`, if any. */
export function errorRepoState(error: unknown): GitRepoState | null {
  if (!(error instanceof ApiClientError)) return null;
  const value = error.details?.repoState;
  return isRepoState(value) ? value : null;
}

export function errorCode(error: unknown): string | null {
  if (!(error instanceof ApiClientError)) return null;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : null;
}

export function errorProblems(error: unknown): string[] {
  if (!(error instanceof ApiClientError)) return [];
  const problems = error.details?.problems;
  return Array.isArray(problems)
    ? problems.map((item) =>
        typeof item === 'string'
          ? item
          : typeof item === 'object' && item !== null && 'message' in item
            ? String((item as { message: unknown }).message)
            : JSON.stringify(item),
      )
    : [];
}

/** `lines` of a CONFLICT_MARKERS_REMAIN error. */
export function errorMarkerLines(error: unknown): number | null {
  if (!(error instanceof ApiClientError)) return null;
  const lines = error.details?.lines;
  return typeof lines === 'number' ? lines : null;
}

/** True when a write stopped on conflicts (repository left mid-way, nothing was aborted). */
export function stoppedOnConflicts(error: unknown): boolean {
  return errorCode(error) === 'CONFLICTS';
}

export function resultLeftBusy(result: GitOperationResult): boolean {
  return isBusy(result.repoState);
}

// --- Conflict kinds --------------------------------------------------------------------------

export const conflictKindText: Record<GitConflictKind, string> = {
  'both-modified': 'Cả hai phía cùng sửa',
  'both-added': 'Cả hai phía cùng thêm',
  'both-deleted': 'Cả hai phía cùng xóa',
  'added-by-us': 'Chỉ phía ours thêm',
  'added-by-them': 'Chỉ phía theirs thêm',
  'deleted-by-us': 'Phía ours xóa, theirs sửa',
  'deleted-by-them': 'Phía theirs xóa, ours sửa',
};

// --- Refs ------------------------------------------------------------------------------------

export type RefChip = { text: string; label: string; kind: GitGraphRef['kind']; current: boolean };

/** Chip text always names the kind in words (tags are prefixed), so colour is never the cue. */
export function refChip(ref: GitGraphRef): RefChip {
  switch (ref.kind) {
    case 'head':
      return { text: 'HEAD', label: 'HEAD (vị trí hiện tại)', kind: ref.kind, current: true };
    case 'tag':
      return { text: `tag: ${ref.name}`, label: `Tag ${ref.name}`, kind: ref.kind, current: false };
    case 'remote':
      return {
        text: ref.name,
        label: `Nhánh remote ${ref.name}`,
        kind: ref.kind,
        current: false,
      };
    default:
      return {
        text: ref.name,
        label: `Nhánh ${ref.name}${ref.current ? ' (đang checkout)' : ''}`,
        kind: ref.kind,
        current: ref.current,
      };
  }
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** Display text for a file change kind in the commit file list. */
export const changeKindText = {
  added: { letter: 'A', label: 'Thêm' },
  modified: { letter: 'M', label: 'Sửa' },
  deleted: { letter: 'D', label: 'Xóa' },
  renamed: { letter: 'R', label: 'Đổi tên' },
  copied: { letter: 'C', label: 'Sao chép' },
  typechange: { letter: 'T', label: 'Đổi kiểu' },
} as const;

export function changeKindOf(kind: string): { letter: string; label: string } {
  return (
    (changeKindText as Record<string, { letter: string; label: string }>)[kind] ?? {
      letter: '?',
      label: kind,
    }
  );
}

// --- Reflog ------------------------------------------------------------------------------------

const REFLOG_BASE: Record<string, string> = {
  commit: 'Commit',
  checkout: 'Checkout',
  reset: 'Reset',
  merge: 'Merge',
  rebase: 'Rebase',
  'cherry-pick': 'Cherry-pick',
  revert: 'Revert',
  pull: 'Pull',
  clone: 'Clone',
  branch: 'Tạo/đổi nhánh',
  stash: 'Stash',
  fetch: 'Fetch',
  push: 'Push',
};

const REFLOG_DETAIL: Record<string, string> = {
  amend: 'sửa commit (amend)',
  initial: 'commit đầu tiên',
  merge: 'commit merge',
  finish: 'hoàn tất',
  start: 'bắt đầu',
  continue: 'tiếp tục',
  abort: 'hủy',
  pick: 'áp dụng một commit',
  reword: 'đổi message',
  squash: 'gộp',
  fixup: 'gộp, bỏ message',
  edit: 'dừng để sửa',
  drop: 'bỏ',
  'fast-forward': 'fast-forward',
};

/** Vietnamese label of a reflog action such as `commit (amend)` or `rebase (finish)`; unknown stays. */
export function reflogActionText(action: string): string {
  const match = /^([a-z-]+)(?: \((.+)\))?$/.exec(action.trim());
  const base = match ? REFLOG_BASE[match[1] as string] : undefined;
  if (!match || !base) return action;
  const detail = match[2];
  if (!detail) return base;
  return `${base} (${REFLOG_DETAIL[detail] ?? detail})`;
}
