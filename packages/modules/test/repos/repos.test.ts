import { chmod, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CloneJobDto } from '@dwp/contracts';
import {
  openDatabase,
  ProjectsRepository,
  ReposRepository,
  RepoPathConflictError,
} from '@dwp/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { GitService, GitServiceError } from '../../src/git/service';
import {
  CloneJobNotFoundError,
  findForbiddenPathReason,
  ReposService,
  RepoPathInvalidError,
  RepoPathNotAllowedError,
} from '../../src/repos/service';
import {
  attachBareRemote,
  commitFiles,
  createRepository,
  git,
  ISOLATED_GIT_ENV,
  removeTempDirectories,
  tempDirectory,
} from '../git/fixture';

afterEach(removeTempDirectories);

function createServices(options: { env?: Record<string, string>; deniedPaths?: string[] } = {}) {
  const database = openDatabase(':memory:');
  const repos = new ReposRepository(database);
  const projects = new ProjectsRepository(database);
  const gitOptions = { env: { ...ISOLATED_GIT_ENV, ...options.env } };
  const service = new ReposService({
    repos,
    projects,
    projectService: { createProject: async (input) => projects.createProject(input) },
    git: gitOptions,
    deniedPaths: options.deniedPaths ?? [],
    cloneTimeoutMs: 20_000,
  });
  const gitService = new GitService({ projects, repos, git: gitOptions, networkTimeoutMs: 20_000 });
  return { database, repos, projects, service, gitService };
}

/** A bare remote with one commit on `main`, as a local path. */
async function remoteWithHistory(): Promise<string> {
  const work = await createRepository();
  await commitFiles(work, { 'a.txt': 'a\n' }, 'initial');
  return attachBareRemote(work);
}

async function finished(service: ReposService, job: CloneJobDto): Promise<CloneJobDto> {
  return service.waitForClone(job.id);
}

