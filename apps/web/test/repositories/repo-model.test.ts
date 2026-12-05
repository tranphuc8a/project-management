import { describe, expect, it } from 'vitest';
import type { CloneJobDto, GitBranch, GitRepoState } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { mergeTabKeys, pickAdvancedTabs } from '../../src/screens/repositories/advanced-tabs';
import {
  branchOptions,
  buildCloneRequest,
  buildSyncRequest,
  buildTagRequest,
  cloneProgressView,
  cloneTargetPreview,
  deriveDirectoryName,
  describeCloneJobError,
  describeRepoError,
  describeRepoState,
  emptyCloneForm,
  emptySyncSelection,
  lastPageOf,
  localBranchNames,
  parseDepth,
  parseIsGitFilter,
  parseTagInput,
  remoteBranchNames,
  repoIdFromPath,
  repoKind,
  repoListParams,
  repoPath,
  syncBlocker,
  validateCloneForm,
  validateDirectoryName,
  validateGitUrl,
  validateOptionalGitUrl,
  validateRefName,
  validateRemoteName,
  validateRepoPath,
  validateTagForm,
  visibleCloneJobs,
  FINISHED_JOB_VISIBLE_MS,
} from '../../src/screens/repositories/repo-model';

describe('repository path', () => {
  it('needs an absolute path', () => {
    expect(validateRepoPath('/home/dev/app')).toEqual({ ok: true });
    expect(validateRepoPath('C:\\work\\app')).toEqual({ ok: true });
    expect(validateRepoPath('\\\\server\\share\\app')).toEqual({ ok: true });
    for (const bad of ['', '  ', 'app', './app', '~/app', '../app']) {
      expect(validateRepoPath(bad)).toMatchObject({ ok: false });
    }
    expect(validateRepoPath('/')).toMatchObject({ ok: false });
    expect(validateRepoPath('/tmp/a\u0000b')).toMatchObject({ ok: false });
    expect(validateRepoPath('/x'.repeat(2100))).toMatchObject({ ok: false });
  });
});

describe('git URL (mirrors the server INVALID_URL rules)', () => {
  it('accepts https, ssh, scp-like, file and absolute local paths', () => {
    const accepted: Array<[string, string]> = [
      ['https://github.com/acme/app.git', 'https'],
      ['ssh://git@host:2222/acme/app.git', 'ssh'],
      ['git@github.com:acme/app.git', 'scp'],
      ['file:///srv/git/app.git', 'file'],
      ['/srv/git/app.git', 'local'],
    ];
    for (const [url, kind] of accepted) {
      expect(validateGitUrl(url)).toEqual({ ok: true, kind });
    }
  });

  it('refuses credentials, helper transports, options and other schemes', () => {
    const refused = [
      '',
      '-oProxyCommand=evil',
      'ext::sh -c evil',
      'fd::17',
      'http://example.com/a.git',
      'git://example.com/a.git',
      'ftp://example.com/a.git',
      'https://user:pass@example.com/a.git',
      'https://token@example.com/a.git',
      'ssh://user:pass@example.com/a.git',
      'https://-evil.example.com/a.git',
      'https://exa%6dple.com/a.git',
      'https://example.com/a b.git',
      'relative/path',
      './relative',
      'just a sentence',
    ];
    for (const url of refused) expect(validateGitUrl(url).ok, url).toBe(false);
  });

  it('names the reason and treats a push URL as optional', () => {
    const result = validateGitUrl('https://user:pass@example.com/a.git');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('mật khẩu');
    expect(validateOptionalGitUrl('')).toEqual({ ok: true });
    expect(validateOptionalGitUrl('ext::x')).toMatchObject({ ok: false });
  });

  it('derives the folder name like git clone', () => {
    expect(deriveDirectoryName('https://github.com/acme/app.git')).toBe('app');
    expect(deriveDirectoryName('git@github.com:acme/my-repo.git/')).toBe('my-repo');
    expect(deriveDirectoryName('/srv/git/tools')).toBe('tools');
    expect(deriveDirectoryName('')).toBe('');
  });
});

