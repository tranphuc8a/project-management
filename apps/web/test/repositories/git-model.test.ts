import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GitBranchStatus, GitOperationDescription, GitStatus } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { setLanguagePreference } from '../../src/i18n';
import {
  areaTitles,
  changeKindLabels,
  commitCheck,
  confirmGate,
  confirmationReasonText,
  diffSpoken,
  pluralFiles,
  describeBranch,
  describeGitError,
  destructiveLabel,
  diffTargetFor,
  DESTRUCTIVE_OPERATIONS,
  entryKey,
  groupStatus,
  isDestructiveOperation,
  limitDiffRows,
  maskRemoteUrl,
  needsConfirmation,
  parseConfirmationFailure,
  parseUnifiedDiff,
  pathsToStage,
  pathsToUnstage,
  secondsUntilExpiry,
  subjectLength,
  syncText,
} from '../../src/screens/repositories/git-model';

const status = (overrides: Partial<GitStatus> = {}): GitStatus => ({
  branch: {
    name: 'main',
    oid: 'abcdef1234',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    detached: false,
  },
  staged: [],
  unstaged: [],
  untracked: [],
  conflicts: [],
  clean: true,
  ...overrides,
});

describe('parseUnifiedDiff', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 111..222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,3 +1,3 @@ function f()',
    ' keep',
    '-old line',
    '+new line',
    ' tail',
    '\\ No newline at end of file',
    'diff --git a/img.png b/img.png',
    'Binary files a/img.png and b/img.png differ',
    '',
  ].join('\n');

  it('numbers old and new lines and counts additions and deletions', () => {
    const [file, binary] = parseUnifiedDiff(patch);
    expect(file).toMatchObject({ path: 'src/a.ts', binary: false, additions: 1, deletions: 1 });
    expect(file?.lines.map((line) => [line.kind, line.oldNo, line.newNo, line.text])).toEqual([
      ['hunk', null, null, '@@ -1,3 +1,3 @@ function f()'],
      ['context', 1, 1, 'keep'],
      ['del', 2, null, 'old line'],
      ['add', null, 2, 'new line'],
      ['context', 3, 3, 'tail'],
      ['note', null, null, 'No newline at end of file'],
    ]);
    expect(binary).toMatchObject({ path: 'img.png', binary: true, lines: [] });
  });

  it('keeps content lines that look like headers inside a hunk', () => {
    const [file] = parseUnifiedDiff(
      ['diff --git a/x b/x', '@@ -1,2 +1,2 @@', '--- not a header', '+++ not a header'].join('\n'),
    );
    expect(file?.deletions).toBe(1);
    expect(file?.additions).toBe(1);
    expect(file?.lines.map((line) => line.text)).toEqual([
      '@@ -1,2 +1,2 @@',
      '-- not a header',
      '++ not a header',
    ]);
  });

  it('reads renames and a diff without file headers', () => {
    const [renamed] = parseUnifiedDiff(
      [
        'diff --git a/old.txt b/new.txt',
        'similarity index 100%',
        'rename from old.txt',
        'rename to new.txt',
      ].join('\n'),
    );
    expect(renamed).toMatchObject({ path: 'new.txt', oldPath: 'old.txt' });
    const [bare] = parseUnifiedDiff('@@ -0,0 +1 @@\n+only');
    expect(bare).toMatchObject({ path: '', additions: 1 });
  });

  it('returns nothing for an empty patch and limits rows', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
    const rows = Array.from({ length: 10 }, (_, index) => index);
    expect(limitDiffRows(rows, 4)).toEqual({ rows: [0, 1, 2, 3], hidden: 6 });
    expect(limitDiffRows(rows, 40)).toEqual({ rows, hidden: 0 });
  });
});

