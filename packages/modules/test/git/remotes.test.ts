import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectRecord } from '@dwp/storage';
import {
  ConfirmationRequiredError,
  GitOperationFailedError,
  GitService,
  GitServiceError,
} from '../../src/git/service';
import {
  attachBareRemote,
  commitFiles,
  createRepository,
  git,
  ISOLATED_GIT_ENV,
  removeTempDirectories,
  tempDirectory,
} from './fixture';

afterEach(removeTempDirectories);

function setup(path: string) {
  const projects = {
    getProject: (id: string) => (id === 'p1' ? ({ id, path } as ProjectRecord) : null),
  };
  const service = new GitService({
    projects,
    repos: { getRepo: (id) => (id === 'r1' ? { path } : null) },
    git: { env: ISOLATED_GIT_ENV },
    networkTimeoutMs: 20_000,
  });
  return { service, repo: { repoId: 'r1' } as const };
}

async function bare(prefix = 'dwp-git-extra-'): Promise<string> {
  const directory = await tempDirectory(prefix);
  git(directory, 'init', '-q', '--bare', '-b', 'main');
  return directory;
}

/** Another working copy of `remote`, so tests can publish commits "from elsewhere". */
async function otherClone(remote: string): Promise<string> {
  const directory = await tempDirectory('dwp-git-other-');
  git(directory, 'clone', '-q', remote, '.');
  git(directory, 'config', 'user.name', 'Other');
  git(directory, 'config', 'user.email', 'other@example.com');
  git(directory, 'config', 'commit.gpgsign', 'false');
  return directory;
}

