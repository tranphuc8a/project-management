import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  GitCommitDetail,
  GitCompare,
  GitConflicts,
  GitGraph,
  GitOperationDescription,
  GitOperationResult,
  GitReflog,
  GitRepoState,
  GitStashEntry,
  RepoDto,
} from '@dwp/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';

type ErrorBody = {
  code: string;
  message: string;
  details?: Record<string, unknown> & {
    errorCode?: string;
    repoState?: GitRepoState;
    conflicts?: Array<{ path: string; code: string; kind: string }>;
    problems?: string[];
    description?: GitOperationDescription;
  };
};

describe('advanced git API routes', () => {
  let fixture: ApiFixture;
  let root: string;
  let repoId: string;
  const cleanups: string[] = [];

  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);
  const data = <T>(response: LightMyRequestResponse): T => response.json().data as T;
  const errorOf = (response: LightMyRequestResponse) => response.json().error as ErrorBody;
  const viaRepo = (suffix: string) => `/api/v1/repos/${repoId}/git/${suffix}`;
  const viaProject = (suffix: string) => `/api/v1/projects/${fixture.projectId}/git/${suffix}`;

  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        LC_ALL: 'C',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const commit = async (files: Record<string, string>, message: string): Promise<string> => {
    for (const [name, content] of Object.entries(files)) await writeFile(join(root, name), content);
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD').trim();
  };
  const read = (name: string) => readFile(join(root, name), 'utf8');
  const subjects = (...range: string[]) =>
    git('log', '--format=%s', ...range)
      .trim()
      .split('\n');

  async function ok<T>(response: Promise<LightMyRequestResponse>, status = 200): Promise<T> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(status);
    return data<T>(result);
  }

  /** describe → execute with the token, the way the UI does it. */
  async function confirmed(
    prefix: (suffix: string) => string,
    request: Record<string, unknown>,
  ): Promise<LightMyRequestResponse> {
    const described = await ok<GitOperationDescription>(
      api('POST', prefix('operations/describe'), request),
    );
    return api('POST', prefix('operations/execute'), {
      ...request,
      confirmation: { token: described.confirmationToken },
    });
  }

  beforeEach(async () => {
    fixture = await createApiFixture();
    root = fixture.projectPath;
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test User');
    git('config', 'user.email', 'test@example.com');
    git('config', 'commit.gpgsign', 'false');
    await commit({ '.gitignore': 'linked-outside\n', 'f.txt': 'base\n', 'h.txt': 'h\n' }, 'base');
    repoId = (await ok<RepoDto>(api('GET', `/api/v1/projects/${fixture.projectId}/repo`))).id;
  });

  afterEach(async () => {
    await fixture.close();
    await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it('serves the same read models on /repos and /projects', async () => {
    git('switch', '-q', '-c', 'topic');
    const t1 = await commit({ 'f.txt': 'topic\n' }, 't1');
    git('switch', '-q', 'main');
    const m1 = await commit({ 'm.txt': 'm\n' }, 'm1');
    git('merge', '-q', '--no-ff', '-m', 'merge topic', 'topic');
    git('tag', 'v1', m1);

    for (const prefix of [viaRepo, viaProject]) {
      const graph = await ok<GitGraph>(api('GET', `${prefix('graph')}?all=true&limit=2`));
      expect(graph.commits).toHaveLength(2);
      expect(graph.commits[0]).toMatchObject({ subject: 'merge topic', lane: 0 });
      expect(graph.commits[0]?.parentLanes).toHaveLength(2);
      expect(graph.hasMore).toBe(true);
      const next = await ok<GitGraph>(
        api('GET', `${prefix('graph')}?all=true&limit=50&cursor=${graph.nextCursor}`),
      );
      expect([...graph.commits, ...next.commits].map((entry) => entry.subject).sort()).toEqual(
        ['base', 'm1', 'merge topic', 't1'].sort(),
      );
      const byBranch = await ok<GitGraph>(api('GET', `${prefix('graph')}?branches=topic`));
      expect(byBranch.commits.map((entry) => entry.subject)).toEqual(['t1', 'base']);

      const detail = await ok<GitCommitDetail>(api('GET', prefix(`commits/${t1}`)));
      expect(detail).toMatchObject({ subject: 't1', stats: { files: 1 } });
      expect(detail.patch).toContain('+topic');
      // `stats=true` adds "files +added -deleted" per commit, the same numbers as the detail.
      const withStats = await ok<GitGraph>(api('GET', `${prefix('graph')}?all=true&stats=true`));
      expect(withStats.commits.find((entry) => entry.subject === 't1')?.stats).toEqual(
        detail.stats,
      );
      expect(
        withStats.commits.find((entry) => entry.subject === 'merge topic')?.stats,
      ).toMatchObject({
        files: 1,
      });
      expect(graph.commits[0]?.stats).toBeUndefined();

      expect((await api('GET', `${prefix('compare')}?base=missing-ref&head=main`)).statusCode).toBe(
        404,
      );
      const compare = await ok<GitCompare>(
        api('GET', `${prefix('compare')}?base=${t1}&head=${m1}`),
      );
      expect(compare.ahead).toBeGreaterThan(0);

      const reflog = await ok<GitReflog>(api('GET', `${prefix('reflog')}?limit=3`));
      expect(reflog.entries[0]?.action).toBe('merge topic');
      expect(await ok<GitRepoState>(api('GET', prefix('state')))).toMatchObject({ state: 'idle' });
      expect(await ok<GitStashEntry[]>(api('GET', prefix('stash')))).toEqual([]);
    }
    // Validation: bad query values are 400 with the usual issues payload.
    const bad = await api('GET', `${viaRepo('graph')}?limit=9999`);
    expect(bad.statusCode).toBe(400);
    expect((await api('GET', viaRepo('commits/zzzz'))).statusCode).toBe(404);
    expect((await api('GET', '/api/v1/repos/nope/git/state')).statusCode).toBe(404);
  });

  it('merge conflict: 409 CONFLICTS with state, writes are blocked, resolve, continue', async () => {
    git('switch', '-q', '-c', 'topic');
    await commit({ 'f.txt': 'topic\n', 'h.txt': 'h topic\n' }, 't1');
    git('switch', '-q', 'main');
    await commit({ 'f.txt': 'main\n', 'h.txt': 'h main\n' }, 'm1');

    const conflict = await api('POST', viaRepo('merge'), { ref: 'topic' });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(errorOf(conflict)).toMatchObject({
      code: 'CONFLICT',
      details: {
        errorCode: 'CONFLICTS',
        repoState: { state: 'merging', conflicted: true, canAbort: true },
        conflicts: [
          { path: 'f.txt', code: 'UU', kind: 'both-modified' },
          { path: 'h.txt', code: 'UU', kind: 'both-modified' },
        ],
      },
    });

    // The same state through the project route, and the three sides through /conflicts.
    expect(await ok<GitRepoState>(api('GET', viaProject('state')))).toMatchObject({
      state: 'merging',
    });
    const conflicts = await ok<GitConflicts>(api('GET', viaProject('conflicts')));
    expect(conflicts.files.find((file) => file.path === 'f.txt')).toMatchObject({
      base: { content: 'base\n' },
      ours: { content: 'main\n' },
      theirs: { content: 'topic\n' },
      merged: { hasMarkers: true },
    });

    for (const [suffix, body] of [
      ['commit', { message: 'x' }],
      ['merge', { ref: 'topic' }],
      ['stash', {}],
      ['checkout', { ref: 'topic' }],
    ] as const) {
      const blocked = await api('POST', viaRepo(suffix), body);
      expect(blocked.statusCode, suffix).toBe(409);
      expect(errorOf(blocked).details).toMatchObject({
        errorCode: 'OPERATION_IN_PROGRESS',
        repoState: { state: 'merging' },
      });
    }
    const early = await api('POST', viaRepo('continue'));
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).details?.errorCode).toBe('CONFLICTS');

    const markers = await api('POST', viaRepo('resolve'), {
      path: 'f.txt',
      resolution: 'manual',
      content: '<<<<<<< x\n',
    });
    expect(markers.statusCode).toBe(422);
    expect(errorOf(markers).details).toMatchObject({
      errorCode: 'CONFLICT_MARKERS_REMAIN',
      lines: 1,
    });
    expect(
      (await api('POST', viaRepo('resolve'), { path: 'f.txt', resolution: 'manual' })).statusCode,
    ).toBe(400);
    expect(
      (await api('POST', viaRepo('resolve'), { path: 'nope.txt', resolution: 'ours' })).statusCode,
    ).toBe(404);
    expect(
      (await api('POST', viaRepo('resolve'), { path: '../outside', resolution: 'ours' }))
        .statusCode,
    ).toBe(403);

    await ok(
      api('POST', viaRepo('resolve'), { path: 'f.txt', resolution: 'manual', content: 'merged\n' }),
    );
    const last = await ok<GitOperationResult>(
      api('POST', viaProject('resolve'), { path: 'h.txt', resolution: 'theirs' }),
    );
    expect(last.repoState).toMatchObject({ state: 'merging', canContinue: true });
    const done = await ok<GitOperationResult>(api('POST', viaRepo('continue')));
    expect(done.repoState?.state).toBe('idle');
    expect(await read('f.txt')).toBe('merged\n');
    expect(await read('h.txt')).toBe('h topic\n');
    const graph = await ok<GitGraph>(api('GET', viaRepo('graph')));
    expect(graph.commits[0]?.parents).toHaveLength(2);
    expect((await api('POST', viaRepo('abort'))).statusCode).toBe(409);
  });

  it('cherry-pick, revert and abort over the API', async () => {
    git('switch', '-q', '-c', 'topic');
    const t1 = await commit({ 'f.txt': 'topic\n' }, 't1 f');
    const t2 = await commit({ 'g.txt': 'g\n' }, 't2 g');
    git('switch', '-q', 'main');
    await commit({ 'f.txt': 'main\n' }, 'm1');

    const clash = await api('POST', viaProject('cherry-pick'), { shas: [t1, t2] });
    expect(clash.statusCode).toBe(409);
    expect(errorOf(clash).details).toMatchObject({
      errorCode: 'CONFLICTS',
      repoState: { state: 'cherry-picking', canSkip: true },
    });
    expect((await ok<GitOperationResult>(api('POST', viaProject('abort')))).repoState?.state).toBe(
      'idle',
    );
    expect(git('status', '--porcelain').trim()).toBe('');

    const picked = await ok<GitOperationResult>(
      api('POST', viaRepo('cherry-pick'), { shas: [t2] }),
    );
    expect(picked.repoState?.state).toBe('idle');
    expect(subjects('-1')).toEqual(['t2 g']);
    await ok(api('POST', viaRepo('revert'), { sha: t2 }));
    expect(subjects('-1')[0]).toContain('Revert');
    expect(existsSync(join(root, 'g.txt'))).toBe(false);
    expect((await api('POST', viaRepo('cherry-pick'), { shas: [] })).statusCode).toBe(400);
  });

  it('interactive rebase: validation, describe/execute with a token, result, scratch cleanup', async () => {
    const shas: string[] = [];
    for (const n of [1, 2, 3, 4]) shas.push(await commit({ [`${n}.txt`]: `${n}\n` }, `c${n}`));
    const base = git('rev-parse', 'HEAD~4').trim();
    const [c1, c2, c3, c4] = shas as [string, string, string, string];
    const before = git('rev-parse', 'HEAD').trim();
    const plan = [
      { action: 'pick', sha: c2 },
      { action: 'pick', sha: c1 },
      { action: 'fixup', sha: c3 },
      { action: 'reword', sha: c4, message: 'four, renamed' },
    ];

    const invalid = await api('POST', viaRepo('rebase/interactive'), {
      onto: base,
      todo: [{ action: 'pick', sha: c1 }],
    });
    expect(invalid.statusCode).toBe(422);
    expect(errorOf(invalid).details?.errorCode).toBe('REBASE_TODO_INVALID');
    expect(errorOf(invalid).details?.problems?.join('\n')).toContain('missing');

    const noToken = await api('POST', viaRepo('rebase/interactive'), { onto: base, todo: plan });
    expect(noToken.statusCode).toBe(412);
    const description = errorOf(noToken).details?.description;
    expect(description?.destructive).toBe(true);
    expect(description?.consequences.join('\n')).toContain('combined into');
    expect(git('rev-parse', 'HEAD').trim()).toBe(before);

    const wrong = await api('POST', viaRepo('rebase/interactive'), {
      onto: base,
      todo: plan,
      confirmation: { token: 'bad' },
    });
    expect(wrong.statusCode).toBe(412);
    expect(git('rev-parse', 'HEAD').trim()).toBe(before);

    const result = await ok<GitOperationResult>(
      api('POST', viaRepo('rebase/interactive'), {
        onto: base,
        todo: plan,
        confirmation: { token: description?.confirmationToken },
      }),
    );
    expect(result.repoState?.state).toBe('idle');
    expect(subjects(`${base}..HEAD`)).toEqual(['four, renamed', 'c1', 'c2']);
    expect(existsSync(join(root, '.git', 'dwp-rebase'))).toBe(false);
    // Reusing the token fails: single use.
    const reused = await api('POST', viaRepo('rebase/interactive'), {
      onto: base,
      todo: plan,
      confirmation: { token: description?.confirmationToken },
    });
    // The history was rewritten, so the old todo no longer matches the range (or the token is spent).
    expect([412, 422]).toContain(reused.statusCode);
  });

  it('interactive rebase conflict leaves the repo rebasing; continue/abort over the API', async () => {
    const one = await commit({ 'f.txt': 'one\n' }, 'one');
    const two = await commit({ 'f.txt': 'two\n' }, 'two');
    const base = git('rev-parse', 'HEAD~2').trim();
    const request = {
      operation: 'rebaseInteractive',
      onto: base,
      todo: [
        { action: 'pick', sha: two },
        { action: 'pick', sha: one },
      ],
    };
    const stopped = await confirmed(viaProject, request);
    expect(stopped.statusCode, stopped.body).toBe(409);
    expect(errorOf(stopped).details).toMatchObject({
      errorCode: 'CONFLICTS',
      repoState: { state: 'rebasing', interactive: true, conflicted: true },
    });
    expect(await ok<GitRepoState>(api('GET', viaRepo('state')))).toMatchObject({
      state: 'rebasing',
    });
    const aborted = await ok<GitOperationResult>(api('POST', viaRepo('abort')));
    expect(aborted.repoState?.state).toBe('idle');
    expect(git('rev-parse', 'HEAD').trim()).toBe(two);
    expect(git('status', '--porcelain').trim()).toBe('');
  });

  it('stash over the API including a token-protected drop', async () => {
    await writeFile(join(root, 'f.txt'), 'wip\n');
    await writeFile(join(root, 'u.txt'), 'u\n');
    const pushed = await ok<GitOperationResult>(
      api('POST', viaRepo('stash'), { message: 'my wip', includeUntracked: true }),
    );
    expect(pushed.operation).toBe('stashPush');
    const list = await ok<GitStashEntry[]>(api('GET', viaProject('stash')));
    expect(list[0]?.message).toContain('my wip');
    const detail = await ok<{ files: Array<{ path: string }>; untracked: string[] }>(
      api('GET', viaRepo('stash/0')),
    );
    expect(detail.files.map((file) => file.path)).toEqual(['f.txt']);
    expect(detail.untracked).toEqual(['u.txt']);
    expect((await api('GET', viaRepo('stash/9'))).statusCode).toBe(404);

    await ok(api('POST', viaRepo('stash/apply'), { index: 0 }));
    expect(await read('f.txt')).toBe('wip\n');
    git('checkout', '--', '.');
    git('clean', '-fdq');

    const refused = await api('POST', viaRepo('stash/drop'), { index: 0 });
    expect(refused.statusCode).toBe(412);
    expect(errorOf(refused).details?.description?.affectedFiles).toContain('f.txt');
    expect((await ok<GitStashEntry[]>(api('GET', viaRepo('stash')))).length).toBe(1);
    await ok(
      api('POST', viaRepo('stash/drop'), {
        index: 0,
        confirmation: { token: errorOf(refused).details?.description?.confirmationToken },
      }),
    );
    expect(await ok<GitStashEntry[]>(api('GET', viaRepo('stash')))).toEqual([]);
    expect((await api('POST', viaRepo('stash'), {})).statusCode).toBe(409);
  });

  it('reset needs a token for every mode and leaves the repo untouched without it; reflog shows the way back', async () => {
    const second = await commit({ 'a.txt': 'a\n' }, 'second');
    const third = await commit({ 'b.txt': 'b\n' }, 'third');
    const first = git('rev-parse', 'HEAD~2').trim();
    for (const mode of ['soft', 'mixed', 'hard']) {
      const refused = await api('POST', viaRepo('reset'), { ref: first, mode });
      expect(refused.statusCode, mode).toBe(412);
      expect(errorOf(refused).details?.errorCode).toBe('CONFIRMATION_REQUIRED');
      expect(git('rev-parse', 'HEAD').trim()).toBe(third);
    }
    const refused = await api('POST', viaRepo('reset'), { ref: first, mode: 'mixed' });
    const token = errorOf(refused).details?.description?.confirmationToken;
    await ok(api('POST', viaRepo('reset'), { ref: first, mode: 'mixed', confirmation: { token } }));
    expect(git('rev-parse', 'HEAD').trim()).toBe(first);
    expect(git('status', '--porcelain').trim().split('\n').sort()).toEqual([
      '?? a.txt',
      '?? b.txt',
    ]);
    const reflog = await ok<GitReflog>(api('GET', viaRepo('reflog')));
    expect(reflog.entries.map((entry) => entry.sha)).toContain(third);
    expect(reflog.entries.map((entry) => entry.sha)).toContain(second);
    expect((await api('POST', viaRepo('reset'), { ref: first, mode: 'weird' })).statusCode).toBe(
      400,
    );
  });

  it('works against a real bare remote: fetch, merge the remote branch, push', async () => {
    const bare = await mkdtemp(join(tmpdir(), 'dwp-adv-remote-'));
    cleanups.push(bare);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: bare });
    git('remote', 'add', 'origin', bare);
    git('push', '-q', '-u', 'origin', 'main');
    // Someone else pushes a commit.
    const other = await mkdtemp(join(tmpdir(), 'dwp-adv-other-'));
    cleanups.push(other);
    const run = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: other,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      });
    run('clone', '-q', bare, '.');
    run('config', 'user.name', 'Other');
    run('config', 'user.email', 'o@example.com');
    await writeFile(join(other, 'remote.txt'), 'r\n');
    run('add', '-A');
    run('commit', '-q', '-m', 'remote work');
    run('push', '-q', 'origin', 'main');

    await commit({ 'local.txt': 'l\n' }, 'local work');
    await ok(api('POST', viaRepo('fetch'), { remote: 'origin' }));
    const merged = await ok<GitOperationResult>(
      api('POST', viaRepo('merge'), { ref: 'origin/main', message: 'sync with origin' }),
    );
    expect(merged.repoState?.state).toBe('idle');
    const graph = await ok<GitGraph>(api('GET', `${viaRepo('graph')}?all=true`));
    expect(graph.commits[0]?.refs.map((ref) => ref.name)).toEqual(['HEAD', 'main']);
    expect(graph.commits.find((entry) => entry.subject === 'remote work')?.refs[0]).toMatchObject({
      kind: 'remote',
      name: 'origin/main',
    });
    await ok(api('POST', viaRepo('push'), { remote: 'origin', branch: 'main' }));
    expect(
      execFileSync('git', ['log', '-1', '--format=%s', 'main'], {
        cwd: bare,
        encoding: 'utf8',
      }).trim(),
    ).toBe('sync with origin');
  });
});