describe('parseUnifiedDiff of an untracked (new) file', () => {
  const header = ['diff --git a/new file.txt b/new file.txt', 'new file mode 100644'];

  it('reads every line as an added line numbered from 1, with nothing on the old side', () => {
    const [file] = parseUnifiedDiff(
      [
        ...header,
        '--- /dev/null',
        '+++ b/new file.txt',
        '@@ -0,0 +1,2 @@',
        '+one',
        '+two',
        '',
      ].join('\n'),
    );
    expect(file).toMatchObject({
      path: 'new file.txt',
      oldPath: null,
      binary: false,
      additions: 2,
      deletions: 0,
    });
    expect(file?.lines.map((line) => [line.kind, line.oldNo, line.newNo, line.text])).toEqual([
      ['hunk', null, null, '@@ -0,0 +1,2 @@'],
      ['add', null, 1, 'one'],
      ['add', null, 2, 'two'],
    ]);
  });

  it('keeps the carriage return of CRLF lines and the missing-final-newline note', () => {
    const [file] = parseUnifiedDiff(
      [
        ...header,
        '--- /dev/null',
        '+++ b/x',
        '@@ -0,0 +1,2 @@',
        '+a\r',
        '+b',
        '\\ No newline at end of file',
        '',
      ].join('\n'),
    );
    expect(file?.lines.map((line) => [line.kind, line.text])).toEqual([
      ['hunk', '@@ -0,0 +1,2 @@'],
      ['add', 'a\r'],
      ['add', 'b'],
      ['note', 'No newline at end of file'],
    ]);
  });

  it('gives an empty new file a file entry without rows, and a binary one the binary flag', () => {
    expect(parseUnifiedDiff(`${header.join('\n')}\n`)[0]).toMatchObject({
      path: 'new file.txt',
      lines: [],
      binary: false,
    });
    const binary = parseUnifiedDiff(
      [...header, 'Binary files /dev/null and b/new file.txt differ', ''].join('\n'),
    );
    expect(binary[0]).toMatchObject({ binary: true, lines: [] });
  });

  it('survives a name with a quote or non-ASCII letters', () => {
    const [file] = parseUnifiedDiff(
      [
        'diff --git a/thư mục/tệp "mới".txt b/thư mục/tệp "mới".txt',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/thư mục/tệp "mới".txt',
        '@@ -0,0 +1 @@',
        '+x',
        '',
      ].join('\n'),
    );
    expect(file?.path).toBe('thư mục/tệp "mới".txt');
    expect(file?.additions).toBe(1);
  });
});

describe('status grouping', () => {
  const current = status({
    staged: [
      { path: 'a.ts', kind: 'modified' },
      { path: 'b.ts', kind: 'renamed', originalPath: 'c.ts' },
    ],
    unstaged: [{ path: 'd.ts', kind: 'deleted' }],
    untracked: ['e.txt'],
    conflicts: [{ path: 'f.ts', code: 'UU' }],
    clean: false,
  });
  const grouped = groupStatus(current);

  it('groups by area with kind labels and keeps rename origins', () => {
    expect(grouped.total).toBe(5);
    expect(grouped.staged[1]).toMatchObject({
      area: 'staged',
      originalPath: 'c.ts',
      kind: 'renamed',
    });
    expect(grouped.untracked[0]).toMatchObject({
      area: 'untracked',
      kind: 'untracked',
      path: 'e.txt',
    });
    expect(grouped.conflict[0]).toMatchObject({ kind: 'conflict', code: 'UU' });
  });

  it('stages unstaged and untracked files but never conflicts', () => {
    expect(pathsToStage(grouped)).toEqual(['d.ts', 'e.txt']);
    expect(pathsToUnstage(grouped)).toEqual(['a.ts', 'b.ts']);
  });

  it('opens staged files against HEAD and the rest against the index', () => {
    expect(diffTargetFor(grouped.staged[0]!)).toEqual({ path: 'a.ts', staged: true });
    expect(diffTargetFor(grouped.unstaged[0]!)).toEqual({ path: 'd.ts', staged: false });
    expect(entryKey(grouped.untracked[0]!)).toBe('untracked:e.txt');
  });
});