describe('names', () => {
  it('validates one folder name', () => {
    expect(validateDirectoryName('')).toEqual({ ok: true });
    expect(validateDirectoryName('app')).toEqual({ ok: true });
    for (const bad of ['a/b', 'a\\b', '..', '.', '-x']) {
      expect(validateDirectoryName(bad)).toMatchObject({ ok: false });
    }
  });

  it('validates branch and tag names', () => {
    for (const good of ['main', 'feature/login', 'v1.2.0', 'fix_1']) {
      expect(validateRefName(good)).toEqual({ ok: true });
    }
    for (const bad of [
      '',
      '-x',
      'a b',
      'a..b',
      'a~1',
      'a^',
      'a:b',
      'a?',
      'a*',
      'a[',
      'a\\b',
      '/a',
      'a/',
      'a//b',
      'a.',
      'a.lock',
      '.hidden',
      'a/.b',
      '@',
      'a@{1}',
    ]) {
      expect(validateRefName(bad).ok, bad).toBe(false);
    }
  });

  it('validates a remote name', () => {
    expect(validateRemoteName('origin')).toEqual({ ok: true });
    expect(validateRemoteName('up-stream')).toEqual({ ok: true });
    for (const bad of ['', 'a b', 'a/b', '-x', 'a..b']) {
      expect(validateRemoteName(bad).ok, bad).toBe(false);
    }
  });

  it('parses depth and tags', () => {
    expect(parseDepth('')).toEqual({ ok: true, depth: null });
    expect(parseDepth(' 5 ')).toEqual({ ok: true, depth: 5 });
    for (const bad of ['0', '-1', '1.5', 'abc', '2000000']) {
      expect(parseDepth(bad).ok, bad).toBe(false);
    }
    expect(parseTagInput(' a, b,,a  ,c\nd')).toEqual(['a', 'b', 'c', 'd']);
    expect(parseTagInput('')).toEqual([]);
  });
});

describe('clone form', () => {
  const valid = {
    ...emptyCloneForm,
    url: 'git@github.com:acme/app.git',
    parentDir: '/home/dev/work',
  };

  it('reports every problem at once', () => {
    const errors = validateCloneForm({
      ...emptyCloneForm,
      url: 'http://x/a.git',
      parentDir: 'work',
      directoryName: '../x',
      branch: '-b',
      depth: '0',
    });
    expect(Object.keys(errors).sort()).toEqual(
      ['branch', 'depth', 'directoryName', 'parentDir', 'url'].sort(),
    );
    expect(validateCloneForm(valid)).toEqual({});
  });

  it('builds the smallest request: empty optional fields are left out', () => {
    expect(buildCloneRequest(valid)).toEqual({
      url: 'git@github.com:acme/app.git',
      parentDir: '/home/dev/work',
    });
    expect(
      buildCloneRequest({
        ...valid,
        directoryName: 'app2',
        branch: ' dev ',
        depth: '1',
        name: 'App',
        asProject: true,
      }),
    ).toEqual({
      url: 'git@github.com:acme/app.git',
      parentDir: '/home/dev/work',
      directoryName: 'app2',
      branch: 'dev',
      depth: 1,
      name: 'App',
      asProject: {},
    });
    expect(buildCloneRequest({ ...valid, url: '' })).toBeNull();
  });

  it('previews where the clone will land', () => {
    expect(cloneTargetPreview(valid)).toBe('/home/dev/work/app');
    expect(cloneTargetPreview({ ...valid, parentDir: '/w/', directoryName: 'x' })).toBe('/w/x');
    expect(cloneTargetPreview(emptyCloneForm)).toBeNull();
  });
});

const job = (patch: Partial<CloneJobDto> = {}): CloneJobDto => ({
  id: 'j1',
  state: 'running',
  url: 'https://***@github.com/acme/app.git',
  targetPath: '/w/app',
  branch: null,
  depth: null,
  progress: { phase: null, percent: null, message: null },
  startedAt: 1000,
  finishedAt: null,
  error: null,
  repo: null,
  project: null,
  projectError: null,
  ...patch,
});

