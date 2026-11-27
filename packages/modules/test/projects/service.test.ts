import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, ProjectsRepository } from '@dwp/storage';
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
});