describe('branch text', () => {
  const branch = (overrides: Partial<GitBranchStatus> = {}): GitBranchStatus => ({
    ...status().branch,
    ...overrides,
  });

  it('names a detached HEAD', () => {
    expect(describeBranch(branch({ name: null, detached: true }))).toBe(
      'HEAD tách rời tại abcdef1',
    );
    expect(describeBranch(branch())).toBe('main');
  });

  it('describes sync with the upstream in words', () => {
    expect(syncText(branch())).toBe('Đồng bộ với origin/main');
    expect(syncText(branch({ ahead: 2, behind: 1 }))).toBe(
      'đi trước 2 commit, phía sau 1 commit so với origin/main',
    );
    expect(syncText(branch({ upstream: null }))).toBe('Chưa có upstream');
  });
});

describe('commit rules', () => {
  const staged = status({ staged: [{ path: 'a', kind: 'added' }], clean: false });

  it('needs staged files, a message and no conflicts', () => {
    expect(commitCheck(status(), 'msg')).toMatchObject({ ok: false });
    expect(commitCheck(staged, '   ')).toMatchObject({
      ok: false,
      reason: 'Nhập thông điệp commit.',
    });
    expect(commitCheck({ ...staged, conflicts: [{ path: 'x', code: 'UU' }] }, 'msg')).toMatchObject(
      { ok: false },
    );
    expect(commitCheck(staged, 'feat: x')).toEqual({ ok: true });
    // An empty commit is allowed on request, but a message and a clean index of conflicts stay required.
    expect(commitCheck(status(), 'msg', { allowEmpty: true })).toEqual({ ok: true });
    expect(commitCheck(status(), '  ', { allowEmpty: true })).toMatchObject({ ok: false });
  });

  it('measures the first line only', () => {
    expect(subjectLength('title\n\nbody body body')).toBe(5);
  });
});

describe('destructive operations', () => {
  const description = (
    overrides: Partial<GitOperationDescription> = {},
  ): GitOperationDescription => ({
    operation: 'resetHard',
    destructive: true,
    summary: 'Reset cứng',
    affectedFiles: ['a.ts'],
    consequences: ['Mất thay đổi'],
    confirmationToken: 'tok',
    expiresAt: new Date(100_000).toISOString(),
    ...overrides,
  });

  it('classifies the destructive operations (incl. remote removal, pull by rebase) and names their buttons', () => {
    expect([...DESTRUCTIVE_OPERATIONS].sort()).toEqual(
      [
        'amend',
        'checkoutForce',
        'cleanUntracked',
        'deleteBranchForce',
        'discardChanges',
        'forcePush',
        'pullRebase',
        'rebase',
        'rebaseInteractive',
        'remoteRemove',
        'resetHard',
        'resetMixed',
        'resetSoft',
        'stashDrop',
      ].sort(),
    );
    expect(isDestructiveOperation('discardChanges')).toBe(true);
    expect(isDestructiveOperation('commit')).toBe(false);
    for (const operation of DESTRUCTIVE_OPERATIONS) {
      expect(destructiveLabel(operation)).not.toBe('Thực hiện');
    }
  });

  it('asks for confirmation exactly when the description is destructive', () => {
    expect(needsConfirmation(description())).toBe(true);
    expect(needsConfirmation(description({ destructive: false, confirmationToken: null }))).toBe(
      false,
    );
  });

  it('gates the confirm button on a live token', () => {
    expect(confirmGate(description(), 50_000)).toEqual({ ok: true });
    expect(confirmGate(description(), 100_000)).toEqual({ ok: false, reason: 'expired' });
    expect(confirmGate(description({ confirmationToken: null }), 0)).toEqual({
      ok: false,
      reason: 'no_token',
    });
    expect(confirmGate(description({ destructive: false, confirmationToken: null }), 0)).toEqual({
      ok: true,
    });
    expect(secondsUntilExpiry(description(), 91_500)).toBe(9);
    expect(secondsUntilExpiry(description({ expiresAt: null }), 0)).toBeNull();
  });

  it('reads a refused confirmation with the fresh description, and nothing else', () => {
    const fresh = description({ summary: 'Mới', confirmationToken: 'tok2' });
    const refused = new ApiClientError(412, 'CONFIRMATION_REQUIRED', 'x', {
      errorCode: 'CONFIRMATION_REQUIRED',
      reason: 'stale',
      description: fresh,
    });
    expect(parseConfirmationFailure(refused)).toEqual({ reason: 'stale', description: fresh });
    const bare = new ApiClientError(412, 'CONFIRMATION_REQUIRED', 'x', { reason: 'weird' });
    expect(parseConfirmationFailure(bare)).toEqual({ reason: null, description: null });
    expect(parseConfirmationFailure(new ApiClientError(409, 'CONFLICT', 'x'))).toBeNull();
    expect(parseConfirmationFailure(new Error('x'))).toBeNull();
  });
});