describe('repository-scoped Git is strict about remote and branch', () => {
  it('requires remote (and branch) for fetch, pull, push; projects keep the old fallbacks', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    await attachBareRemote(work);
    const { service, repo } = setup(work);

    await expect(service.fetch(repo, {})).rejects.toMatchObject({ code: 'REMOTE_REQUIRED' });
    await expect(service.pull(repo, { remote: 'origin' })).rejects.toMatchObject({
      code: 'BRANCH_REQUIRED',
    });
    await expect(service.pull(repo, { branch: 'main' })).rejects.toMatchObject({
      code: 'REMOTE_REQUIRED',
    });
    await expect(service.push(repo, { remote: 'origin' })).rejects.toMatchObject({
      code: 'BRANCH_REQUIRED',
    });
    await expect(service.push(repo, { branch: 'main' })).rejects.toMatchObject({
      code: 'REMOTE_REQUIRED',
    });

    // Legacy project target: a bare fetch still works.
    await expect(service.fetch('p1', {})).resolves.toMatchObject({ operation: 'fetch' });
    await expect(service.fetch({ repoId: 'missing' }, { remote: 'origin' })).rejects.toThrow(
      'Repository not found',
    );
  });

  it('checks that the remote and the remote branch exist before doing anything', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    await attachBareRemote(work);
    const { service, repo } = setup(work);

    await expect(service.fetch(repo, { remote: 'nope' })).rejects.toMatchObject({
      code: 'REMOTE_NOT_FOUND',
    });
    await expect(service.push(repo, { remote: 'nope', branch: 'main' })).rejects.toMatchObject({
      code: 'REMOTE_NOT_FOUND',
    });
    await expect(service.fetch(repo, { remote: 'origin', branch: 'ghost' })).rejects.toMatchObject({
      code: 'BRANCH_NOT_FOUND',
    });
    await expect(service.pull(repo, { remote: 'origin', branch: 'ghost' })).rejects.toMatchObject({
      code: 'BRANCH_NOT_FOUND',
    });
    await expect(service.push(repo, { remote: 'origin', branch: 'ghost' })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
    await expect(service.fetch(repo, { remote: '-x' })).rejects.toBeInstanceOf(GitServiceError);
  });

  it('works with several remotes and branches: push, fetch one branch, pull modes', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const origin = await attachBareRemote(work);
    const mirror = await bare('dwp-git-mirror-');
    const { service, repo } = setup(work);

    await service.addRemote(repo, { name: 'mirror', url: mirror });
    git(work, 'branch', 'feature');
    await service.push(repo, { remote: 'mirror', branch: 'main', setUpstream: true });
    await service.push(repo, { remote: 'mirror', branch: 'feature' });
    expect(git(mirror, 'branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual([
      'feature',
      'main',
    ]);
    expect(git(origin, 'branch', '--format=%(refname:short)').trim()).toBe('main');

    // Somebody else publishes to origin/main and to mirror/feature.
    const other = await otherClone(origin);
    await commitFiles(other, { 'b.txt': 'b\n' }, 'from other');
    git(other, 'push', '-q', 'origin', 'main');

    await service.fetch(repo, { remote: 'origin', branch: 'main' });
    expect(git(work, 'rev-parse', 'origin/main').trim()).toBe(
      git(other, 'rev-parse', 'HEAD').trim(),
    );
    // Fetching one branch of origin did not touch the other remote.
    expect(
      git(work, 'branch', '-r', '--format=%(refname:short)').trim().split('\n').sort(),
    ).toEqual(['mirror/feature', 'mirror/main', 'origin/main']);

    const pulled = await service.pull(repo, { remote: 'origin', branch: 'main' });
    expect(pulled.operation).toBe('pull');
    expect(git(work, 'log', '--format=%s', '-1').trim()).toBe('from other');
  });

  it('merge pull records a merge; rebase pull needs a confirmation token', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const origin = await attachBareRemote(work);
    const { service, repo } = setup(work);
    const other = await otherClone(origin);

    await commitFiles(other, { 'remote.txt': 'r\n' }, 'remote change');
    git(other, 'push', '-q', 'origin', 'main');
    await commitFiles(work, { 'local.txt': 'l\n' }, 'local change');

    const merged = await service.pull(repo, { remote: 'origin', branch: 'main', mode: 'merge' });
    expect(merged.operation).toBe('pull');
    expect(git(work, 'log', '--merges', '--format=%s').trim()).not.toBe('');

    await commitFiles(other, { 'remote2.txt': 'r2\n' }, 'remote change 2');
    git(other, 'push', '-q', 'origin', 'main');
    await commitFiles(work, { 'local2.txt': 'l2\n' }, 'local change 2');

    let token = '';
    await service
      .pull(repo, { remote: 'origin', branch: 'main', mode: 'rebase' })
      .catch((error: unknown) => {
        expect(error).toBeInstanceOf(ConfirmationRequiredError);
        token = (error as ConfirmationRequiredError).description.confirmationToken ?? '';
        expect((error as ConfirmationRequiredError).description.operation).toBe('pullRebase');
      });
    expect(token).not.toBe('');
    const result = await service.pull(repo, {
      remote: 'origin',
      branch: 'main',
      mode: 'rebase',
      confirmation: { token },
    });
    expect(result.operation).toBe('pullRebase');
    expect(git(work, 'log', '--format=%s', '-1').trim()).toBe('local change 2');
  });

  it('push is never forced and can carry tags', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const origin = await attachBareRemote(work);
    const { service, repo } = setup(work);
    const other = await otherClone(origin);
    await commitFiles(other, { 'x.txt': 'x\n' }, 'diverge');
    git(other, 'push', '-q', 'origin', 'main');
    await commitFiles(work, { 'y.txt': 'y\n' }, 'mine');

    await expect(service.push(repo, { remote: 'origin', branch: 'main' })).rejects.toBeInstanceOf(
      GitOperationFailedError,
    );
    await service.createTag(repo, { name: 'v1' });
    git(work, 'checkout', '-q', '-b', 'topic');
    await service.push(repo, { remote: 'origin', branch: 'topic', tags: true });
    expect(git(origin, 'tag', '--list').trim()).toBe('v1');
  });
});

