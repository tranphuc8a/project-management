import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvironmentsRepository, openDatabase, ProjectsRepository, SecretBox } from '@dwp/storage';
import { ProjectDetector } from '../../src/projects/detector';
import { ProjectsService } from '../../src/projects/service';

describe('ProjectsService', () => {
  const temporaryDirectories: string[] = [];
  const databases: ReturnType<typeof openDatabase>[] = [];

  afterEach(async () => {
    for (const database of databases.splice(0)) {
      database.close();
    }
    await Promise.all(
      temporaryDirectories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  it('imports only accepted suggestions and leaves the project directory unchanged', async () => {
    const projectPath = await mkdtemp(join(tmpdir(), 'dwp-import-'));
    temporaryDirectories.push(projectPath);
    await writeFile(
      join(projectPath, 'package.json'),
      JSON.stringify({
        name: 'reviewed-app',
        scripts: { build: 'vite build', dev: 'vite --host 127.0.0.1' },
      }),
    );
    const entriesBefore = (await readdir(projectPath)).sort();
    const database = openDatabase(':memory:');
    databases.push(database);
    const repository = new ProjectsRepository(database);
    const detector = new ProjectDetector(async () =>
      repository.listProjects({ includeArchived: true }).map(({ path }) => path),
    );
    const service = new ProjectsService(repository, detector);
    const detection = await service.detect(projectPath);
    const buildSuggestion = detection.actions.find(({ category }) => category === 'build');

    if (!buildSuggestion) {
      throw new Error('The Node detector did not suggest a build action.');
    }
    const imported = await service.importProject({
      path: projectPath,
      accept: [buildSuggestion.id],
    });

    expect(imported.project).toMatchObject({
      name: 'reviewed-app',
      path: projectPath,
      language: 'JavaScript',
    });
    expect(imported.actions.map(({ category }) => category)).toEqual(['build']);
    await expect(readdir(projectPath)).resolves.toEqual(entriesBefore);
    await expect(service.detect(projectPath)).resolves.toMatchObject({ status: 'duplicate' });
  });

  it('rejects unknown suggestion identifiers without creating a project record', async () => {
    const projectPath = await mkdtemp(join(tmpdir(), 'dwp-import-invalid-'));
    temporaryDirectories.push(projectPath);
    await writeFile(join(projectPath, 'go.mod'), 'module example.com/invalid\n');
    const database = openDatabase(':memory:');
    databases.push(database);
    const repository = new ProjectsRepository(database);
    const detector = new ProjectDetector(() => []);
    const service = new ProjectsService(repository, detector);

    await expect(
      service.importProject({ path: projectPath, accept: ['unknown-suggestion'] }),
    ).rejects.toMatchObject({
      code: 'INVALID_SUGGESTION_SELECTION',
    });
    expect(repository.listProjects({ includeArchived: true })).toEqual([]);
  });

  describe('duplicateProject', () => {
    async function folder(...subdirectories: string[]): Promise<string> {
      const directory = await mkdtemp(join(tmpdir(), 'dwp-duplicate-'));
      temporaryDirectories.push(directory);
      for (const subdirectory of subdirectories) {
        await mkdir(join(directory, subdirectory), { recursive: true });
      }
      return directory;
    }

    async function setup() {
      const sourcePath = await folder('apps/web', 'apps/api', 'tools');
      const targetPath = await folder('apps/web', 'apps/api');
      const database = openDatabase(':memory:');
      databases.push(database);
      const repository = new ProjectsRepository(database);
      const environments = new EnvironmentsRepository(database, new SecretBox(randomBytes(32)));
      const service = new ProjectsService(repository, new ProjectDetector(() => []), {
        environments,
      });
      const source = repository.createProject({
        name: 'source',
        path: sourcePath,
        description: 'the original',
        projectType: 'monorepo',
        language: 'TypeScript',
        framework: 'Fastify',
        defaultPort: 4000,
        tags: ['work', 'api'],
        workingDirectory: join(sourcePath, 'apps'),
      });
      const web = repository.createModule(source.id, {
        name: 'web',
        path: 'apps/web',
        kind: 'node',
        defaultPort: 5173,
      });
      const tools = repository.createModule(source.id, {
        name: 'tools',
        path: 'tools',
        kind: 'node',
      });
      const dev = repository.createAction({
        projectId: source.id,
        moduleId: web.id,
        category: 'run',
        name: 'dev',
        description: 'start it',
        executable: 'npm',
        args: ['run', 'dev'],
        useShell: true,
        workingDirectory: join(sourcePath, 'apps/web'),
        timeoutMs: 60_000,
        maxAttempts: 3,
        port: 5173,
      });
      const lint = repository.createAction({
        projectId: source.id,
        moduleId: tools.id,
        category: 'build',
        name: 'lint tools',
        executable: 'eslint',
        workingDirectory: join(sourcePath, 'tools'),
      });
      return {
        database,
        repository,
        environments,
        service,
        source,
        sourcePath,
        targetPath,
        web,
        dev,
        lint,
      };
    }

    it('copies metadata, modules and actions, mapping folders to the new path', async () => {
      const { repository, service, source, targetPath, dev } = await setup();

      const result = await service.duplicateProject(source.id, {
        name: 'copy',
        path: targetPath,
      });

      expect(result.project).toMatchObject({
        name: 'copy',
        path: targetPath,
        description: 'the original',
        projectType: 'monorepo',
        language: 'TypeScript',
        framework: 'Fastify',
        defaultPort: 4000,
        tags: ['work', 'api'],
        workingDirectory: join(targetPath, 'apps'),
        favorite: false,
      });
      expect(result.project.id).not.toBe(source.id);
      expect(result.modules).toHaveLength(1);
      expect(result.modules[0]).toMatchObject({
        projectId: result.project.id,
        name: 'web',
        path: 'apps/web',
        kind: 'node',
        defaultPort: 5173,
      });
      expect(result.actions).toHaveLength(1);
      expect(result.actions[0]).toMatchObject({
        projectId: result.project.id,
        moduleId: result.modules[0]?.id,
        category: 'run',
        name: 'dev',
        description: 'start it',
        executable: 'npm',
        args: ['run', 'dev'],
        useShell: true,
        workingDirectory: join(targetPath, 'apps/web'),
        timeoutMs: 60_000,
        maxAttempts: 3,
        port: 5173,
      });
      expect(result.actions[0]?.id).not.toBe(dev.id);
      expect(repository.listActions(result.project.id)).toEqual(result.actions);
      // the source project is untouched
      expect(repository.getProject(source.id)).toEqual(source);
      expect(repository.listActions(source.id)).toHaveLength(2);
      expect(repository.listModules(source.id)).toHaveLength(2);
    });

    it('reports modules and actions whose folder is missing in the new path instead of storing them', async () => {
      const { service, source, targetPath } = await setup();

      const { skipped, modules, actions } = await service.duplicateProject(source.id, {
        name: 'copy',
        path: targetPath,
      });

      expect(modules.map(({ name }) => name)).toEqual(['web']);
      expect(actions.map(({ name }) => name)).toEqual(['dev']);
      expect(skipped).toEqual([
        expect.objectContaining({ kind: 'module', name: 'tools', reason: expect.any(String) }),
        expect.objectContaining({ kind: 'action', name: 'lint tools', reason: expect.any(String) }),
      ]);
    });

    it('falls back to the root for a project working directory that does not exist there', async () => {
      const sourcePath = await folder('only-here');
      const targetPath = await folder();
      const database = openDatabase(':memory:');
      databases.push(database);
      const repository = new ProjectsRepository(database);
      const service = new ProjectsService(repository, new ProjectDetector(() => []));
      const source = repository.createProject({
        name: 'source',
        path: sourcePath,
        workingDirectory: join(sourcePath, 'only-here'),
      });

      const result = await service.duplicateProject(source.id, { name: 'copy', path: targetPath });

      expect(result.project.workingDirectory).toBe(targetPath);
      expect(result.skipped).toEqual([expect.objectContaining({ kind: 'project' })]);
    });

    it('honours the include flags', async () => {
      const { repository, service, source, targetPath } = await setup();

      const result = await service.duplicateProject(source.id, {
        name: 'bare',
        path: targetPath,
        includeModules: false,
        includeActions: false,
        includeTags: false,
      });

      expect(result.project.tags).toEqual([]);
      expect(result.modules).toEqual([]);
      expect(result.actions).toEqual([]);
      expect(result.skipped).toEqual([]);
      expect(repository.listModules(result.project.id)).toEqual([]);
      expect(repository.listActions(result.project.id)).toEqual([]);
    });

    it('keeps actions without their module when modules are not copied', async () => {
      const { service, source, targetPath } = await setup();

      const result = await service.duplicateProject(source.id, {
        name: 'copy',
        path: targetPath,
        includeModules: false,
      });

      expect(result.modules).toEqual([]);
      expect(result.actions).toEqual([expect.objectContaining({ name: 'dev', moduleId: null })]);
    });

    it('links the environment profile of actions only when asked', async () => {
      const { environments, service, source, targetPath, dev } = await setup();
      const profile = environments.createProfile({ name: 'shared', kind: 'custom' });
      environments.selectProfileForAction(dev.id, profile.id);

      const without = await service.duplicateProject(source.id, { name: 'a', path: targetPath });
      expect(without.actions.map(({ id }) => environments.getSelectedProfileId(id))).toEqual([
        null,
      ]);

      const otherTarget = await folder('apps/web');
      const withLink = await service.duplicateProject(source.id, {
        name: 'b',
        path: otherTarget,
        includeEnvProfileLink: true,
      });
      expect(withLink.actions.map(({ id }) => environments.getSelectedProfileId(id))).toEqual([
        profile.id,
      ]);
      // the source keeps its own selection
      expect(environments.getSelectedProfileId(dev.id)).toBe(profile.id);
    });

    it('does not copy execution history', async () => {
      const { database, service, source, targetPath, dev } = await setup();
      database
        .prepare(
          `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
           VALUES ('e1', ?, ?, 'dev', 'succeeded', '{}', 1)`,
        )
        .run(source.id, dev.id);
      const count = (projectId: string): number =>
        Number(
          (
            database
              .prepare('SELECT count(*) AS n FROM executions WHERE project_id = ?')
              .get(projectId) as { n: unknown }
          ).n,
        );
      const copy = await service.duplicateProject(source.id, { name: 'copy', path: targetPath });

      expect(count(source.id)).toBe(1);
      expect(count(copy.project.id)).toBe(0);
    });

    it('rejects the source folder with an explanation, an unknown project and a taken path', async () => {
      const { service, source, sourcePath, targetPath } = await setup();

      await expect(
        service.duplicateProject(source.id, { name: 'same', path: sourcePath }),
      ).rejects.toMatchObject({ name: 'ProjectDuplicateError', code: 'SAME_PATH' });
      await expect(
        service.duplicateProject('missing', { name: 'copy', path: targetPath }),
      ).rejects.toMatchObject({ name: 'ProjectNotFoundError' });
      await service.duplicateProject(source.id, { name: 'copy', path: targetPath });
      await expect(
        service.duplicateProject(source.id, { name: 'again', path: targetPath }),
      ).rejects.toMatchObject({ name: 'ProjectPathConflictError' });
    });

    it('rejects missing, non-directory and sensitive paths', async () => {
      const { service, source, targetPath } = await setup();
      const file = join(targetPath, 'file.txt');
      await writeFile(file, 'x');

      await expect(
        service.duplicateProject(source.id, { name: 'c', path: join(targetPath, 'nope') }),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(
        service.duplicateProject(source.id, { name: 'c', path: file }),
      ).rejects.toMatchObject({ code: 'NOT_A_DIRECTORY' });
      await expect(
        service.duplicateProject(source.id, { name: 'c', path: '/etc' }),
      ).rejects.toMatchObject({ code: 'PATH_NOT_ALLOWED' });
    });

    it('rolls back every record when a later one cannot be stored', async () => {
      const { database, repository, service, source, targetPath } = await setup();
      // the failure comes after the project and its module were written
      database.exec(
        `CREATE TRIGGER fail_dev BEFORE INSERT ON actions WHEN new.name = 'dev'
         BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
      );
      const projectsBefore = repository.listProjects({ includeArchived: true });

      await expect(
        service.duplicateProject(source.id, { name: 'copy', path: targetPath }),
      ).rejects.toThrow('forced failure');

      expect(repository.listProjects({ includeArchived: true })).toEqual(projectsBefore);
      expect(repository.hasProjectPath(targetPath)).toBe(false);
      expect(database.prepare('SELECT count(*) AS n FROM project_modules').get()).toEqual({ n: 2 });
      expect(repository.listActions(source.id)).toHaveLength(2);
    });
  });
});