describe('error mapping', () => {
  const failure = (
    status: number,
    code: ApiClientError['code'],
    details: Record<string, unknown>,
  ) => new ApiClientError(status, code, 'server says', details);

  it('lists the files of a dirty working tree', () => {
    const result = describeGitError(
      failure(409, 'CONFLICT', { errorCode: 'DIRTY_WORKING_TREE', files: ['a.ts', 'b.ts'] }),
    );
    expect(result).toMatchObject({ kind: 'dirty', files: ['a.ts', 'b.ts'] });
  });

  it('shows git stderr of a failed operation', () => {
    const result = describeGitError(
      failure(409, 'CONFLICT', {
        errorCode: 'OPERATION_FAILED',
        exitCode: 1,
        stderr: ' rejected non-fast-forward \n',
      }),
    );
    expect(result).toMatchObject({ kind: 'operation_failed', stderr: 'rejected non-fast-forward' });
  });

  it('maps the remaining domain codes', () => {
    const kinds: Array<[string, number, ApiClientError['code']]> = [
      ['NOT_A_REPOSITORY', 409, 'CONFLICT'],
      ['NOTHING_TO_COMMIT', 409, 'CONFLICT'],
      ['PATH_NOT_ALLOWED', 403, 'PATH_NOT_ALLOWED'],
      ['REF_NOT_FOUND', 404, 'NOT_FOUND'],
      ['REMOTE_NOT_FOUND', 404, 'NOT_FOUND'],
      ['TIMEOUT', 504, 'INTERNAL_ERROR'],
      ['GIT_UNAVAILABLE', 503, 'INTERNAL_ERROR'],
    ];
    expect(
      kinds.map(
        ([code, status, api]) => describeGitError(failure(status, api, { errorCode: code })).kind,
      ),
    ).toEqual([
      'not_repository',
      'nothing_to_commit',
      'path',
      'ref_not_found',
      'remote_not_found',
      'timeout',
      'git_unavailable',
    ]);
    expect(describeGitError(new ApiClientError(404, 'NOT_FOUND', 'x')).kind).toBe('not_found');

    const network: Array<[string, number, ApiClientError['code'], string]> = [
      ['AUTH_FAILED', 502, 'INTERNAL_ERROR', 'auth_failed'],
      ['REMOTE_UNREACHABLE', 502, 'INTERNAL_ERROR', 'remote_unreachable'],
      ['INVALID_URL', 422, 'VALIDATION_FAILED', 'invalid_url'],
      ['REMOTE_REQUIRED', 422, 'VALIDATION_FAILED', 'remote_required'],
      ['BRANCH_REQUIRED', 422, 'VALIDATION_FAILED', 'branch_required'],
      ['BRANCH_NOT_FOUND', 404, 'NOT_FOUND', 'branch_not_found'],
      ['TAG_NOT_FOUND', 404, 'NOT_FOUND', 'tag_not_found'],
      ['ALREADY_EXISTS', 409, 'CONFLICT', 'already_exists'],
    ];
    for (const [code, status, api, kind] of network) {
      expect(describeGitError(failure(status, api, { errorCode: code })).kind).toBe(kind);
    }
    const auth = describeGitError(
      failure(502, 'INTERNAL_ERROR', { errorCode: 'AUTH_FAILED', stderr: ' denied \n' }),
    );
    expect(auth.description).toContain('ssh key');
    expect(auth.description).toContain('không lưu');
    expect(auth.stderr).toBe('denied');
    // Anything the table does not know keeps the server text, labelled as such.
    expect(describeGitError(new Error('boom'))).toMatchObject({
      kind: 'other',
      description: 'Nội dung từ máy chủ: boom',
    });
  });
});

