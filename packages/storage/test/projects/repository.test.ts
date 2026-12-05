import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { ProjectsRepository, groupProjectsByLanguage } from '../../src/repositories/projects';

describe('ProjectsRepository', () => {
  let directory: string;
  let projectPath: string;
  let database: ReturnType<typeof openDatabase>;
  let repository: ProjectsRepository;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-projects-'));
    projectPath = join(directory, 'project');
    await mkdir(projectPath);
    database = openDatabase(':memory:');
    repository = new ProjectsRepository(database);
  });

  afterEach(async () => {
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('creates, reads, and updates a project record', () => {
    const project = repository.createProject({
      name: 'Sample API',
      path: projectPath,
      description: 'Local service',
      language: 'TypeScript',
      framework: 'Fastify',
      tags: ['api', 'local'],
    });

    expect(repository.getProject(project.id)).toMatchObject({
      id: project.id,
      name: 'Sample API',
      path: projectPath,
      description: 'Local service',
      language: 'TypeScript',
      framework: 'Fastify',
      tags: ['api', 'local'],
      favorite: false,
      pinned: false,
      archived: false,
    });

    expect(repository.updateProject(project.id, { name: 'Updated API' })).toMatchObject({
      id: project.id,
      name: 'Updated API',
    });
  });

  it('supports favorite, pin, archive, and archived-list visibility', () => {
    const project = repository.createProject({ name: 'Archived', path: projectPath });

    repository.setFavorite(project.id, true);
    repository.setPinned(project.id, true);
    repository.setArchived(project.id, true);

    expect(repository.getProject(project.id)).toMatchObject({
      favorite: true,
      pinned: true,
      archived: true,
    });
    expect(repository.listProjects()).toEqual([]);
    expect(repository.listProjects({ includeArchived: true })).toHaveLength(1);
  });

  it('searches and filters projects, and groups the result by language', () => {
    repository.createProject({
      name: 'Alpha API',
      path: join(directory, 'alpha'),
      language: 'TypeScript',
      tags: ['backend'],
    });
    repository.createProject({
      name: 'Beta API',
      path: join(directory, 'beta'),
      language: 'TypeScript',
      tags: ['frontend'],
    });
    repository.createProject({
      name: 'Gamma CLI',
      path: join(directory, 'gamma'),
      language: 'Go',
    });

    const projects = repository.listProjects({
      search: 'api',
      language: 'TypeScript',
      sortBy: 'name',
      sortDirection: 'asc',
    });

    expect(projects.map(({ name }) => name)).toEqual(['Alpha API', 'Beta API']);
    expect(groupProjectsByLanguage(repository.listProjects())).toEqual([
      { language: 'Go', projects: [expect.objectContaining({ name: 'Gamma CLI' })] },
      {
        language: 'TypeScript',
        projects: [
          expect.objectContaining({ name: 'Alpha API' }),
          expect.objectContaining({ name: 'Beta API' }),
        ],
      },
    ]);
  });

  it('persists modules and actions, and deleting the record preserves project files', async () => {
    const sentinel = join(projectPath, 'keep.txt');
    await writeFile(sentinel, 'project data');
    const project = repository.createProject({ name: 'Project', path: projectPath });
    const module = repository.createModule(project.id, {
      name: 'web',
      path: 'apps/web',
      kind: 'service',
      defaultPort: 5173,
    });
    const action = repository.createAction({
      projectId: project.id,
      moduleId: module.id,
      category: 'run',
      name: 'Run web',
      executable: 'npm',
      args: ['run', 'dev'],
      workingDirectory: join(projectPath, 'apps/web'),
    });

    expect(repository.listModules(project.id)).toMatchObject([
      { id: module.id, name: 'web', path: 'apps/web', kind: 'service' },
    ]);
    expect(repository.listActions(project.id)).toMatchObject([
      {
        id: action.id,
        moduleId: module.id,
        executable: 'npm',
        args: ['run', 'dev'],
        useShell: false,
      },
    ]);

    expect(repository.deleteProject(project.id)).toBe(true);

    expect(repository.getProject(project.id)).toBeNull();
    expect(repository.listModules(project.id)).toEqual([]);
    expect(repository.listActions(project.id)).toEqual([]);
    await expect(readFile(sentinel, 'utf8')).resolves.toBe('project data');
  });

  it('updates and deletes module and action records', () => {
    const project = repository.createProject({ name: 'Editable', path: projectPath });
    const module = repository.createModule(project.id, {
      name: 'old-name',
      path: 'old-name',
      kind: 'service',
    });
    const action = repository.createAction({
      projectId: project.id,
      moduleId: module.id,
      category: 'build',
      name: 'Old action',
      executable: 'npm',
      args: ['run', 'build'],
      workingDirectory: projectPath,
    });

    expect(repository.updateModule(module.id, { name: 'web' }).name).toBe('web');
    expect(repository.updateAction(action.id, { name: 'Build web' }).name).toBe('Build web');
    expect(repository.deleteAction(action.id)).toBe(true);
    expect(repository.deleteModule(module.id)).toBe(true);
    expect(repository.getAction(action.id)).toBeNull();
    expect(repository.getModule(module.id)).toBeNull();
  });

  it('rolls back project and related records when an import fails', () => {
    expect(() =>
      repository.createProjectWithRelations(
        { name: 'Atomic import', path: join(directory, 'atomic') },
        [
          { name: 'web', path: 'apps/web', kind: 'service' },
          { name: 'duplicate', path: 'apps/web', kind: 'service' },
        ],
        [],
      ),
    ).toThrow();

    expect(repository.listProjects({ includeArchived: true })).toEqual([]);
  });
  it('stores action timeout and attempt limits with validation', () => {
    const project = repository.createProject({ name: 'Limits', path: projectPath });
    const action = repository.createAction({
      projectId: project.id,
      category: 'run',
      name: 'Serve',
      executable: 'node',
      workingDirectory: projectPath,
      timeoutMs: 5000,
      maxAttempts: 3,
    });
    expect(action).toMatchObject({ timeoutMs: 5000, maxAttempts: 3 });
    expect(repository.updateAction(action.id, { timeoutMs: null })).toMatchObject({
      timeoutMs: null,
      maxAttempts: 3,
    });
    expect(repository.updateAction(action.id, { maxAttempts: 2 }).maxAttempts).toBe(2);
    expect(() => repository.updateAction(action.id, { maxAttempts: 0 })).toThrow(/maxAttempts/);
    expect(() => repository.updateAction(action.id, { timeoutMs: -1 })).toThrow(/timeout/);
    const plain = repository.createAction({
      projectId: project.id,
      category: 'build',
      name: 'Build',
      executable: 'node',
      workingDirectory: projectPath,
    });
    expect(plain).toMatchObject({ timeoutMs: null, maxAttempts: 1 });
  });

  it('stores the optional action port with validation', () => {
    const project = repository.createProject({ name: 'Ports', path: projectPath });
    const base = {
      projectId: project.id,
      category: 'run',
      name: 'serve',
      executable: 'node',
      workingDirectory: projectPath,
    };
    const action = repository.createAction({ ...base, port: 4321 });
    expect(action.port).toBe(4321);
    expect(repository.createAction({ ...base, name: 'plain' }).port).toBeNull();

    expect(repository.updateAction(action.id, { name: 'renamed' }).port).toBe(4321);
    expect(repository.updateAction(action.id, { port: 8080 }).port).toBe(8080);
    expect(repository.updateAction(action.id, { port: null }).port).toBeNull();
    for (const port of [0, 65_536, 1.5]) {
      expect(() => repository.updateAction(action.id, { port })).toThrow(/port/);
      expect(() => repository.createAction({ ...base, port })).toThrow(/port/);
    }
  });

  it('links created actions to modules by index and rolls back when the hook throws', () => {
    const created = repository.createProjectWithRelations(
      { name: 'Linked', path: projectPath },
      [{ name: 'web', path: 'web', kind: 'node' }],
      [
        {
          category: 'run',
          name: 'dev',
          executable: 'npm',
          workingDirectory: projectPath,
          moduleIndex: 0,
        },
        { category: 'test', name: 'all', executable: 'npm', workingDirectory: projectPath },
      ],
    );
    expect(created.actions.map(({ moduleId }) => moduleId)).toEqual([created.modules[0]?.id, null]);

    const otherPath = join(directory, 'other');
    expect(() =>
      repository.createProjectWithRelations(
        { name: 'Broken', path: otherPath },
        [{ name: 'web', path: 'web', kind: 'node' }],
        [],
        () => {
          throw new Error('hook failed');
        },
      ),
    ).toThrow('hook failed');
    expect(repository.hasProjectPath(otherPath)).toBe(false);
    expect(() =>
      repository.createProjectWithRelations(
        { name: 'Bad index', path: otherPath },
        [],
        [
          {
            category: 'run',
            name: 'x',
            executable: 'npm',
            workingDirectory: otherPath,
            moduleIndex: 3,
          },
        ],
      ),
    ).toThrow(RangeError);
    expect(repository.hasProjectPath(otherPath)).toBe(false);
  });
});
