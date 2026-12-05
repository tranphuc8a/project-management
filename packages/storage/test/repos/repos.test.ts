import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { ProjectsRepository } from '../../src/repositories/projects';
import {
  InvalidRepoInputError,
  RepoNotFoundError,
  RepoPathConflictError,
  ReposRepository,
} from '../../src/repositories/repos';

describe('ReposRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: ReposRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new ReposRepository(database);
  });
  afterEach(() => database.close());

  it('creates, reads, updates and deletes a registration', () => {
    const repo = repository.createRepo({
      name: ' api ',
      path: '/work/api',
      isGit: true,
      tags: ['backend', ' backend ', 'x'],
      now: 10,
    });
    expect(repo).toMatchObject({
      name: 'api',
      path: '/work/api',
      isGit: true,
      tags: ['backend', 'x'],
      description: '',
      createdAt: 10,
      updatedAt: 10,
      lastCheckedAt: 10,
    });
    expect(repository.getRepo(repo.id)).toEqual(repo);
    expect(repository.getRepoByPath('/work/api')).toEqual(repo);

    const updated = repository.updateRepo(repo.id, { name: 'API', description: 'd', now: 20 });
    expect(updated).toMatchObject({ name: 'API', description: 'd', tags: ['backend', 'x'] });
    expect(updated.updatedAt).toBe(20);

    expect(repository.deleteRepo(repo.id)).toBe(true);
    expect(repository.deleteRepo(repo.id)).toBe(false);
    expect(repository.getRepo(repo.id)).toBeNull();
  });

  it('rejects a second registration of the same path and unknown ids', () => {
    repository.createRepo({ name: 'a', path: '/work/a', isGit: false });
    expect(() => repository.createRepo({ name: 'b', path: '/work/a', isGit: true })).toThrow(
      RepoPathConflictError,
    );
    expect(() => repository.updateRepo('missing', { name: 'x' })).toThrow(RepoNotFoundError);
    expect(() => repository.createRepo({ name: '  ', path: '/work/z', isGit: false })).toThrow(
      InvalidRepoInputError,
    );
  });

  it('filters by text, is_git and tag and pages with a total', () => {
    repository.createRepo({ name: 'alpha', path: '/w/alpha', isGit: true, tags: ['x'] });
    repository.createRepo({
      name: 'beta',
      path: '/w/beta',
      isGit: false,
      tags: ['x', 'y'],
      description: '100%_done',
    });
    repository.createRepo({ name: 'gamma', path: '/w/gamma', isGit: true });

    expect(repository.listRepos().items.map((repo) => repo.name)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
    expect(repository.listRepos({ isGit: true }).total).toBe(2);
    expect(repository.listRepos({ tag: 'x' }).items.map((repo) => repo.name)).toEqual([
      'alpha',
      'beta',
    ]);
    expect(repository.listRepos({ query: 'AMM' }).items.map((repo) => repo.name)).toEqual([
      'gamma',
    ]);
    // LIKE wildcards in the query are literals.
    expect(repository.listRepos({ query: '%_d' }).items.map((repo) => repo.name)).toEqual(['beta']);
    expect(repository.listRepos({ query: '%' }).total).toBe(1);

    const page = repository.listRepos({ limit: 2, offset: 2 });
    expect(page.items.map((repo) => repo.name)).toEqual(['gamma']);
    expect(page.total).toBe(3);
  });

  it('records is_git checks and is independent of projects', () => {
    const repo = repository.createRepo({ name: 'a', path: '/work/a', isGit: false, now: 1 });
    const checked = repository.markChecked(repo.id, true, 50);
    expect(checked).toMatchObject({ isGit: true, lastCheckedAt: 50 });

    // The same directory can also be a project; deleting one never affects the other.
    const projects = new ProjectsRepository(database);
    const project = projects.createProject({ name: 'p', path: '/work/a' });
    expect(projects.getProjectByPath('/work/a')?.id).toBe(project.id);
    projects.deleteProject(project.id);
    expect(repository.getRepo(repo.id)).not.toBeNull();
    repository.deleteRepo(repo.id);
    expect(projects.getProjectByPath('/work/a')).toBeNull();
  });
});