describe('remote URLs', () => {
  it('masks credentials whatever reaches the page', () => {
    expect(maskRemoteUrl('https://user:pass@github.com/a/b.git')).toBe(
      'https://***@github.com/a/b.git',
    );
    expect(maskRemoteUrl('https://***@github.com/a/b.git')).toBe('https://***@github.com/a/b.git');
    expect(maskRemoteUrl('git@github.com:a/b.git')).toBe('git@github.com:a/b.git');
    expect(maskRemoteUrl(null)).toBe('—');
  });
});

describe('English wording', () => {
  beforeEach(() => setLanguagePreference('en'));
  afterEach(() => setLanguagePreference('vi'));

  const base = { ...status().branch };

  it('words branch, sync and commit rules in English', () => {
    expect(describeBranch({ ...base, name: null, detached: true })).toBe(
      'Detached HEAD at abcdef1',
    );
    expect(syncText(base)).toBe('In sync with origin/main');
    expect(syncText({ ...base, ahead: 1 })).toBe('1 commit ahead of origin/main');
    expect(syncText({ ...base, behind: 3 })).toBe('3 commits behind origin/main');
    expect(syncText({ ...base, ahead: 2, behind: 1 })).toBe('2 ahead, 1 behind origin/main');
    expect(syncText({ ...base, upstream: null })).toBe('No upstream yet');
    expect(commitCheck(status(), 'm')).toEqual({ ok: false, reason: 'No files are staged yet.' });
    expect(pluralFiles(1)).toBe('1 file');
    expect(pluralFiles(2)).toBe('2 files');
  });

  it('translates the label tables when read', () => {
    expect(changeKindLabels.typechange).toBe('Type changed');
    expect(areaTitles.unstaged).toBe('Unstaged');
    expect(diffSpoken.add).toBe('Added: ');
    expect(diffSpoken.context).toBe('');
    expect(confirmationReasonText.expired).toBe('The confirmation code has expired.');
    expect(destructiveLabel('resetHard')).toBe('Hard reset (reset --hard)');
  });

  it('describes Git failures from the dictionary and keeps files and stderr', () => {
    const failure = (code: string, details: Record<string, unknown>) =>
      new ApiClientError(409, 'CONFLICT', 'server says', { errorCode: code, ...details });
    expect(describeGitError(failure('DIRTY_WORKING_TREE', { files: ['a.ts'] }))).toMatchObject({
      kind: 'dirty',
      title: 'The working tree has uncommitted changes',
      files: ['a.ts'],
    });
    expect(describeGitError(failure('AUTH_FAILED', { stderr: ' denied ' }))).toMatchObject({
      kind: 'auth_failed',
      stderr: 'denied',
    });
    expect(describeGitError(failure('INVALID_ARGUMENT', {})).description).toBe('server says');
    expect(describeGitError(new ApiClientError(404, 'NOT_FOUND', 'gone'))).toMatchObject({
      kind: 'not_found',
      title: 'No longer exists',
    });
    expect(describeGitError(failure('SOMETHING_NEW', {}))).toMatchObject({
      kind: 'other',
      description: 'Message from the server: server says',
    });
  });
});
