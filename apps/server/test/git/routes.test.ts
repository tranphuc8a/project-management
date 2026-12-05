import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  GitBranchList,
  GitDiff,
  GitHistory,
  GitOperationDescription,
  GitOperationResult,
  GitRemote,
  GitStatus,
} from '@dwp/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';

const TOKEN = 'ghp_SuperSecretToken1234567890';

describe('git API routes', () => {
  let fixture: ApiFixture;
  let root: string;
  let outsideDirectory: string;
  const cleanups: string[] = [];

  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);
  const url = (suffix: string, projectId = fixture.projectId) =>
    `/api/v1/projects/${projectId}/git/${suffix}`;
  const data = <T>(response: LightMyRequestResponse): T => response.json().data as T;
  const errorOf = (response: LightMyRequestResponse) =>
    response.json().error as {
      code: string;
      message: string;
      details?: Record<string, unknown> & { description?: GitOperationDescription };
    };

  /** Runs real git in the project folder, isolated from the developer's configuration. */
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
  const write = (name: string, content: string) => writeFile(join(root, name), content);
  const read = (name: string) => readFile(join(root, name), 'utf8');

  async function initRepository(): Promise<void> {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test User');
    git('config', 'user.email', 'test@example.com');
    git('config', 'commit.gpgsign', 'false');
    await write('.gitignore', 'linked-outside\n');
    await write('a.txt', 'a1\n');
    await write('b.txt', 'b1\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'initial');
  }

  async function attachBareRemote(): Promise<string> {
    const bare = await mkdtemp(join(tmpdir(), 'dwp-server-git-remote-'));
    cleanups.push(bare);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: bare });
    git('remote', 'add', 'origin', bare);
    git('push', '-q', '-u', 'origin', 'main');
    return bare;
  }

  const status = async () => data<GitStatus>(await api('GET', url('status')));

  /** describe → execute, as the UI does for a destructive operation. */
  async function describe_(request: Record<string, unknown>): Promise<GitOperationDescription> {
    const response = await api('POST', url('operations/describe'), request);
    expect(response.statusCode, response.body).toBe(200);
    return data<GitOperationDescription>(response);
  }

  beforeEach(async () => {
    fixture = await createApiFixture();
    root = fixture.projectPath;
    outsideDirectory = fixture.outsidePath;
  });

  afterEach(async () => {
    await fixture.close();
    await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  describe('project without a repository', () => {
    it('reports a typed conflict for every Git route and 404 for an unknown project', async () => {
      for (const path of ['status', 'history', 'diff', 'branches', 'remotes']) {
        const response = await api('GET', url(path));
        expect(response.statusCode, path).toBe(409);
        expect(errorOf(response)).toMatchObject({
          code: 'CONFLICT',
          details: { errorCode: 'NOT_A_REPOSITORY' },
        });
        // The host path of the project is not disclosed.
        expect(response.body).not.toContain(root);
      }
      const staged = await api('POST', url('stage'), { paths: ['a.txt'] });
      expect(staged.statusCode).toBe(409);

      const unknown = await api('GET', url('status', 'no-such-project'));
      expect(unknown.statusCode).toBe(404);
      expect(errorOf(unknown).code).toBe('NOT_FOUND');
    });

    it('requires the local session', async () => {
      const response = await fixture.server.inject({
        method: 'GET',
        url: url('status'),
      });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });
  });

  describe('reading', () => {
    beforeEach(initRepository);

    it('reports status, history, diff, branches and remotes of the real repository', async () => {
      await write('a.txt', 'a1\na2\n');
      await write('c.txt', 'untracked\n');

      const state = await status();
      expect(state.clean).toBe(false);
      expect(state.branch).toMatchObject({ name: 'main', detached: false });
      expect(state.unstaged).toEqual([{ path: 'a.txt', kind: 'modified' }]);
      expect(state.untracked).toEqual(['c.txt']);
      expect(state.staged).toEqual([]);

      const history = data<GitHistory>(await api('GET', url('history?limit=10')));
      expect(history.commits.map((commit) => commit.subject)).toEqual(['initial']);
      expect(history).toMatchObject({ hasMore: false, limit: 10, offset: 0 });

      const diff = data<GitDiff>(await api('GET', url('diff')));
      expect(diff.files).toMatchObject([{ path: 'a.txt', additions: 1, deletions: 0 }]);
      expect(diff.patch).toContain('+a2');
      expect(diff.staged).toBe(false);
      const scoped = data<GitDiff>(await api('GET', url('diff?path=b.txt')));
      expect(scoped.files).toEqual([]);

      // An untracked file is readable as a new file only when asked for; nothing is staged by it.
      expect(data<GitDiff>(await api('GET', url('diff?path=c.txt'))).patch).toBe('');
      const fresh = data<GitDiff>(await api('GET', url('diff?path=c.txt&untracked=true')));
      expect(fresh).toMatchObject({ untracked: true, size: 10, truncated: false });
      expect(fresh.files).toEqual([
        { path: 'c.txt', kind: 'added', additions: 1, deletions: 0, binary: false },
      ]);
      expect(fresh.patch).toContain('+untracked\n');
      expect((await status()).untracked).toEqual(['c.txt']);

      git('add', 'a.txt');
      const stagedDiff = data<GitDiff>(await api('GET', url('diff?staged=true')));
      expect(stagedDiff.files.map((file) => file.path)).toEqual(['a.txt']);
      expect(stagedDiff.staged).toBe(true);

      const branches = data<GitBranchList>(await api('GET', url('branches')));
      expect(branches.current).toBe('main');
      expect(branches.branches.map((branch) => branch.name)).toEqual(['main']);

      git('remote', 'add', 'origin', `https://octocat:${TOKEN}@example.invalid/team/repo.git`);
      const remotesResponse = await api('GET', url('remotes'));
      expect(remotesResponse.body).not.toContain(TOKEN);
      const [remote] = data<GitRemote[]>(remotesResponse);
      expect(remote?.name).toBe('origin');
      expect(remote?.fetchUrl).toContain('***');
      expect(remote?.fetchUrl).toContain('example.invalid/team/repo.git');
    });

    it('validates query parameters', async () => {
      for (const query of [
        'history?limit=0',
        'history?limit=999',
        'history?offset=-1',
        'diff?staged=maybe',
        'diff?untracked=maybe',
      ]) {
        const response = await api('GET', url(query));
        expect(response.statusCode, query).toBe(400);
        expect(errorOf(response).code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('safe operations', () => {
    beforeEach(initRepository);

    it('stages, commits and leaves a clean tree (stage + commit)', async () => {
      await write('a.txt', 'a1\na2\n');
      await write('c.txt', 'new\n');

      const staged = await api('POST', url('stage'), { paths: ['a.txt', 'c.txt'] });
      expect(staged.statusCode, staged.body).toBe(200);
      expect(data<GitOperationResult>(staged).operation).toBe('stage');
      expect((await status()).staged.map((change) => change.path).sort()).toEqual([
        'a.txt',
        'c.txt',
      ]);

      const unstaged = await api('POST', url('unstage'), { paths: ['c.txt'] });
      expect(unstaged.statusCode).toBe(200);
      expect((await status()).untracked).toEqual(['c.txt']);
      await api('POST', url('stage'), { paths: ['c.txt'] });

      const commit = await api('POST', url('commit'), { message: 'add c and edit a' });
      expect(commit.statusCode, commit.body).toBe(200);
      expect(data<GitOperationResult>(commit).commit?.subject).toBe('add c and edit a');
      expect((await status()).clean).toBe(true);
      expect(git('log', '--format=%s', '-1').trim()).toBe('add c and edit a');

      const nothing = await api('POST', url('commit'), { message: 'again' });
      expect(nothing.statusCode).toBe(409);
      expect(errorOf(nothing).details).toMatchObject({ errorCode: 'NOTHING_TO_COMMIT' });
      const empty = await api('POST', url('commit'), { message: '   ' });
      expect(empty.statusCode).toBe(400);
    });

    it('creates, switches and refuses to switch away from uncommitted tracked changes', async () => {
      const created = await api('POST', url('branch'), { name: 'feature/x', checkout: true });
      expect(created.statusCode, created.body).toBe(201);
      expect(data<GitBranchList>(await api('GET', url('branches'))).current).toBe('feature/x');

      const back = await api('POST', url('checkout'), { ref: 'main' });
      expect(back.statusCode, back.body).toBe(200);
      expect((await status()).branch.name).toBe('main');

      const missing = await api('POST', url('checkout'), { ref: 'no-such-branch' });
      expect(missing.statusCode).toBe(404);
      expect(errorOf(missing).details).toMatchObject({ errorCode: 'REF_NOT_FOUND' });
      await write('a.txt', 'dirty\n');
      const dirty = await api('POST', url('checkout'), { ref: 'feature/x' });
      expect(dirty.statusCode).toBe(409);
      expect(errorOf(dirty)).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'DIRTY_WORKING_TREE', files: ['a.txt'] },
      });
      expect(await read('a.txt')).toBe('dirty\n');

      const invalid = await api('POST', url('branch'), { name: '' });
      expect(invalid.statusCode).toBe(400);
    });

    it('reports a missing remote and masks credentials in failures', async () => {
      const noRemote = await api('POST', url('fetch'), { remote: 'origin' });
      expect(noRemote.statusCode).toBe(404);
      expect(errorOf(noRemote).details).toMatchObject({ errorCode: 'REMOTE_NOT_FOUND' });

      git('remote', 'add', 'origin', `http://octocat:${TOKEN}@127.0.0.1:1/team/repo.git`);
      const failed = await api('POST', url('fetch'), { remote: 'origin' });
      expect(failed.statusCode).toBe(409);
      expect(errorOf(failed).details).toMatchObject({ errorCode: 'OPERATION_FAILED' });
      expect(failed.body).not.toContain(TOKEN);
    });

    it('pushes committed work to a remote', async () => {
      await attachBareRemote();
      await write('a.txt', 'a1\na2\n');
      git('commit', '-q', '-am', 'second');
      const pushed = await api('POST', url('push'), {});
      expect(pushed.statusCode, pushed.body).toBe(200);
      expect((await status()).branch).toMatchObject({ ahead: 0, behind: 0 });
    });
  });

  describe('destructive operations need a confirmation token', () => {
    beforeEach(initRepository);

    it('discards changes only after describe + token, and lists exactly the affected files', async () => {
      await write('a.txt', 'a-edited\n');
      await write('b.txt', 'b-edited\n');
      await write('c.txt', 'untracked\n');

      const description = await describe_({ operation: 'discardChanges', paths: ['.'] });
      expect(description).toMatchObject({ operation: 'discardChanges', destructive: true });
      expect([...description.affectedFiles].sort()).toEqual(['a.txt', 'b.txt']);
      expect(description.confirmationToken).toEqual(expect.any(String));
      expect(description.consequences.length).toBeGreaterThan(0);

      // Without a token: 412, with the consequences and a fresh token; nothing changed.
      const refused = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['a.txt'],
      });
      expect(refused.statusCode).toBe(412);
      expect(errorOf(refused)).toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
        details: { errorCode: 'CONFIRMATION_REQUIRED', reason: 'missing' },
      });
      const offered = errorOf(refused).details?.description;
      expect(offered?.affectedFiles).toEqual(['a.txt']);
      expect(offered?.confirmationToken).toEqual(expect.any(String));
      expect(await read('a.txt')).toBe('a-edited\n');
      expect(await read('b.txt')).toBe('b-edited\n');

      // A wrong token is refused as well.
      const wrong = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['a.txt'],
        confirmation: { token: 'not-a-real-token' },
      });
      expect(wrong.statusCode).toBe(412);
      expect(errorOf(wrong).details).toMatchObject({ reason: 'invalid' });
      expect(await read('a.txt')).toBe('a-edited\n');

      // The token from the 412 works, once, for the paths it was issued for.
      const token = offered?.confirmationToken ?? '';
      const executed = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['a.txt'],
        confirmation: { token },
      });
      expect(executed.statusCode, executed.body).toBe(200);
      expect(data<GitOperationResult>(executed).operation).toBe('discardChanges');
      expect(await read('a.txt')).toBe('a1\n');
      expect(await read('b.txt')).toBe('b-edited\n');
      expect(await read('c.txt')).toBe('untracked\n');

      const reused = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['b.txt'],
        confirmation: { token },
      });
      expect(reused.statusCode).toBe(412);
      expect(await read('b.txt')).toBe('b-edited\n');
    });

    it('rejects a token that was issued for another operation or whose repository state changed', async () => {
      await write('a.txt', 'a-edited\n');
      await write('b.txt', 'b-edited\n');
      const forA = await describe_({ operation: 'discardChanges', paths: ['a.txt'] });

      const otherPaths = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['b.txt'],
        confirmation: { token: forA.confirmationToken },
      });
      expect(otherPaths.statusCode).toBe(412);
      expect(await read('b.txt')).toBe('b-edited\n');

      // Editing the file after the preview invalidates the token (stale).
      const fresh = await describe_({ operation: 'discardChanges', paths: ['a.txt'] });
      await write('a.txt', 'edited-after-preview\n');
      const stale = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['a.txt'],
        confirmation: { token: fresh.confirmationToken },
      });
      expect(stale.statusCode).toBe(412);
      expect(errorOf(stale).details).toMatchObject({ reason: 'stale' });
      expect(await read('a.txt')).toBe('edited-after-preview\n');

      // A token for resetHard cannot discard.
      const reset = await describe_({ operation: 'resetHard', ref: 'HEAD' });
      const crossed = await api('POST', url('operations/execute'), {
        operation: 'discardChanges',
        paths: ['a.txt'],
        confirmation: { token: reset.confirmationToken },
      });
      expect(crossed.statusCode).toBe(412);
      expect(await read('a.txt')).toBe('edited-after-preview\n');
    });

    it('requires a token for reset --hard, clean, checkout --force and amend', async () => {
      await write('a.txt', 'a-edited\n');
      await write('c.txt', 'untracked\n');
      const before = git('rev-parse', 'HEAD').trim();

      const attempts: [string, Record<string, unknown>][] = [
        ['operations/execute', { operation: 'resetHard', ref: 'HEAD' }],
        ['operations/execute', { operation: 'cleanUntracked' }],
        ['operations/execute', { operation: 'checkoutForce', ref: 'main' }],
        ['checkout', { ref: 'main', force: true }],
        ['commit', { amend: true, message: 'rewritten' }],
        ['operations/execute', { operation: 'amend', message: 'rewritten' }],
      ];
      for (const [path, body] of attempts) {
        const response = await api('POST', url(path), body);
        expect(response.statusCode, `${path} ${JSON.stringify(body)}`).toBe(412);
        expect(errorOf(response).code).toBe('CONFIRMATION_REQUIRED');
      }
      expect(await read('a.txt')).toBe('a-edited\n');
      expect(await read('c.txt')).toBe('untracked\n');
      expect(git('rev-parse', 'HEAD').trim()).toBe(before);
      expect(git('log', '--format=%s', '-1').trim()).toBe('initial');

      // Clean untracked: the description names the file, the token removes it.
      const clean = await describe_({ operation: 'cleanUntracked' });
      expect(clean.affectedFiles).toEqual(['c.txt']);
      const cleaned = await api('POST', url('operations/execute'), {
        operation: 'cleanUntracked',
        confirmation: { token: clean.confirmationToken },
      });
      expect(cleaned.statusCode, cleaned.body).toBe(200);
      expect((await status()).untracked).toEqual([]);
      expect(await read('a.txt')).toBe('a-edited\n');

      const hard = await describe_({ operation: 'resetHard', ref: 'HEAD' });
      expect(hard.affectedFiles).toEqual(['a.txt']);
      const reset = await api('POST', url('operations/execute'), {
        operation: 'resetHard',
        ref: 'HEAD',
        confirmation: { token: hard.confirmationToken },
      });
      expect(reset.statusCode, reset.body).toBe(200);
      expect(await read('a.txt')).toBe('a1\n');
      expect((await status()).clean).toBe(true);
    });

    it('amends, force-pushes and force-deletes a branch only with a token', async () => {
      await attachBareRemote();
      await write('a.txt', 'a1\na2\n');
      git('commit', '-q', '-am', 'second');
      expect((await api('POST', url('push'), {})).statusCode).toBe(200);

      const amend = await describe_({ operation: 'amend', message: 'second (amended)' });
      expect(amend.destructive).toBe(true);
      const amended = await api('POST', url('commit'), {
        amend: true,
        message: 'second (amended)',
        confirmation: { token: amend.confirmationToken },
      });
      expect(amended.statusCode, amended.body).toBe(200);
      expect(git('log', '--format=%s', '-1').trim()).toBe('second (amended)');

      // History diverged from the remote: a plain push is refused, a confirmed force push works.
      const plain = await api('POST', url('push'), {});
      expect(plain.statusCode).toBe(409);
      expect(errorOf(plain).details).toMatchObject({ errorCode: 'OPERATION_FAILED' });
      const noToken = await api('POST', url('operations/execute'), { operation: 'forcePush' });
      expect(noToken.statusCode).toBe(412);
      const force = await describe_({ operation: 'forcePush' });
      const forced = await api('POST', url('operations/execute'), {
        operation: 'forcePush',
        confirmation: { token: force.confirmationToken },
      });
      expect(forced.statusCode, forced.body).toBe(200);
      expect(git('rev-parse', 'origin/main').trim()).toBe(git('rev-parse', 'HEAD').trim());

      // A branch with an unmerged commit: the safe delete is refused by git, the forced one needs a token.
      git('checkout', '-q', '-b', 'scratch');
      await write('scratch.txt', 'wip\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'wip');
      git('checkout', '-q', 'main');
      const safe = await api('POST', url('operations/execute'), {
        operation: 'deleteBranch',
        branch: 'scratch',
      });
      expect(safe.statusCode).toBe(409);
      const unconfirmed = await api('POST', url('operations/execute'), {
        operation: 'deleteBranchForce',
        branch: 'scratch',
      });
      expect(unconfirmed.statusCode).toBe(412);
      expect(git('branch', '--list', 'scratch')).toContain('scratch');
      const del = await describe_({ operation: 'deleteBranchForce', branch: 'scratch' });
      const deleted = await api('POST', url('operations/execute'), {
        operation: 'deleteBranchForce',
        branch: 'scratch',
        confirmation: { token: del.confirmationToken },
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(git('branch', '--list', 'scratch').trim()).toBe('');
    });

    it('does not issue a token for safe operations and runs them through execute', async () => {
      await write('c.txt', 'new\n');
      const described = await describe_({ operation: 'stage', paths: ['c.txt'] });
      expect(described).toMatchObject({
        destructive: false,
        confirmationToken: null,
        expiresAt: null,
      });
      const executed = await api('POST', url('operations/execute'), {
        operation: 'stage',
        paths: ['c.txt'],
      });
      expect(executed.statusCode, executed.body).toBe(200);
      expect((await status()).staged.map((change) => change.path)).toEqual(['c.txt']);
    });

    it('rejects malformed operations', async () => {
      for (const body of [
        {},
        { operation: 'rm -rf' },
        { operation: 'discardChanges' },
        { operation: 'resetHard' },
      ]) {
        const described = await api('POST', url('operations/describe'), body);
        expect(described.statusCode, JSON.stringify(body)).toBe(400);
        const executed = await api('POST', url('operations/execute'), body);
        expect(executed.statusCode, JSON.stringify(body)).toBe(400);
        expect(errorOf(executed).code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('paths', () => {
    beforeEach(async () => {
      await initRepository();
      await write('a.txt', 'a-edited\n');
    });

    it('rejects paths outside the repository, inside .git or through escaping symlinks', async () => {
      const bad = [
        '../outside.txt',
        'sub/../../outside.txt',
        outsideDirectory,
        '/etc/passwd',
        '.git/config',
        'linked-outside/secret.txt',
        'a\0b',
      ];
      const before = await read('a.txt');
      for (const path of bad) {
        const label = JSON.stringify(path);
        for (const [route, body] of [
          ['stage', { paths: [path] }],
          ['unstage', { paths: [path] }],
          ['operations/describe', { operation: 'discardChanges', paths: [path] }],
          ['operations/execute', { operation: 'discardChanges', paths: [path] }],
          ['operations/execute', { operation: 'cleanUntracked', paths: [path] }],
        ] as const) {
          const response = await api('POST', url(route), body);
          expect(response.statusCode, `${route} ${label}`).toBe(403);
          expect(errorOf(response).code).toBe('PATH_NOT_ALLOWED');
        }
        const diff = await api('GET', url(`diff?path=${encodeURIComponent(path)}`));
        expect(diff.statusCode, `diff ${label}`).toBe(403);
      }
      expect(await read('a.txt')).toBe(before);
    });

    it('refuses the new-file diff of paths outside the repository', async () => {
      const bad = ['../outside.txt', '/etc/passwd', '.git/config', 'linked-outside/secret.txt'];
      for (const path of bad) {
        const response = await api(
          'GET',
          url(`diff?untracked=true&path=${encodeURIComponent(path)}`),
        );
        expect(response.statusCode, JSON.stringify(path)).toBe(403);
      }
    });

    it('never takes a repository location from the client', async () => {
      execFileSync('git', ['init', '-q', '-b', 'elsewhere'], { cwd: outsideDirectory });
      for (const route of ['status', 'branches', 'history']) {
        const query = `path=${encodeURIComponent(outsideDirectory)}&repo=${encodeURIComponent(outsideDirectory)}&cwd=${encodeURIComponent(outsideDirectory)}`;
        const response = await api('GET', url(`${route}?${query}`));
        expect(response.statusCode, route).toBe(200);
        expect(response.body, route).not.toContain('elsewhere');
      }
      const body = await api('POST', url('stage'), { paths: ['a.txt'], repo: outsideDirectory });
      expect(body.statusCode).toBe(200);
      expect((await status()).staged.map((change) => change.path)).toEqual(['a.txt']);
      expect(
        execFileSync('git', ['status', '--porcelain'], { cwd: outsideDirectory, encoding: 'utf8' }),
      ).toBe('');
    });
  });
});