describe('clone job', () => {
  it('shows progress per phase, and an indeterminate bar before git reports anything', () => {
    expect(cloneProgressView(job())).toEqual({ percent: null, label: 'Đang khởi động git clone…' });
    expect(
      cloneProgressView(
        job({ progress: { phase: 'Receiving objects', percent: 42, message: null } }),
      ),
    ).toEqual({ percent: 42, label: 'Receiving objects: 42%' });
    expect(
      cloneProgressView(
        job({ progress: { phase: 'Resolving deltas', percent: null, message: null } }),
      ),
    ).toEqual({ percent: null, label: 'Resolving deltas' });
    expect(
      cloneProgressView(job({ progress: { phase: 'x', percent: 250, message: null } })).percent,
    ).toBe(100);
    expect(cloneProgressView(job({ state: 'succeeded' }))).toEqual({
      percent: 100,
      label: 'Đã clone xong',
    });
    expect(cloneProgressView(job({ state: 'cancelled' })).label).toBe('Đã hủy');
    expect(cloneProgressView(job({ state: 'failed' })).label).toBe('Clone thất bại');
  });

  it('explains authentication and connection failures in Vietnamese with a hint', () => {
    const auth = describeCloneJobError(
      job({
        state: 'failed',
        error: { code: 'AUTH_FAILED', message: 'denied', stderr: ' Permission denied \n' },
      }),
    );
    expect(auth?.title).toBe('Remote từ chối xác thực');
    expect(auth?.hint).toContain('ssh key');
    expect(auth?.hint).toContain('credential helper');
    expect(auth?.hint).toContain('không lưu');
    expect(auth?.stderr).toBe('Permission denied');

    const codes: Array<[string, string]> = [
      ['REMOTE_UNREACHABLE', 'Không kết nối được remote'],
      ['TARGET_EXISTS', 'Thư mục đích đã tồn tại'],
      ['INVALID_URL', 'URL không hợp lệ hoặc không an toàn'],
      ['TIMEOUT', 'Quá thời gian chờ'],
      ['CANCELLED', 'Đã hủy clone'],
    ];
    for (const [code, title] of codes) {
      expect(describeCloneJobError(job({ error: { code, message: 'x' } }))?.title).toBe(title);
    }
    expect(describeCloneJobError(job())).toBeNull();
    expect(
      describeCloneJobError(job({ error: { code: 'OPERATION_FAILED', message: 'boom' } })),
    ).toMatchObject({
      title: 'Thao tác thất bại',
      description: 'Nội dung từ máy chủ: boom',
    });
  });

  it('maps request errors of the registry by their domain code', () => {
    const error = (errorCode: string) =>
      new ApiClientError(409, 'CONFLICT', 'server', { errorCode, stderr: ' e ' });
    expect(describeRepoError(error('REPO_PATH_CONFLICT')).title).toBe(
      'Thư mục này đã được đăng ký',
    );
    expect(describeRepoError(error('REPO_PATH_NOT_ALLOWED')).description).toContain('~/.ssh');
    expect(describeRepoError(error('REPO_PATH_INVALID')).title).toBe('Đường dẫn không hợp lệ');
    expect(describeRepoError(error('ALREADY_A_REPOSITORY')).title).toBe(
      'Thư mục đã là repository Git',
    );
    expect(describeRepoError(error('AUTH_FAILED')).stderr).toBe('e');
    expect(describeRepoError(new Error('boom')).description).toBe('Nội dung từ máy chủ: boom');
  });

  it('keeps running jobs, and finished ones only for a while and until dismissed', () => {
    const now = 10_000_000;
    const jobs = [
      job({ id: 'run', startedAt: 1 }),
      job({ id: 'fresh', state: 'succeeded', startedAt: 3, finishedAt: now - 1000 }),
      job({
        id: 'old',
        state: 'failed',
        startedAt: 2,
        finishedAt: now - FINISHED_JOB_VISIBLE_MS - 1,
      }),
      job({ id: 'gone', state: 'cancelled', startedAt: 4, finishedAt: now - 1000 }),
    ];
    expect(visibleCloneJobs(jobs, now, new Set(['gone'])).map((item) => item.id)).toEqual([
      'fresh',
      'run',
    ]);
  });
});

