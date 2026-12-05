import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectProject } from '../../src/projects/detect';

describe('detectProject', () => {
  let projectPath: string;

  beforeEach(async () => {
    // detectProject trả đường dẫn đã chuẩn hóa (realpath); trên Windows tmpdir() có thể là dạng 8.3 (RUNNER~1).
    projectPath = await realpath(await mkdtemp(join(tmpdir(), 'dwp-detect-')));
  });

  afterEach(async () => {
    await rm(projectPath, { recursive: true, force: true });
  });

  it('suggests project details and actions for a supported Node application', async () => {
    await writeFile(
      join(projectPath, 'package.json'),
      JSON.stringify({
        name: 'sample-web',
        scripts: { build: 'vite build', dev: 'vite --host 127.0.0.1' },
        dependencies: { next: '^15.0.0', react: '^19.0.0' },
      }),
    );

    await expect(detectProject(projectPath)).resolves.toMatchObject({
      status: 'ready',
      name: 'sample-web',
      path: projectPath,
      language: 'JavaScript',
      framework: 'Next.js',
      actions: [
        { category: 'build', name: 'Build', executable: 'npm', args: ['run', 'build'] },
        { category: 'run', name: 'Run', executable: 'npm', args: ['run', 'dev'] },
      ],
    });
  });

  it('detects a supported Go project and provides non-shell action suggestions', async () => {
    await writeFile(join(projectPath, 'go.mod'), 'module example.com/sample\n\ngo 1.22\n');

    const detection = await detectProject(projectPath);

    expect(detection).toMatchObject({
      status: 'ready',
      language: 'Go',
      actions: [
        { category: 'build', executable: 'go', args: ['build', './...'], useShell: false },
        { category: 'test', executable: 'go', args: ['test', './...'], useShell: false },
      ],
    });
  });

  it.each([
    ['Python', 'pyproject.toml', '[project]\nname = "sample"\n'],
    ['Rust', 'Cargo.toml', '[package]\nname = "sample"\nversion = "0.1.0"\n'],
    ['Java', 'pom.xml', '<project></project>'],
    ['Java', 'build.gradle', 'plugins { id "java" }'],
    ['C#', 'Sample.csproj', '<Project></Project>'],
    ['Docker', 'Dockerfile', 'FROM scratch\n'],
  ])('recognizes the supported %s manifest %s', async (language, manifestName, contents) => {
    await writeFile(join(projectPath, manifestName), contents);

    await expect(detectProject(projectPath)).resolves.toMatchObject({
      status: 'ready',
      language,
    });
  });

  it('treats a Dockerfile as packaging metadata when a source stack is present', async () => {
    await writeFile(join(projectPath, 'package.json'), JSON.stringify({ name: 'containerized' }));
    await writeFile(join(projectPath, 'Dockerfile'), 'FROM node:22\n');

    await expect(detectProject(projectPath)).resolves.toMatchObject({
      status: 'ready',
      language: 'JavaScript',
    });
  });

  it('does not guess when supported manifests indicate conflicting stacks', async () => {
    await writeFile(join(projectPath, 'package.json'), JSON.stringify({ name: 'mixed' }));
    await writeFile(join(projectPath, 'go.mod'), 'module example.com/mixed\n');

    const detection = await detectProject(projectPath);

    expect(detection.status).toBe('conflict');
    expect(detection.actions).toEqual([]);
    expect(detection.warnings).not.toHaveLength(0);
  });

  it('reports an unknown stack without inventing actions', async () => {
    await writeFile(join(projectPath, 'README.md'), '# Custom project');

    const detection = await detectProject(projectPath);

    expect(detection).toMatchObject({
      status: 'unknown',
      name: basename(projectPath),
      language: null,
      framework: null,
      actions: [],
    });
  });

  it('marks a path already registered even when its spelling has a trailing separator', async () => {
    await writeFile(join(projectPath, 'go.mod'), 'module example.com/sample\n');

    const detection = await detectProject(projectPath, {
      existingProjectPaths: [`${projectPath}/`],
    });

    expect(detection.status).toBe('duplicate');
    expect(detection.actions).toEqual([]);
  });

  it('only reads project files and never writes detection results into the project', async () => {
    await mkdir(join(projectPath, 'src'));
    const manifest = JSON.stringify({ name: 'read-only', scripts: { build: 'vite build' } });
    await writeFile(join(projectPath, 'package.json'), manifest);
    await writeFile(join(projectPath, 'src', 'main.ts'), 'export {};');
    const entriesBefore = (await readdir(projectPath)).sort();

    await detectProject(projectPath);

    expect((await readdir(projectPath)).sort()).toEqual(entriesBefore);
    await expect(readFile(join(projectPath, 'package.json'), 'utf8')).resolves.toBe(manifest);
  });

  it('does not scan beyond its configured depth bound', async () => {
    const deepDirectory = join(projectPath, 'one', 'two', 'three');
    await mkdir(deepDirectory, { recursive: true });
    await writeFile(join(deepDirectory, 'go.mod'), 'module example.com/deep\n');

    const detection = await detectProject(projectPath);

    expect(detection.status).toBe('unknown');
    expect(detection.actions).toEqual([]);
  });

  it('suggests nested modules within the scan bound', async () => {
    const modulePath = join(projectPath, 'services', 'api');
    await mkdir(modulePath, { recursive: true });
    await writeFile(join(modulePath, 'go.mod'), 'module example.com/api\n');

    await expect(detectProject(projectPath)).resolves.toMatchObject({
      status: 'ready',
      language: 'Go',
      modules: [{ id: 'module:services/api', name: 'api', path: 'services/api', kind: 'go' }],
      actions: [
        { workingDirectory: modulePath, executable: 'go', args: ['build', './...'] },
        { workingDirectory: modulePath, executable: 'go', args: ['test', './...'] },
      ],
    });
  });
});