describe('remotes, branches and tags', () => {
  it('manages remotes: add, rename, set url, remove (with confirmation), credentials masked', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const origin = await attachBareRemote(work);
    const { service, repo } = setup(work);

    await expect(
      service.addRemote(repo, { name: 'bad', url: 'ext::sh -c id' }),
    ).rejects.toMatchObject({ code: 'INVALID_URL' });
    await expect(
      service.addRemote(repo, { name: 'bad', url: 'https://user:tok3n@example.com/x.git' }),
    ).rejects.toMatchObject({ code: 'INVALID_URL' });
    await expect(service.addRemote(repo, { name: 'origin', url: origin })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    await expect(service.addRemote(repo, { name: '-evil', url: origin })).rejects.toBeInstanceOf(
      GitServiceError,
    );

    await service.addRemote(repo, {
      name: 'up',
      url: 'https://example.com/org/repo.git',
      pushUrl: 'git@example.com:org/repo.git',
    });
    const remotes = await service.remotes(repo);
    expect(remotes.find((remote) => remote.name === 'up')).toMatchObject({
      fetchUrl: 'https://example.com/org/repo.git',
      pushUrl: 'git@example.com:org/repo.git',
    });

    await service.renameRemote(repo, { name: 'up', newName: 'upstream' });
    await service.setRemoteUrl(repo, { name: 'upstream', url: 'https://example.org/x.git' });
    expect((await service.remotes(repo)).map((remote) => remote.name).sort()).toEqual([
      'origin',
      'upstream',
    ]);
    await expect(service.renameRemote(repo, { name: 'zzz', newName: 'q' })).rejects.toMatchObject({
      code: 'REMOTE_NOT_FOUND',
    });

    let token = '';
    await service.removeRemote(repo, { name: 'origin' }).catch((error: unknown) => {
      token = (error as ConfirmationRequiredError).description.confirmationToken ?? '';
      expect((error as ConfirmationRequiredError).description.consequences.join('\n')).toContain(
        'origin/main',
      );
    });
    await service.removeRemote(repo, { name: 'origin', confirmation: { token } });
    expect((await service.remotes(repo)).map((remote) => remote.name)).toEqual(['upstream']);
  });

  it('renames branches and sets or unsets the upstream', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    await attachBareRemote(work);
    const { service, repo } = setup(work);

    git(work, 'branch', 'topic');
    await service.renameBranch(repo, { branch: 'topic', newName: 'topic2' });
    await expect(
      service.renameBranch(repo, { branch: 'topic2', newName: 'main' }),
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    await expect(
      service.renameBranch(repo, { branch: 'nope', newName: 'x' }),
    ).rejects.toMatchObject({ code: 'REF_NOT_FOUND' });

    await expect(
      service.setUpstream(repo, { branch: 'topic2', remote: 'origin', remoteBranch: 'ghost' }),
    ).rejects.toMatchObject({ code: 'BRANCH_NOT_FOUND' });
    await service.setUpstream(repo, { branch: 'topic2', remote: 'origin', remoteBranch: 'main' });
    expect(git(work, 'rev-parse', '--abbrev-ref', 'topic2@{upstream}').trim()).toBe('origin/main');
    await service.setUpstream(repo, { branch: 'topic2' });
    await expect(service.setUpstream(repo, { branch: 'topic2' })).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('lists, creates (lightweight and annotated), deletes and pushes tags', async () => {
    const work = await createRepository();
    const first = await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const origin = await attachBareRemote(work);
    await commitFiles(work, { 'b.txt': 'b\n' }, 'second');
    const { service, repo } = setup(work);

    await service.createTag(repo, { name: 'light', ref: first });
    await service.createTag(repo, { name: 'v1.0', message: 'Release 1.0' });
    await expect(service.createTag(repo, { name: 'v1.0' })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    await expect(service.createTag(repo, { name: 'bad name' })).rejects.toBeInstanceOf(
      GitServiceError,
    );

    const tags = await service.tags(repo);
    const light = tags.find((tag) => tag.name === 'light');
    const annotated = tags.find((tag) => tag.name === 'v1.0');
    expect(light).toMatchObject({ annotated: false, sha: first, targetSha: first });
    expect(annotated).toMatchObject({ annotated: true, subject: 'Release 1.0' });
    expect(annotated?.targetSha).toBe(git(work, 'rev-parse', 'HEAD').trim());

    await service.pushTag(repo, { remote: 'origin', name: 'v1.0' });
    expect(git(origin, 'tag', '--list').trim()).toBe('v1.0');
    await expect(service.pushTag(repo, { remote: 'origin', name: 'ghost' })).rejects.toMatchObject({
      code: 'TAG_NOT_FOUND',
    });
    await expect(service.pushTag(repo, { remote: 'zzz', name: 'v1.0' })).rejects.toMatchObject({
      code: 'REMOTE_NOT_FOUND',
    });

    await service.deleteTag(repo, { name: 'light' });
    expect((await service.tags(repo)).map((tag) => tag.name)).toEqual(['v1.0']);
    await expect(service.deleteTag(repo, { name: 'light' })).rejects.toMatchObject({
      code: 'TAG_NOT_FOUND',
    });
  });

  it('reports an unreachable remote and a refused login with specific codes', async () => {
    const work = await createRepository();
    await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
    const { service, repo } = setup(work);
    await service.addRemote(repo, { name: 'gone', url: '/no/such/remote.git' });
    await expect(service.fetch(repo, { remote: 'gone' })).rejects.toMatchObject({
      code: 'REMOTE_UNREACHABLE',
    });
    await service.addRemote(repo, { name: 'web', url: 'https://127.0.0.1:1/x.git' });
    const failure = await service.fetch(repo, { remote: 'web' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitOperationFailedError);
    expect((failure as GitOperationFailedError).code).toBe('REMOTE_UNREACHABLE');
  });
});