describe('repository list', () => {
  it('classifies a folder', () => {
    expect(repoKind({ isGit: true, exists: true })).toBe('git');
    expect(repoKind({ isGit: false, exists: true })).toBe('plain');
    expect(repoKind({ isGit: true, exists: false })).toBe('missing');
  });

  it('turns the list state into the server query (1-based page, empty filters omitted)', () => {
    expect(repoListParams({ search: ' ', isGit: 'all', tag: '', page: 1, pageSize: 25 })).toEqual({
      limit: 25,
      offset: 0,
    });
    expect(
      repoListParams({ search: ' app ', isGit: 'plain', tag: 'be', page: 3, pageSize: 10 }),
    ).toEqual({ limit: 10, offset: 20, query: 'app', isGit: false, tag: 'be' });
    expect(repoListParams({ search: '', isGit: 'git', tag: '', page: 0, pageSize: 10 })).toEqual({
      limit: 10,
      offset: 0,
      isGit: true,
    });
    expect(parseIsGitFilter('git')).toBe('git');
    expect(parseIsGitFilter('whatever')).toBe('all');
    expect(lastPageOf(0, 25)).toBe(1);
    expect(lastPageOf(51, 25)).toBe(3);
  });

  it('builds and reads detail paths', () => {
    expect(repoPath('r 1')).toBe('/repositories/r%201');
    expect(repoPath('r1', 'sync')).toBe('/repositories/r1?tab=sync');
    expect(repoPath('r1', 'changes')).toBe('/repositories/r1');
    expect(repoIdFromPath('/repositories/r%201')).toBe('r 1');
    expect(repoIdFromPath('/repositories/r1/')).toBe('r1');
    expect(repoIdFromPath('/repositories')).toBeNull();
    expect(repoIdFromPath('/repositories/')).toBeNull();
  });
});

const branch = (
  name: string,
  kind: 'local' | 'remote',
  extra: Partial<GitBranch> = {},
): GitBranch => ({
  name,
  fullName: kind === 'local' ? `refs/heads/${name}` : `refs/remotes/${name}`,
  kind,
  current: false,
  sha: 'a'.repeat(40),
  upstream: null,
  ahead: 0,
  behind: 0,
  gone: false,
  subject: '',
  ...extra,
});

describe('fetch, pull and push never guess', () => {
  const branches = [
    branch('main', 'local'),
    branch('dev', 'local'),
    branch('origin/main', 'remote'),
    branch('origin/feat/x', 'remote'),
    branch('origin/HEAD', 'remote'),
    branch('upstream/main', 'remote'),
  ];

  it('needs a remote for everything and a branch for pull and push', () => {
    expect(syncBlocker('fetch', emptySyncSelection)).toBe('Chọn remote.');
    expect(syncBlocker('pull', { ...emptySyncSelection, remote: 'origin' })).toBe('Chọn nhánh.');
    expect(syncBlocker('push', { ...emptySyncSelection, remote: 'origin' })).toBe('Chọn nhánh.');
    expect(syncBlocker('fetch', { ...emptySyncSelection, remote: 'origin' })).toBeNull();
    expect(
      syncBlocker('pull', { ...emptySyncSelection, remote: 'origin', branch: 'main' }),
    ).toBeNull();
    expect(syncBlocker('pull', { ...emptySyncSelection, branch: 'main' })).toBe('Chọn remote.');
  });

  it('builds no request without the choices (no fetch all, no bare pull or push)', () => {
    expect(buildSyncRequest('fetch', emptySyncSelection)).toBeNull();
    expect(buildSyncRequest('pull', { ...emptySyncSelection, remote: 'origin' })).toBeNull();
    expect(buildSyncRequest('push', { ...emptySyncSelection, remote: 'origin' })).toBeNull();
    expect(buildSyncRequest('pull', { ...emptySyncSelection, branch: 'main' })).toBeNull();
  });

  it('builds explicit requests', () => {
    const selection = { ...emptySyncSelection, remote: 'origin', branch: 'main' };
    expect(buildSyncRequest('fetch', { ...selection, branch: null })).toEqual({
      kind: 'fetch',
      input: { remote: 'origin', tags: false, prune: false },
    });
    expect(buildSyncRequest('fetch', { ...selection, tags: true, prune: true })).toEqual({
      kind: 'fetch',
      input: { remote: 'origin', branch: 'main', tags: true, prune: true },
    });
    expect(buildSyncRequest('pull', selection)).toEqual({
      kind: 'pull',
      input: { remote: 'origin', branch: 'main', mode: 'ff-only' },
    });
    expect(buildSyncRequest('pull', { ...selection, pullMode: 'rebase' })).toEqual({
      kind: 'pull',
      input: { remote: 'origin', branch: 'main', mode: 'rebase' },
    });
    expect(buildSyncRequest('push', { ...selection, setUpstream: true, tags: true })).toEqual({
      kind: 'push',
      input: { remote: 'origin', branch: 'main', setUpstream: true, tags: true },
    });
  });

  it('lists the branches of one remote as that remote knows them', () => {
    expect(remoteBranchNames(branches, 'origin')).toEqual(['feat/x', 'main']);
    expect(remoteBranchNames(branches, 'upstream')).toEqual(['main']);
    expect(remoteBranchNames(branches, null)).toEqual([]);
    expect(localBranchNames(branches)).toEqual(['dev', 'main']);
  });

  it('offers a typed branch name as a choice when it is valid and unlisted', () => {
    expect(branchOptions(['main'], '')).toEqual([{ value: 'main', label: 'main' }]);
    expect(branchOptions(['main'], 'main')).toEqual([{ value: 'main', label: 'main' }]);
    expect(branchOptions(['main'], 'new/x')).toEqual([
      { value: 'main', label: 'main' },
      { value: 'new/x', label: 'Dùng nhánh "new/x"' },
    ]);
    expect(branchOptions(['main'], 'bad name')).toEqual([{ value: 'main', label: 'main' }]);
  });
});

