import type { GitCommitSummary, GitRebaseTodoAction, GitRebaseTodoItem } from '@dwp/contracts';

// Pure model of the interactive-rebase todo editor: build the list from `onto..HEAD`, edit it,
// validate it the way the server does, serialise it and summarise what it will do to history.

export const TODO_ACTIONS: readonly GitRebaseTodoAction[] = [
  'pick',
  'reword',
  'edit',
  'squash',
  'fixup',
  'drop',
];

export const todoActionText: Record<GitRebaseTodoAction, { label: string; hint: string }> = {
  pick: { label: 'pick — giữ nguyên', hint: 'Áp dụng commit như cũ.' },
  reword: {
    label: 'reword — đổi message',
    hint: 'Giữ thay đổi, thay message bằng nội dung bạn nhập.',
  },
  edit: { label: 'edit — dừng để sửa', hint: 'Dừng sau commit này để bạn sửa/amend rồi Tiếp tục.' },
  squash: {
    label: 'squash — gộp vào commit trước',
    hint: 'Gộp vào commit liền trước, gộp cả message.',
  },
  fixup: {
    label: 'fixup — gộp, bỏ message',
    hint: 'Gộp vào commit liền trước, bỏ message của commit này.',
  },
  drop: { label: 'drop — bỏ commit', hint: 'Commit biến mất khỏi nhánh.' },
};

/** Short Vietnamese word for an action, used where a full label does not fit. */
export const todoActionShort: Record<GitRebaseTodoAction, string> = {
  pick: 'giữ nguyên',
  reword: 'đổi message',
  edit: 'dừng để sửa',
  squash: 'squash: gộp cả message',
  fixup: 'fixup: gộp, bỏ message',
  drop: 'bỏ',
};

export type TodoRow = {
  /** Stable id (the full sha). */
  key: string;
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  isMerge: boolean;
  action: GitRebaseTodoAction;
  /** New message of a `reword`, or the optional message of a `squash` run. */
  message: string;
};

/** The server lists `onto..HEAD` newest first; the todo runs oldest first. */
export function buildTodo(commitsNewestFirst: readonly GitCommitSummary[]): TodoRow[] {
  return [...commitsNewestFirst].reverse().map((commit) => ({
    key: commit.sha,
    sha: commit.sha,
    shortSha: commit.shortSha,
    subject: commit.subject,
    author: commit.authorName,
    isMerge: commit.parents.length > 1,
    action: 'pick',
    message: '',
  }));
}

export function setAction(
  rows: readonly TodoRow[],
  key: string,
  action: GitRebaseTodoAction,
): TodoRow[] {
  return rows.map((row) => {
    if (row.key !== key) return row;
    // A reword starts from the current subject so the user edits instead of retyping.
    const message = action === 'reword' && row.message === '' ? row.subject : row.message;
    return { ...row, action, message };
  });
}

export function setMessage(rows: readonly TodoRow[], key: string, message: string): TodoRow[] {
  return rows.map((row) => (row.key === key ? { ...row, message } : row));
}

/** Moves a row `delta` places (negative = earlier = executed sooner). Out of range is a no-op. */
export function moveRow(rows: readonly TodoRow[], key: string, delta: number): TodoRow[] {
  const from = rows.findIndex((row) => row.key === key);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= rows.length || delta === 0) return [...rows];
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as TodoRow);
  return next;
}

export function actionUsesMessage(action: GitRebaseTodoAction): boolean {
  return action === 'reword' || action === 'squash';
}

// --- Validation -------------------------------------------------------------------------------

export type TodoCheck = {
  /** Reasons the server would answer `REBASE_TODO_INVALID`: the Describe button stays disabled. */
  errors: string[];
  /** Things worth a second look but allowed. */
  warnings: string[];
  /** Nothing differs from a plain rebase: pick everything in the original order. */
  unchanged: boolean;
};

