import { describe, expect, it } from 'vitest';
import type { GitCommitSummary } from '@dwp/contracts';
import {
  buildTodo,
  checkTodo,
  hasHistoryEffect,
  moveRow,
  setAction,
  setMessage,
  summarizeTodo,
  toRequestTodo,
} from '../../src/screens/repositories/advanced/todo-model';

function summary(sha: string, subject: string, parents: string[] = ['p']): GitCommitSummary {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    authorName: 'An',
    authorEmail: 'an@example.com',
    authoredAt: '2026-01-01T00:00:00Z',
    parents,
    refs: [],
    subject,
  };
}

// Newest first, as `compare` returns them.
const commits = [
  summary('ddddddd1', 'D four'),
  summary('ccccccc1', 'C three'),
  summary('bbbbbbb1', 'B two'),
  summary('aaaaaaa1', 'A one'),
];

describe('buildTodo', () => {
  it('runs the oldest commit first and starts with pick', () => {
    const rows = buildTodo(commits);
    expect(rows.map((row) => row.shortSha)).toEqual(['aaaaaaa', 'bbbbbbb', 'ccccccc', 'ddddddd']);
    expect(rows.every((row) => row.action === 'pick')).toBe(true);
  });

  it('flags merge commits', () => {
    const rows = buildTodo([summary('eeeeeee1', 'merge', ['x', 'y'])]);
    expect(rows[0]?.isMerge).toBe(true);
  });
});

describe('editing', () => {
  const original = buildTodo(commits);

  it('reorders by moving a row, ignoring out-of-range moves', () => {
    const moved = moveRow(original, 'ddddddd1', -2);
    expect(moved.map((row) => row.shortSha)).toEqual(['aaaaaaa', 'ddddddd', 'bbbbbbb', 'ccccccc']);
    expect(moveRow(original, 'aaaaaaa1', -1).map((row) => row.key)).toEqual(
      original.map((row) => row.key),
    );
    expect(moveRow(original, 'zzz', 1)).toHaveLength(4);
  });

  it('starts a reword from the current subject', () => {
    const rows = setAction(original, 'bbbbbbb1', 'reword');
    expect(rows[1]?.message).toBe('B two');
    expect(setMessage(rows, 'bbbbbbb1', 'New')[1]?.message).toBe('New');
  });
});

describe('checkTodo (mirrors REBASE_TODO_INVALID)', () => {
  const original = buildTodo(commits);

  it('is unchanged when everything is picked in order', () => {
    expect(checkTodo(original, original)).toEqual({ errors: [], warnings: [], unchanged: true });
  });

  it('refuses a squash or fixup as the first kept commit, even after a drop', () => {
    const squashFirst = setAction(original, 'aaaaaaa1', 'squash');
    expect(checkTodo(squashFirst, original).errors[0]).toContain('squash');
    const dropFirst = setAction(setAction(original, 'aaaaaaa1', 'drop'), 'bbbbbbb1', 'fixup');
    expect(checkTodo(dropFirst, original).errors[0]).toContain('fixup');
  });

  it('requires a message for reword, not for squash', () => {
    const empty = setMessage(setAction(original, 'bbbbbbb1', 'reword'), 'bbbbbbb1', '  ');
    expect(checkTodo(empty, original).errors.join()).toContain('reword cần message');
    const squash = setAction(original, 'bbbbbbb1', 'squash');
    expect(checkTodo(squash, original).errors).toEqual([]);
  });

  it('refuses a range with a merge commit and an empty range', () => {
    const merge = buildTodo([summary('eeeeeee1', 'merge', ['x', 'y']), summary('aaaaaaa1', 'A')]);
    expect(checkTodo(merge, merge).errors.join()).toContain('commit merge');
    expect(checkTodo([], []).errors).toHaveLength(1);
  });

  it('warns, but allows, dropping every commit', () => {
    const all = original.map((row) => ({ ...row, action: 'drop' as const }));
    const check = checkTodo(all, original);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toHaveLength(1);
  });
});

describe('toRequestTodo', () => {
  const original = buildTodo(commits);
  it('sends full shas, messages only where the action uses them', () => {
    let rows = setMessage(setAction(original, 'bbbbbbb1', 'reword'), 'bbbbbbb1', ' New subject ');
    rows = setAction(setMessage(rows, 'ccccccc1', 'stale'), 'ccccccc1', 'squash');
    rows = setAction(rows, 'ddddddd1', 'fixup');
    rows = setMessage(rows, 'aaaaaaa1', 'ignored');
    expect(toRequestTodo(rows)).toEqual([
      { action: 'pick', sha: 'aaaaaaa1' },
      { action: 'reword', sha: 'bbbbbbb1', message: 'New subject' },
      { action: 'squash', sha: 'ccccccc1', message: 'stale' },
      { action: 'fixup', sha: 'ddddddd1' },
    ]);
  });

  it('omits an empty squash message', () => {
    const rows = setAction(original, 'bbbbbbb1', 'squash');
    expect(toRequestTodo(rows)[1]).toEqual({ action: 'squash', sha: 'bbbbbbb1' });
  });
});

describe('summarizeTodo (what the dialog lists)', () => {
  const original = buildTodo(commits);

  it('lists dropped commits, squash groups, rewords, edits and the new order', () => {
    let rows = setAction(original, 'bbbbbbb1', 'squash'); // squashed into A
    rows = setAction(rows, 'ccccccc1', 'drop');
    rows = setMessage(setAction(rows, 'ddddddd1', 'reword'), 'ddddddd1', 'D renamed\n\nbody');
    const result = summarizeTodo(rows, original);
    expect(result.dropped.map((row) => row.shortSha)).toEqual(['ccccccc']);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.target.shortSha).toBe('aaaaaaa');
    expect(result.groups[0]?.members.map((row) => row.shortSha)).toEqual(['bbbbbbb']);
    expect(result.reworded[0]).toMatchObject({ oldSubject: 'D four', newSubject: 'D renamed' });
    expect(result.reordered).toBe(false);
    expect(hasHistoryEffect(result)).toBe(true);
  });

  it('detects a reorder among surviving commits only', () => {
    const swapped = moveRow(original, 'ddddddd1', -3);
    const result = summarizeTodo(swapped, original);
    expect(result.reordered).toBe(true);
    expect(result.newOrder).toEqual(['ddddddd', 'aaaaaaa', 'bbbbbbb', 'ccccccc']);
    // Dropping a commit alone is not a reorder.
    const dropped = setAction(original, 'bbbbbbb1', 'drop');
    expect(summarizeTodo(dropped, original).reordered).toBe(false);
  });

  it('records edit stops and has no effect when nothing changed', () => {
    expect(summarizeTodo(setAction(original, 'bbbbbbb1', 'edit'), original).edits).toHaveLength(1);
    expect(hasHistoryEffect(summarizeTodo(original, original))).toBe(false);
  });

  it('attaches a fixup run to the nearest kept commit before it', () => {
    let rows = setAction(original, 'bbbbbbb1', 'drop');
    rows = setAction(rows, 'ccccccc1', 'fixup');
    const result = summarizeTodo(rows, original);
    expect(result.groups[0]?.target.shortSha).toBe('aaaaaaa');
    expect(result.groups[0]?.members[0]?.shortSha).toBe('ccccccc');
  });
});