describe('tags', () => {
  it('needs a valid name, and a message when annotated', () => {
    const form = { name: 'v1', ref: '', message: '', annotated: false };
    expect(validateTagForm(form)).toEqual({});
    expect(validateTagForm({ ...form, name: 'a b' }).name).toBeDefined();
    expect(validateTagForm({ ...form, ref: '-x' }).ref).toBeDefined();
    expect(validateTagForm({ ...form, annotated: true }).message).toBeDefined();
    expect(validateTagForm({ ...form, annotated: true, message: 'release' })).toEqual({});
  });

  it('is lightweight without a message and annotated with one', () => {
    expect(
      buildTagRequest({ name: ' v1 ', ref: '', message: 'ignored', annotated: false }),
    ).toEqual({ name: 'v1' });
    expect(
      buildTagRequest({ name: 'v1', ref: 'main', message: ' release ', annotated: true }),
    ).toEqual({ name: 'v1', ref: 'main', message: 'release' });
  });
});

describe('repository in the middle of an operation', () => {
  const state = (patch: Partial<GitRepoState>): GitRepoState => ({
    state: 'idle',
    conflicted: false,
    canContinue: false,
    canSkip: false,
    canAbort: false,
    interactive: false,
    step: null,
    total: null,
    head: null,
    branch: null,
    onto: null,
    oursLabel: 'ours',
    theirsLabel: 'theirs',
    ...patch,
  });

  it('says nothing when idle or unknown', () => {
    expect(describeRepoState(null)).toBeNull();
    expect(describeRepoState(undefined)).toBeNull();
    expect(describeRepoState(state({}))).toBeNull();
  });

  it('names the operation, its step and whether conflicts remain', () => {
    const rebase = describeRepoState(
      state({ state: 'rebasing', conflicted: true, step: 2, total: 5 }),
    );
    expect(rebase?.title).toBe('Repository đang rebase dở (bước 2/5)');
    expect(rebase?.conflicted).toBe(true);
    expect(rebase?.description).toContain('xung đột');
    expect(describeRepoState(state({ state: 'merging' }))?.title).toBe('Repository đang merge dở');
    expect(describeRepoState(state({ state: 'cherry-picking' }))?.conflicted).toBe(false);
  });
});

describe('advanced tabs hook', () => {
  const tab = (key: string, extra: object = {}) => ({
    key,
    label: key,
    render: () => null,
    ...extra,
  });

  it('accepts the named or default export and drops invalid or duplicate tabs', () => {
    expect(pickAdvancedTabs(null)).toEqual([]);
    expect(pickAdvancedTabs({})).toEqual([]);
    expect(pickAdvancedTabs({ repositoryTabs: [tab('graph')] }).map((item) => item.key)).toEqual([
      'graph',
    ]);
    expect(pickAdvancedTabs({ default: [tab('a')] }).map((item) => item.key)).toEqual(['a']);
    const messy = [tab('a'), tab('a'), { key: 'b' }, null, tab('c')] as never;
    expect(pickAdvancedTabs({ repositoryTabs: messy }).map((item) => item.key)).toEqual(['a', 'c']);
  });

  it('places tabs by order without displacing the built-in ones', () => {
    const builtin = [
      { key: 'changes', order: 10 },
      { key: 'history', order: 20 },
      { key: 'danger', order: 90 },
    ];
    const merged = mergeTabKeys(builtin, [
      { key: 'graph', order: 15 },
      { key: 'conflicts' },
      { key: 'changes', order: 1 },
      { key: 'stash', order: 95 },
    ]);
    expect(merged.map((item) => item.key)).toEqual([
      'changes',
      'graph',
      'history',
      'danger',
      'stash',
      'conflicts',
    ]);
  });
});