export function checkTodo(rows: readonly TodoRow[], original: readonly TodoRow[]): TodoCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (rows.length === 0) {
    errors.push('Không có commit nào trong khoảng onto..HEAD để rebase.');
  }
  const merges = rows.filter((row) => row.isMerge);
  if (merges.length > 0) {
    errors.push(
      `Khoảng commit chứa commit merge (${merges.map((row) => row.shortSha).join(', ')}): rebase tương tác không hỗ trợ.`,
    );
  }
  const firstKept = rows.find((row) => row.action !== 'drop');
  if (firstKept && (firstKept.action === 'squash' || firstKept.action === 'fixup')) {
    errors.push(
      `Commit đầu tiên được giữ (${firstKept.shortSha}) không được là ${firstKept.action}: không có commit trước để gộp vào.`,
    );
  }
  for (const row of rows) {
    if (row.action === 'reword' && row.message.trim() === '') {
      errors.push(`Commit ${row.shortSha}: reword cần message mới.`);
    }
  }
  if (rows.length > 0 && rows.every((row) => row.action === 'drop')) {
    warnings.push('Bạn đang bỏ toàn bộ commit: nhánh sẽ trở về đúng commit onto.');
  }
  const unchanged = isUnchanged(rows, original);
  return { errors, warnings, unchanged };
}

function isUnchanged(rows: readonly TodoRow[], original: readonly TodoRow[]): boolean {
  if (rows.length !== original.length) return false;
  return rows.every((row, index) => row.action === 'pick' && row.key === original[index]?.key);
}

// --- Serialisation ----------------------------------------------------------------------------

/** The `todo` of the request: full sha, `message` only where the action uses it. */
export function toRequestTodo(rows: readonly TodoRow[]): GitRebaseTodoItem[] {
  return rows.map((row) => {
    const message = row.message.trim();
    const base = { action: row.action, sha: row.sha };
    if (row.action === 'reword') return { ...base, message };
    if (row.action === 'squash' && message !== '') return { ...base, message };
    return base;
  });
}

// --- Summary for the confirmation dialog ------------------------------------------------------

export type TodoSummary = {
  dropped: TodoRow[];
  /** A kept commit and the commits squashed/fixed up into it, in order. */
  groups: Array<{ target: TodoRow; members: TodoRow[] }>;
  reworded: Array<{ row: TodoRow; oldSubject: string; newSubject: string }>;
  edits: TodoRow[];
  reordered: boolean;
  /** New order (oldest first) of the commits that survive, as short shas. */
  newOrder: string[];
  total: number;
};

export function subjectOf(message: string): string {
  return message.trim().split('\n')[0] ?? '';
}

/**
 * What the todo does to history, computed exactly like the server describes it so the dialog can
 * list it without trusting the server text alone: dropped commits (they vanish), squash/fixup
 * groups, rewords, stops, and a reorder.
 */
export function summarizeTodo(rows: readonly TodoRow[], original: readonly TodoRow[]): TodoSummary {
  const dropped = rows.filter((row) => row.action === 'drop');
  const groups: TodoSummary['groups'] = [];
  let current: { target: TodoRow; members: TodoRow[] } | null = null;
  for (const row of rows) {
    if (row.action === 'drop') continue;
    if (row.action === 'squash' || row.action === 'fixup') {
      if (current) current.members.push(row);
      continue;
    }
    current = { target: row, members: [] };
    groups.push(current);
  }
  const keptKeys = rows.filter((row) => row.action !== 'drop').map((row) => row.key);
  const originalKept = original.filter((row) => keptKeys.includes(row.key)).map((row) => row.key);
  return {
    dropped,
    groups: groups.filter((group) => group.members.length > 0),
    reworded: rows
      .filter((row) => row.action === 'reword')
      .map((row) => ({ row, oldSubject: row.subject, newSubject: subjectOf(row.message) })),
    edits: rows.filter((row) => row.action === 'edit'),
    reordered: keptKeys.join() !== originalKept.join(),
    newOrder: rows.filter((row) => row.action !== 'drop').map((row) => row.shortSha),
    total: rows.length,
  };
}

export function hasHistoryEffect(summary: TodoSummary): boolean {
  return (
    summary.dropped.length > 0 ||
    summary.groups.length > 0 ||
    summary.reworded.length > 0 ||
    summary.edits.length > 0 ||
    summary.reordered
  );
}
