import { describe, expect, it } from 'vitest';
import type { GitRepoState } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { describeGitError } from '../../src/screens/repositories/git-model';
import {
  abortConsequences,
  changeKindOf,
  errorCode,
  errorMarkerLines,
  errorProblems,
  errorRepoState,
  isBusy,
  lockReason,
  nextStepText,
  refChip,
  stoppedOnConflicts,
} from '../../src/screens/repositories/advanced/advanced-model';

const idle: GitRepoState = {
  state: 'idle',
  conflicted: false,
  canContinue: false,
  canSkip: false,
  canAbort: false,
  interactive: false,
  step: null,
  total: null,
  head: null,
  branch: 'main',
  onto: null,
  oursLabel: 'main',
  theirsLabel: 'feature',
};
const rebasing: GitRepoState = {
  ...idle,
  state: 'rebasing',
  conflicted: true,
  canSkip: true,
  canAbort: true,
  interactive: true,
  step: 2,
  total: 5,
  onto: 'main',
};

function apiError(status: number, errorCode: string, details: Record<string, unknown> = {}) {
  return new ApiClientError(status, status === 422 ? 'VALIDATION_FAILED' : 'CONFLICT', 'msg', {
    errorCode,
    ...details,
  });
}

describe('lockReason', () => {
  it('does not lock an idle or unknown repository', () => {
    expect(lockReason(idle)).toBeNull();
    expect(lockReason(undefined)).toBeNull();
    expect(isBusy(idle)).toBe(false);
  });

  it('locks writes mid-operation and says why, with the step and the way out', () => {
    const reason = lockReason(rebasing) ?? '';
    expect(reason).toContain('đang rebase');
    expect(reason).toContain('bước 2/5');
    expect(reason).toContain('Tiếp tục');
    expect(reason).toContain('Hủy rebase');
    expect(lockReason({ ...rebasing, step: null, total: null })).not.toContain('bước');
    expect(lockReason({ ...idle, state: 'merging' })).toContain('đang merge');
  });
});

describe('banner text', () => {
  it('points at conflicts first, then continue', () => {
    expect(nextStepText(rebasing)).toContain('xung đột');
    expect(nextStepText({ ...rebasing, conflicted: false, canContinue: true })).toContain(
      'Tiếp tục',
    );
  });

  it('states what aborting loses', () => {
    const lines = abortConsequences(rebasing).join(' ');
    expect(lines).toContain('Phần xung đột bạn đã giải quyết');
    expect(lines).toContain('rebase');
  });
});

describe('error details', () => {
  it('reads the repository state a failed write carries', () => {
    const error = apiError(409, 'CONFLICTS', {
      repoState: rebasing,
      conflicts: [{ path: 'a.ts', code: 'UU', kind: 'both-modified' }],
    });
    expect(errorCode(error)).toBe('CONFLICTS');
    expect(errorRepoState(error)?.state).toBe('rebasing');
    expect(stoppedOnConflicts(error)).toBe(true);
    expect(errorRepoState(new Error('x'))).toBeNull();
    expect(
      errorRepoState(apiError(409, 'OPERATION_FAILED', { repoState: { nope: 1 } })),
    ).toBeNull();
  });

  it('extracts rebase todo problems and marker line counts', () => {
    const todo = apiError(422, 'REBASE_TODO_INVALID', {
      problems: ['thiếu commit abc', { message: 'trùng def' }],
    });
    expect(errorProblems(todo)).toEqual(['thiếu commit abc', 'trùng def']);
    expect(errorMarkerLines(apiError(422, 'CONFLICT_MARKERS_REMAIN', { lines: 3 }))).toBe(3);
    expect(errorMarkerLines(apiError(422, 'X'))).toBeNull();
  });
});

describe('describeGitError for the advanced codes', () => {
  it('turns CONFLICTS into guidance that never mentions aborting by itself', () => {
    const failure = describeGitError(
      apiError(409, 'CONFLICTS', {
        conflicts: [{ path: 'a.ts', code: 'UU', kind: 'both-modified' }, { path: 'b.ts' }],
      }),
    );
    expect(failure.kind).toBe('conflicts');
    expect(failure.files).toEqual(['a.ts', 'b.ts']);
    expect(failure.description).toContain('không tự hủy');
  });

  it('maps each domain code to its own message', () => {
    expect(describeGitError(apiError(409, 'OPERATION_IN_PROGRESS')).kind).toBe('in_progress');
    expect(describeGitError(apiError(409, 'NOTHING_TO_CONTINUE')).kind).toBe('nothing_to_continue');
    expect(describeGitError(apiError(409, 'NOTHING_TO_STASH')).kind).toBe('nothing_to_stash');
    expect(describeGitError(apiError(404, 'STASH_NOT_FOUND')).title).toContain('stash');
    expect(describeGitError(apiError(404, 'CONFLICT_NOT_FOUND')).kind).toBe('not_found');
    expect(describeGitError(apiError(422, 'CONFLICT_MARKERS_REMAIN')).kind).toBe('markers_remain');
  });

  it('lists the server problems of an invalid rebase todo', () => {
    const failure = describeGitError(
      apiError(422, 'REBASE_TODO_INVALID', { problems: ['a', 'b'] }),
    );
    expect(failure.kind).toBe('todo_invalid');
    expect(failure.files).toEqual(['a', 'b']);
  });
});

describe('refChip and change kinds', () => {
  it('names the kind in words so colour is never the only cue', () => {
    expect(refChip({ name: 'HEAD', fullName: 'HEAD', kind: 'head', current: true }).text).toBe(
      'HEAD',
    );
    expect(
      refChip({ name: 'v1', fullName: 'refs/tags/v1', kind: 'tag', current: false }).text,
    ).toBe('tag: v1');
    expect(
      refChip({
        name: 'origin/main',
        fullName: 'refs/remotes/origin/main',
        kind: 'remote',
        current: false,
      }).label,
    ).toContain('remote');
    expect(
      refChip({ name: 'main', fullName: 'refs/heads/main', kind: 'branch', current: true }).label,
    ).toContain('đang checkout');
  });

  it('gives every file change a letter and a word', () => {
    expect(changeKindOf('added')).toEqual({ letter: 'A', label: 'Thêm' });
    expect(changeKindOf('renamed').label).toBe('Đổi tên');
    expect(changeKindOf('weird')).toEqual({ letter: '?', label: 'weird' });
  });
});

describe('reflogActionText', () => {
  it('labels raw reflog actions in Vietnamese and keeps unknown ones', async () => {
    const { reflogActionText } =
      await import('../../src/screens/repositories/advanced/advanced-model');
    expect(reflogActionText('commit')).toBe('Commit');
    expect(reflogActionText('commit (amend)')).toBe('Commit (sửa commit (amend))');
    expect(reflogActionText('rebase (finish)')).toBe('Rebase (hoàn tất)');
    expect(reflogActionText('reset')).toBe('Reset');
    expect(reflogActionText('checkout')).toBe('Checkout');
    expect(reflogActionText('weird thing')).toBe('weird thing');
    expect(reflogActionText('commit (new)')).toBe('Commit (new)');
  });
});
