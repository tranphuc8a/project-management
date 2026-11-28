import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeGitOperation, gitKeys } from '../../src/api/git';
import {
  addGitRemote,
  cancelCloneJob,
  createGitTag,
  deleteGitTag,
  fetchRepo,
  getProjectRepo,
  getRepo,
  initRepo,
  listRepos,
  pullRepo,
  pushGitTag,
  pushRepo,
  registerRepo,
  renameGitBranch,
  renameGitRemote,
  setGitRemoteUrl,
  setGitUpstream,
  startClone,
  unregisterRepo,
} from '../../src/api/repos';

function ok(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stub(response: () => Response = () => ok({ data: {} })) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => response());
  vi.stubGlobal('fetch', fetchMock);
  return {
    last: () => {
      const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
      return {
        url,
        method: init.method ?? 'GET',
        body: init.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      };
    },
  };
}

describe('repository registry client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists with filters and paging; the list answers at the top level', async () => {
    const api = stub(() => ok({ data: [{ id: 'r1' }], nextCursor: '25', total: 40 }));
    const result = await listRepos({
      query: ' app ',
      isGit: false,
      tag: 'be',
      limit: 25,
      offset: 25,
    });
    expect(api.last().url).toBe('/api/v1/repos?query=app&isGit=false&tag=be&limit=25&offset=25');
    expect(result).toEqual({ data: [{ id: 'r1' }], nextCursor: '25', total: 40 });
    await listRepos();
    expect(api.last().url).toBe('/api/v1/repos');
  });

  it('registers, reads, initialises and unregisters (204)', async () => {
    const api = stub(() => ok({ data: { id: 'r1', name: 'app' } }));
    expect(await registerRepo({ path: '/w/app', tags: ['a'] })).toMatchObject({ id: 'r1' });
    expect(api.last()).toEqual({
      url: '/api/v1/repos',
      method: 'POST',
      body: { path: '/w/app', tags: ['a'] },
    });
    await getRepo('r 1');
    expect(api.last().url).toBe('/api/v1/repos/r%201');
    await initRepo('r1', { initialBranch: 'main' });
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/init',
      method: 'POST',
      body: { initialBranch: 'main' },
    });
    await getProjectRepo('p1');
    expect(api.last().url).toBe('/api/v1/projects/p1/repo');

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 })),
    );
    await expect(unregisterRepo('r1')).resolves.toBeUndefined();
  });

  it('starts and cancels a clone job', async () => {
    const api = stub(() => ok({ data: { id: 'j1', state: 'running' } }, 202));
    await startClone({ url: 'git@h:a/b.git', parentDir: '/w', depth: 1 });
    expect(api.last()).toEqual({
      url: '/api/v1/repos/clone',
      method: 'POST',
      body: { url: 'git@h:a/b.git', parentDir: '/w', depth: 1 },
    });
    await cancelCloneJob('j1');
    expect(api.last()).toMatchObject({ url: '/api/v1/repos/clone/j1/cancel', method: 'POST' });
  });
});

describe('repository Git client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('always sends the remote (and branch) of a network operation', async () => {
    const api = stub();
    await fetchRepo('r1', { remote: 'origin', branch: 'main', tags: true });
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/git/fetch',
      method: 'POST',
      body: { remote: 'origin', branch: 'main', tags: true },
    });
    await pullRepo('r1', { remote: 'origin', branch: 'main', mode: 'merge' });
    expect(api.last().body).toEqual({ remote: 'origin', branch: 'main', mode: 'merge' });
    await pushRepo('r1', { remote: 'origin', branch: 'main', setUpstream: true });
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/git/push',
      method: 'POST',
      body: { remote: 'origin', branch: 'main', setUpstream: true },
    });
  });

  it('manages remotes, branches and tags through their routes', async () => {
    const api = stub();
    await addGitRemote('r1', { name: 'origin', url: 'git@h:a/b.git' });
    expect(api.last()).toMatchObject({ url: '/api/v1/repos/r1/git/remotes', method: 'POST' });
    await renameGitRemote('r1', 'my remote', 'up');
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/git/remotes/my%20remote/rename',
      method: 'POST',
      body: { newName: 'up' },
    });
    await setGitRemoteUrl('r1', 'origin', 'https://h/a.git', true);
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/git/remotes/origin/url',
      method: 'POST',
      body: { url: 'https://h/a.git', push: true },
    });
    await renameGitBranch('r1', 'a', 'b');
    expect(api.last()).toMatchObject({
      url: '/api/v1/repos/r1/git/branches/rename',
      body: { from: 'a', to: 'b' },
    });
    await setGitUpstream('r1', { branch: 'a', remote: 'origin', remoteBranch: 'a' });
    expect(api.last().url).toBe('/api/v1/repos/r1/git/branches/upstream');
    await setGitUpstream('r1', { branch: 'a' });
    expect(api.last().body).toEqual({ branch: 'a' });
    await createGitTag('r1', { name: 'v1', message: 'm' });
    expect(api.last()).toMatchObject({
      url: '/api/v1/repos/r1/git/tags',
      body: { name: 'v1', message: 'm' },
    });
    await deleteGitTag('r1', 'v1');
    expect(api.last()).toMatchObject({
      url: '/api/v1/repos/r1/git/tags/delete',
      body: { name: 'v1' },
    });
    await pushGitTag('r1', 'origin', 'v1');
    expect(api.last()).toMatchObject({
      url: '/api/v1/repos/r1/git/tags/push',
      body: { remote: 'origin', name: 'v1' },
    });
  });

  it('addresses a repository or a project through the same client', async () => {
    const api = stub();
    await executeGitOperation(
      { kind: 'repo', id: 'r1' },
      { operation: 'remoteRemove', name: 'origin' },
      'tok',
    );
    expect(api.last()).toEqual({
      url: '/api/v1/repos/r1/git/operations/execute',
      method: 'POST',
      body: { operation: 'remoteRemove', name: 'origin', confirmation: { token: 'tok' } },
    });
    await executeGitOperation('p1', { operation: 'amend' });
    expect(api.last().url).toBe('/api/v1/projects/p1/git/operations/execute');
    expect(gitKeys.status({ kind: 'repo', id: 'r1' })).toEqual(['git', 'repo', 'r1', 'status']);
    expect(gitKeys.target('p1')).toEqual(['git', 'project', 'p1']);
    expect(gitKeys.project('p1')).toEqual(gitKeys.target('p1'));
  });
});
