import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  CloneJobDto,
  GitBranchList,
  GitOperationResult,
  GitRemote,
  GitStatus,
  GitTag,
  RepoDto,
} from '@dwp/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  LC_ALL: 'C',
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: GIT_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('repository API routes', () => {
  let fixture: ApiFixture;
  const cleanups: string[] = [];

  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);
  const data = <T>(response: LightMyRequestResponse): T => response.json().data as T;
  const errorOf = (response: LightMyRequestResponse) =>
    response.json().error as {
      code: string;
      message: string;
      details?: Record<string, unknown>;
    };
  const temp = async (prefix = 'dwp-repos-'): Promise<string> => {
    const { realpath } = await import('node:fs/promises');
    const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
    cleanups.push(directory);
    return directory;
  };
  const repoUrl = (id: string, suffix: string) => `/api/v1/repos/${id}/git/${suffix}`;

  /** Clones through the API and waits for the job. */
  async function cloneAndWait(body: Record<string, unknown>): Promise<CloneJobDto> {
    const started = await api('POST', '/api/v1/repos/clone', body);
    expect(started.statusCode, started.body).toBe(202);
    const job = data<CloneJobDto>(started);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const polled = data<CloneJobDto>(await api('GET', `/api/v1/repos/clone/${job.id}`));
      if (polled.state !== 'running') return polled;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('clone did not finish');
  }

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
    await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it('registers a plain folder, inits it, commits, adds a remote and pushes', async () => {
    const folder = await temp();
    await writeFile(join(folder, 'README.md'), '# hi\n');

    const registered = await api('POST', '/api/v1/repos', { path: folder, tags: ['demo'] });
    expect(registered.statusCode, registered.body).toBe(201);
    const repo = data<RepoDto>(registered);
    expect(repo).toMatchObject({ path: folder, isGit: false, exists: true, tags: ['demo'] });

    // Not a repository yet: git routes say so, the registry still works.
    const early = await api('GET', repoUrl(repo.id, 'status'));
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).details?.errorCode).toBe('NOT_A_REPOSITORY');

    const duplicate = await api('POST', '/api/v1/repos', { path: folder });
    expect(duplicate.statusCode).toBe(409);
    expect(errorOf(duplicate).details?.errorCode).toBe('REPO_PATH_CONFLICT');

    const inited = await api('POST', `/api/v1/repos/${repo.id}/init`, { initialBranch: 'main' });
    expect(inited.statusCode, inited.body).toBe(200);
    expect(data<RepoDto>(inited).isGit).toBe(true);
    const again = await api('POST', `/api/v1/repos/${repo.id}/init`, {});
    expect(again.statusCode).toBe(409);
    expect(errorOf(again).details?.errorCode).toBe('ALREADY_A_REPOSITORY');

    git(folder, 'config', 'user.name', 'Test User');
    git(folder, 'config', 'user.email', 'test@example.com');
    git(folder, 'config', 'commit.gpgsign', 'false');
    expect(
      (await api('POST', repoUrl(repo.id, 'stage'), { paths: ['README.md'] })).statusCode,
    ).toBe(200);
    const committed = await api('POST', repoUrl(repo.id, 'commit'), { message: 'first' });
    expect(committed.statusCode, committed.body).toBe(200);
    expect(data<GitOperationResult>(committed).commit?.subject).toBe('first');

    const bare = await temp('dwp-repos-bare-');
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    const added = await api('POST', repoUrl(repo.id, 'remotes'), { name: 'origin', url: bare });
    expect(added.statusCode, added.body).toBe(201);
    expect(data<GitRemote[]>(await api('GET', repoUrl(repo.id, 'remotes')))[0]?.name).toBe(
      'origin',
    );

    const pushed = await api('POST', repoUrl(repo.id, 'push'), {
      remote: 'origin',
      branch: 'main',
      setUpstream: true,
    });
    expect(pushed.statusCode, pushed.body).toBe(200);
    expect(git(bare, 'log', '--format=%s', 'main').trim()).toBe('first');
    expect(data<GitStatus>(await api('GET', repoUrl(repo.id, 'status'))).branch.upstream).toBe(
      'origin/main',
    );

    // Unregistering never touches the folder.
    expect((await api('DELETE', `/api/v1/repos/${repo.id}`)).statusCode).toBe(204);
    expect((await api('GET', `/api/v1/repos/${repo.id}`)).statusCode).toBe(404);
    expect((await stat(join(folder, '.git'))).isDirectory()).toBe(true);
  });

  it('lists with filters and paging, and PATCHes name, description and tags', async () => {
    const first = await temp();
    const second = await temp();
    git(first, 'init', '-q', '-b', 'main');
    const a = data<RepoDto>(await api('POST', '/api/v1/repos', { path: first, name: 'Alpha' }));
    await api('POST', '/api/v1/repos', { path: second, name: 'Beta' });

    const all = (await api('GET', '/api/v1/repos?limit=1')).json() as {
      data: RepoDto[];
      nextCursor: string | null;
      total: number;
    };
    expect(all).toMatchObject({ total: 2, nextCursor: '1' });
    expect(all.data[0]?.name).toBe('Alpha');
    const gitOnly = (await api('GET', '/api/v1/repos?isGit=true')).json() as { data: RepoDto[] };
    expect(gitOnly.data.map((repo) => repo.name)).toEqual(['Alpha']);

    const patched = await api('PATCH', `/api/v1/repos/${a.id}`, {
      name: 'Renamed',
      description: 'd',
      tags: ['t'],
    });
    expect(data<RepoDto>(patched)).toMatchObject({
      name: 'Renamed',
      description: 'd',
      tags: ['t'],
    });
    expect((await api('GET', '/api/v1/repos?tag=t')).json().total).toBe(1);
    expect((await api('PATCH', `/api/v1/repos/${a.id}`, {})).statusCode).toBe(400);
  });

  it('refuses unusable folders', async () => {
    for (const path of ['/', '/etc']) {
      const response = await api('POST', '/api/v1/repos', { path });
      expect(response.statusCode, path).toBe(403);
      expect(errorOf(response)).toMatchObject({
        code: 'PATH_NOT_ALLOWED',
        details: { errorCode: 'REPO_PATH_NOT_ALLOWED' },
      });
    }
    const missing = await api('POST', '/api/v1/repos', { path: '/no/such/folder-xyz' });
    expect(missing.statusCode).toBe(422);
    expect(errorOf(missing).details?.errorCode).toBe('REPO_PATH_INVALID');
    // The portal's own data directory is off limits.
    const own = await api('POST', '/api/v1/repos', { path: fixture.dataDirectory });
    expect(own.statusCode).toBe(403);
  });

  it('inits at a path in one call and links a repository to its project', async () => {
    const folder = await temp();
    const created = await api('POST', '/api/v1/repos/init', {
      path: folder,
      initialBranch: 'trunk',
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(data<RepoDto>(created).isGit).toBe(true);
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('trunk');

    git(fixture.projectPath, 'init', '-q', '-b', 'main');
    const link = await api('GET', `/api/v1/projects/${fixture.projectId}/repo`);
    expect(link.statusCode, link.body).toBe(200);
    const repo = data<RepoDto>(link);
    expect(repo.projects).toEqual([{ id: fixture.projectId, name: 'exec-fixture' }]);
    expect(data<RepoDto>(await api('GET', `/api/v1/projects/${fixture.projectId}/repo`)).id).toBe(
      repo.id,
    );
    // Both routes see the same repository.
    const viaProject = await api('GET', `/api/v1/projects/${fixture.projectId}/git/status`);
    const viaRepo = await api('GET', repoUrl(repo.id, 'status'));
    expect(data<GitStatus>(viaRepo)).toEqual(data<GitStatus>(viaProject));
  });

  it('clones from a local bare remote into a new folder and registers a project', async () => {
    const work = await temp('dwp-repos-work-');
    git(work, 'init', '-q', '-b', 'main');
    git(work, 'config', 'user.name', 'T');
    git(work, 'config', 'user.email', 't@example.com');
    git(work, 'config', 'commit.gpgsign', 'false');
    await writeFile(join(work, 'a.txt'), 'a\n');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'initial');
    git(work, 'branch', 'feature');
    const bare = await temp('dwp-repos-bare-');
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(work, 'remote', 'add', 'origin', bare);
    git(work, 'push', '-q', 'origin', 'main', 'feature');

    const parent = await temp('dwp-repos-parent-');
    const job = await cloneAndWait({
      url: bare,
      parentDir: parent,
      directoryName: 'cloned',
      branch: 'feature',
      name: 'Cloned',
      asProject: { name: 'cloned-project' },
    });
    expect(job).toMatchObject({
      state: 'succeeded',
      error: null,
      targetPath: join(parent, 'cloned'),
    });
    expect(job.repo?.name).toBe('Cloned');
    expect(job.project?.name).toBe('cloned-project');
    expect((await readdir(job.targetPath)).sort()).toEqual(['.git', 'a.txt']);

    const repoId = job.repo?.id ?? '';
    const branches = data<GitBranchList>(await api('GET', repoUrl(repoId, 'branches')));
    expect(branches.current).toBe('feature');
    expect((await api('GET', `/api/v1/projects/${job.project?.id}`)).statusCode).toBe(200);
    expect(data<RepoDto>(await api('GET', `/api/v1/repos/${repoId}`)).projects).toHaveLength(1);
    expect(((await api('GET', '/api/v1/repos/clone')).json().data as CloneJobDto[])[0]?.id).toBe(
      job.id,
    );

    // Fetch one branch, list tags, publish a tag.
    git(work, 'tag', '-a', 'v1', '-m', 'one');
    git(work, 'push', '-q', 'origin', 'v1');
    const fetched = await api('POST', repoUrl(repoId, 'fetch'), {
      remote: 'origin',
      branch: 'main',
      tags: true,
    });
    expect(fetched.statusCode, fetched.body).toBe(200);
    expect(
      data<GitTag[]>(await api('GET', repoUrl(repoId, 'tags'))).map((tag) => tag.name),
    ).toEqual(['v1']);
  });

  it('refuses an existing destination, dangerous urls and a missing parent', async () => {
    const parent = await temp('dwp-repos-parent-');
    await writeFile(join(parent, 'taken'), 'x');
    const exists = await api('POST', '/api/v1/repos/clone', {
      url: '/tmp/whatever.git',
      parentDir: parent,
      directoryName: 'taken',
    });
    expect(exists.statusCode).toBe(409);
    expect(errorOf(exists).details?.errorCode).toBe('TARGET_EXISTS');

    for (const url of [
      'ext::sh -c "touch /tmp/pwned"',
      '--upload-pack=touch /tmp/pwned',
      'http://example.com/x.git',
      'https://user:secret@example.com/x.git',
    ]) {
      const response = await api('POST', '/api/v1/repos/clone', { url, parentDir: parent });
      expect(response.statusCode, url).toBe(422);
      expect(errorOf(response).details?.errorCode).toBe('INVALID_URL');
      expect(response.body).not.toContain('secret@');
    }
    const noParent = await api('POST', '/api/v1/repos/clone', {
      url: '/tmp/x.git',
      parentDir: join(parent, 'missing'),
    });
    expect(noParent.statusCode).toBe(422);
    expect(await readdir(parent)).toEqual(['taken']);
  });

  it('reports an unreachable source and a refused ssh login with their own codes', async () => {
    const parent = await temp('dwp-repos-parent-');
    const missing = await cloneAndWait({ url: join(parent, 'nope.git'), parentDir: parent });
    expect(missing.state).toBe('failed');
    expect(missing.error?.code).toBe('REMOTE_UNREACHABLE');

    const unknownHost = await cloneAndWait({
      url: 'ssh://git@no-such-host.invalid/org/repo.git',
      parentDir: parent,
    });
    expect(unknownHost.state).toBe('failed');
    expect(['REMOTE_UNREACHABLE', 'AUTH_FAILED']).toContain(unknownHost.error?.code);
    expect(await readdir(parent)).toEqual([]);
  }, 60_000);

  it('cancels a running clone', async () => {
    const parent = await temp('dwp-repos-parent-');
    const bin = await temp('dwp-repos-bin-');
    const slow = join(bin, 'slow-ssh.sh');
    await writeFile(slow, '#!/bin/sh\nsleep 30\n');
    await chmod(slow, 0o755);
    const previous = process.env.GIT_SSH_COMMAND;
    process.env.GIT_SSH_COMMAND = slow;
    try {
      const started = await api('POST', '/api/v1/repos/clone', {
        url: 'git@example.invalid:org/repo.git',
        parentDir: parent,
      });
      expect(started.statusCode).toBe(202);
      const id = data<CloneJobDto>(started).id;
      const cancelled = await api('POST', `/api/v1/repos/clone/${id}/cancel`);
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      expect(data<CloneJobDto>(cancelled)).toMatchObject({
        state: 'cancelled',
        error: { code: 'CANCELLED' },
      });
      expect(await readdir(parent)).toEqual([]);
      expect((await api('GET', '/api/v1/repos/clone/unknown')).statusCode).toBe(404);
    } finally {
      if (previous === undefined) delete process.env.GIT_SSH_COMMAND;
      else process.env.GIT_SSH_COMMAND = previous;
    }
  });

  describe('Git on a repository', () => {
    let folder: string;
    let bare: string;
    let repoId: string;

    beforeEach(async () => {
      folder = await temp();
      git(folder, 'init', '-q', '-b', 'main');
      git(folder, 'config', 'user.name', 'T');
      git(folder, 'config', 'user.email', 't@example.com');
      git(folder, 'config', 'commit.gpgsign', 'false');
      await writeFile(join(folder, 'a.txt'), 'a\n');
      git(folder, 'add', '-A');
      git(folder, 'commit', '-q', '-m', 'initial');
      bare = await temp('dwp-repos-bare-');
      git(bare, 'init', '-q', '--bare', '-b', 'main');
      git(folder, 'remote', 'add', 'origin', bare);
      git(folder, 'push', '-q', '-u', 'origin', 'main');
      repoId = data<RepoDto>(await api('POST', '/api/v1/repos', { path: folder })).id;
    });

    it('answers 422 when fetch, pull or push omit the remote or branch', async () => {
      const cases: Array<[string, Record<string, unknown>, string]> = [
        ['fetch', {}, 'REMOTE_REQUIRED'],
        ['pull', { remote: 'origin' }, 'BRANCH_REQUIRED'],
        ['pull', { branch: 'main' }, 'REMOTE_REQUIRED'],
        ['push', { remote: 'origin' }, 'BRANCH_REQUIRED'],
        ['push', { branch: 'main' }, 'REMOTE_REQUIRED'],
      ];
      for (const [operation, body, errorCode] of cases) {
        const response = await api('POST', repoUrl(repoId, operation), body);
        expect(response.statusCode, `${operation} ${JSON.stringify(body)}`).toBe(422);
        expect(errorOf(response)).toMatchObject({
          code: 'VALIDATION_FAILED',
          details: { errorCode },
        });
      }
      // Wrong types are an ordinary validation error.
      expect((await api('POST', repoUrl(repoId, 'fetch'), { remote: 5 })).statusCode).toBe(400);
    });

    it('reports unknown remotes and branches clearly', async () => {
      const noRemote = await api('POST', repoUrl(repoId, 'fetch'), { remote: 'nope' });
      expect(noRemote.statusCode).toBe(404);
      expect(errorOf(noRemote).details?.errorCode).toBe('REMOTE_NOT_FOUND');
      const noBranch = await api('POST', repoUrl(repoId, 'pull'), {
        remote: 'origin',
        branch: 'ghost',
      });
      expect(noBranch.statusCode).toBe(404);
      expect(errorOf(noBranch).details?.errorCode).toBe('BRANCH_NOT_FOUND');
      const noLocal = await api('POST', repoUrl(repoId, 'push'), {
        remote: 'origin',
        branch: 'ghost',
      });
      expect(noLocal.statusCode).toBe(404);
    });

    it('fetches, pulls (ff-only), manages tags, branches and remotes', async () => {
      const other = await temp('dwp-repos-other-');
      git(other, 'clone', '-q', bare, '.');
      git(other, 'config', 'user.name', 'O');
      git(other, 'config', 'user.email', 'o@example.com');
      git(other, 'config', 'commit.gpgsign', 'false');
      await writeFile(join(other, 'b.txt'), 'b\n');
      git(other, 'add', '-A');
      git(other, 'commit', '-q', '-m', 'from other');
      git(other, 'push', '-q', 'origin', 'main');

      expect((await api('POST', repoUrl(repoId, 'fetch'), { remote: 'origin' })).statusCode).toBe(
        200,
      );
      const pulled = await api('POST', repoUrl(repoId, 'pull'), {
        remote: 'origin',
        branch: 'main',
      });
      expect(pulled.statusCode, pulled.body).toBe(200);
      expect(git(folder, 'log', '--format=%s', '-1').trim()).toBe('from other');

      const tag = await api('POST', repoUrl(repoId, 'tags'), { name: 'v1', message: 'one' });
      expect(tag.statusCode, tag.body).toBe(201);
      expect((await api('POST', repoUrl(repoId, 'tags'), { name: 'v1' })).statusCode).toBe(409);
      const tagPush = await api('POST', repoUrl(repoId, 'tags/push'), {
        remote: 'origin',
        name: 'v1',
      });
      expect(tagPush.statusCode, tagPush.body).toBe(200);
      expect(git(bare, 'tag', '--list').trim()).toBe('v1');
      expect((await api('POST', repoUrl(repoId, 'tags/delete'), { name: 'v1' })).statusCode).toBe(
        200,
      );
      expect((await api('POST', repoUrl(repoId, 'tags/delete'), { name: 'v1' })).statusCode).toBe(
        404,
      );

      expect((await api('POST', repoUrl(repoId, 'branch'), { name: 'topic' })).statusCode).toBe(
        201,
      );
      const renamed = await api('POST', repoUrl(repoId, 'branches/rename'), {
        from: 'topic',
        to: 'topic2',
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      const upstream = await api('POST', repoUrl(repoId, 'branches/upstream'), {
        branch: 'topic2',
        remote: 'origin',
        remoteBranch: 'main',
      });
      expect(upstream.statusCode, upstream.body).toBe(200);
      expect(
        (
          await api('POST', repoUrl(repoId, 'branches/upstream'), {
            branch: 'topic2',
            remote: 'origin',
          })
        ).statusCode,
      ).toBe(400);
      const deleted = await api('POST', repoUrl(repoId, 'branches/delete'), { branch: 'topic2' });
      expect(deleted.statusCode, deleted.body).toBe(200);

      // Removing a remote is destructive: first call hands out a token.
      const refused = await api('POST', repoUrl(repoId, 'remotes/origin/remove'), {});
      expect(refused.statusCode).toBe(412);
      const description = errorOf(refused).details?.description as { confirmationToken: string };
      const removed = await api('POST', repoUrl(repoId, 'remotes/origin/remove'), {
        confirmation: { token: description.confirmationToken },
      });
      expect(removed.statusCode, removed.body).toBe(200);
      expect(data<GitRemote[]>(await api('GET', repoUrl(repoId, 'remotes')))).toEqual([]);
    });

    it('rejects dangerous remote urls and masks credentials', async () => {
      const bad = await api('POST', repoUrl(repoId, 'remotes'), {
        name: 'evil',
        url: 'ext::sh -c id',
      });
      expect(bad.statusCode).toBe(422);
      expect(errorOf(bad).details?.errorCode).toBe('INVALID_URL');
      const withToken = await api('POST', repoUrl(repoId, 'remotes'), {
        name: 'tok',
        url: 'https://ghp_SuperSecret123@example.com/x.git',
      });
      expect(withToken.statusCode).toBe(422);
      expect(withToken.body).not.toContain('ghp_SuperSecret123');
      expect(
        (await api('POST', repoUrl(repoId, 'remotes'), { name: 'origin', url: bare })).statusCode,
      ).toBe(409);
    });

    it('supports the generic describe/execute flow, including pull --rebase', async () => {
      const description = await api('POST', repoUrl(repoId, 'operations/describe'), {
        operation: 'pull',
        remote: 'origin',
        branch: 'main',
        mode: 'rebase',
      });
      expect(description.statusCode, description.body).toBe(200);
      const body = data<{ operation: string; destructive: boolean; confirmationToken: string }>(
        description,
      );
      expect(body).toMatchObject({ operation: 'pullRebase', destructive: true });
      const executed = await api('POST', repoUrl(repoId, 'operations/execute'), {
        operation: 'pull',
        remote: 'origin',
        branch: 'main',
        mode: 'rebase',
        confirmation: { token: body.confirmationToken },
      });
      expect(executed.statusCode, executed.body).toBe(200);
      // Strict on this route too.
      const strict = await api('POST', repoUrl(repoId, 'operations/execute'), {
        operation: 'fetch',
      });
      expect(strict.statusCode).toBe(422);
    });
  });

  it('keeps the project-scoped Git API working next to the repository API', async () => {
    git(fixture.projectPath, 'init', '-q', '-b', 'main');
    const status = await api('GET', `/api/v1/projects/${fixture.projectId}/git/status`);
    expect(status.statusCode, status.body).toBe(200);
    // Legacy bodies without a remote still work (no remote configured -> a clear git error).
    const fetched = await api('POST', `/api/v1/projects/${fixture.projectId}/git/fetch`, {});
    expect(errorOf(fetched).details?.errorCode).toBe('REMOTE_NOT_FOUND');
    await rm(join(fixture.projectPath, '.git'), { recursive: true, force: true });
  });
});