describe('ReposService registry', () => {
  it('registers a plain folder, then init makes it a repository and never overwrites one', async () => {
    const { service } = createServices();
    const folder = await tempDirectory();

    const repo = await service.register({ path: folder, tags: ['x'] });
    expect(repo).toMatchObject({
      path: folder,
      isGit: false,
      exists: true,
      tags: ['x'],
      projects: [],
    });
    await expect(service.register({ path: folder })).rejects.toBeInstanceOf(RepoPathConflictError);

    const inited = await service.init(repo.id, { initialBranch: 'trunk' });
    expect(inited.isGit).toBe(true);
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('trunk');

    await expect(service.init(repo.id)).rejects.toMatchObject({ code: 'ALREADY_A_REPOSITORY' });
    await expect(service.init(repo.id, { initialBranch: '-x' })).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('refuses bad paths and sensitive folders', async () => {
    const { service } = createServices({ deniedPaths: [] });
    await expect(service.register({ path: '/definitely/not/here' })).rejects.toBeInstanceOf(
      RepoPathInvalidError,
    );
    await expect(service.register({ path: '/' })).rejects.toBeInstanceOf(RepoPathNotAllowedError);
    await expect(service.register({ path: '/etc' })).rejects.toBeInstanceOf(
      RepoPathNotAllowedError,
    );
    await expect(service.register({ path: homedir() })).rejects.toBeInstanceOf(
      RepoPathNotAllowedError,
    );

    const data = await tempDirectory('dwp-data-');
    const guarded = createServices({ deniedPaths: [data] }).service;
    await mkdir(join(data, 'sub'));
    await expect(guarded.register({ path: join(data, 'sub') })).rejects.toBeInstanceOf(
      RepoPathNotAllowedError,
    );
    expect(findForbiddenPathReason(join(homedir(), '.ssh'))).toBe('a credential store');
  });

  it('refreshes is_git, lists with filters and unregisters without deleting files', async () => {
    const { service } = createServices();
    const folder = await tempDirectory();
    const repo = await service.register({ path: folder, name: 'Plain' });
    git(folder, 'init', '-q', '-b', 'main');

    expect((await service.refresh(repo.id)).isGit).toBe(true);
    expect((await service.list({ isGit: true })).total).toBe(1);
    expect((await service.list({ query: 'plai', limit: 1 })).data[0]?.id).toBe(repo.id);

    service.unregister(repo.id);
    await expect(service.get(repo.id)).rejects.toThrow('not found');
    expect((await stat(join(folder, '.git'))).isDirectory()).toBe(true);
  });

  it('links a repository to the project that uses its folder', async () => {
    const { service, projects } = createServices();
    const folder = await createRepository();
    const project = projects.createProject({ name: 'proj', path: folder });
    expect((await service.ensureForProject(project.id)).projects).toEqual([
      { id: project.id, name: 'proj' },
    ]);
    const again = await service.ensureForProject(project.id);
    expect((await service.list()).total).toBe(1);
    expect(again.isGit).toBe(true);
  });
});

describe('ReposService clone', () => {
  it('clones a local remote, registers it and optionally creates a project', async () => {
    const { service, projects } = createServices();
    const remote = await remoteWithHistory();
    const parent = await tempDirectory();

    const started = await service.startClone({
      url: remote,
      parentDir: parent,
      directoryName: 'copy',
      depth: 1,
      name: 'Copy',
      tags: ['cloned'],
      asProject: { name: 'copy-project' },
    });
    expect(started.state).toBe('running');
    const job = await finished(service, started);
    expect(job).toMatchObject({ state: 'succeeded', error: null, projectError: null });
    expect(job.repo).toMatchObject({ name: 'Copy', isGit: true, tags: ['cloned'] });
    expect(job.project?.name).toBe('copy-project');
    expect(projects.getProjectByPath(job.targetPath)?.id).toBe(job.project?.id);
    expect((await readdir(job.targetPath)).sort()).toEqual(['.git', 'a.txt']);
    expect(service.getCloneJob(job.id).state).toBe('succeeded');
    expect(service.listCloneJobs()).toHaveLength(1);
  });

  it('refuses an existing non-empty destination, accepts an empty one', async () => {
    const { service } = createServices();
    const remote = await remoteWithHistory();
    const parent = await tempDirectory();
    await mkdir(join(parent, 'full'));
    await writeFile(join(parent, 'full', 'x'), 'x');
    await mkdir(join(parent, 'empty'));

    await expect(
      service.startClone({ url: remote, parentDir: parent, directoryName: 'full' }),
    ).rejects.toMatchObject({ code: 'TARGET_EXISTS' });
    const job = await finished(
      service,
      await service.startClone({ url: remote, parentDir: parent, directoryName: 'empty' }),
    );
    expect(job.state).toBe('succeeded');
  });

  it('refuses dangerous urls and bad names before anything starts', async () => {
    const { service } = createServices();
    const parent = await tempDirectory();
    for (const url of [
      'ext::sh -c touch /tmp/pwned',
      '--upload-pack=touch /tmp/pwned',
      '-oProxyCommand=x',
      'http://example.com/x.git',
      'https://user:pw@example.com/x.git',
      'ssh://-oProxyCommand=evil@host/x',
      'git://example.com/x.git',
      'relative/path',
      'fd::17/foo',
    ]) {
      await expect(service.startClone({ url, parentDir: parent }), url).rejects.toMatchObject({
        code: 'INVALID_URL',
      });
    }
    await expect(
      service.startClone({ url: '/tmp/x.git', parentDir: parent, directoryName: '../escape' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      service.startClone({ url: '/tmp/x.git', parentDir: '/nonexistent-dir' }),
    ).rejects.toBeInstanceOf(RepoPathInvalidError);
    await expect(service.startClone({ url: '/tmp/x.git', parentDir: '/' })).rejects.toBeInstanceOf(
      RepoPathNotAllowedError,
    );
  });

  it('reports a missing source as unreachable and cleans up the destination', async () => {
    const { service } = createServices();
    const parent = await tempDirectory();
    const job = await finished(
      service,
      await service.startClone({ url: join(parent, 'nope.git'), parentDir: parent }),
    );
    expect(job.state).toBe('failed');
    expect(job.error?.code).toBe('REMOTE_UNREACHABLE');
    expect(await readdir(parent)).toEqual([]);
  });

  it('classifies a refused ssh login as AUTH_FAILED and never hangs', async () => {
    const bin = await tempDirectory('dwp-fake-ssh-');
    const fake = join(bin, 'ssh.sh');
    await writeFile(
      fake,
      '#!/bin/sh\necho "git@host: Permission denied (publickey)." >&2\nexit 255\n',
    );
    await chmod(fake, 0o755);
    const { service } = createServices({ env: { GIT_SSH_COMMAND: fake } });
    const parent = await tempDirectory();
    const job = await finished(
      service,
      await service.startClone({ url: 'git@example.invalid:org/repo.git', parentDir: parent }),
    );
    expect(job.state).toBe('failed');
    expect(job.error?.code).toBe('AUTH_FAILED');
    expect(job.error?.message).toContain('never asks for passwords');
    expect(await readdir(parent)).toEqual([]);
  });

  it('reports an unresolvable ssh host as unreachable', async () => {
    const { service } = createServices();
    const parent = await tempDirectory();
    const job = await finished(
      service,
      await service.startClone({
        url: 'ssh://git@no-such-host.invalid/org/repo.git',
        parentDir: parent,
      }),
    );
    expect(job.state).toBe('failed');
    expect(['REMOTE_UNREACHABLE', 'AUTH_FAILED']).toContain(job.error?.code);
  }, 40_000);

  it('cancels a running clone and removes the partial destination', async () => {
    const bin = await tempDirectory('dwp-slow-ssh-');
    const slow = join(bin, 'ssh.sh');
    await writeFile(slow, '#!/bin/sh\nsleep 30\n');
    await chmod(slow, 0o755);
    const { service } = createServices({ env: { GIT_SSH_COMMAND: slow } });
    const parent = await tempDirectory();
    const started = await service.startClone({
      url: 'git@example.invalid:org/repo.git',
      parentDir: parent,
    });
    const cancelled = await service.cancelClone(started.id);
    expect(cancelled.state).toBe('cancelled');
    expect(cancelled.error?.code).toBe('CANCELLED');
    expect(await readdir(parent)).toEqual([]);
    expect(() => service.getCloneJob('missing')).toThrow(CloneJobNotFoundError);
  });

  it('a cloned repository works with repository-scoped git right away', async () => {
    const { service, gitService } = createServices();
    const remote = await remoteWithHistory();
    const parent = await tempDirectory();
    const job = await finished(
      service,
      await service.startClone({ url: remote, parentDir: parent }),
    );
    const repoId = job.repo?.id ?? '';
    const status = await gitService.status({ repoId });
    expect(status.branch).toMatchObject({ name: 'main', upstream: 'origin/main' });
    expect((await gitService.remotes({ repoId }))[0]?.name).toBe('origin');
  });
});
