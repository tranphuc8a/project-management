import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectDetector } from '../../src/projects/detector';

describe('ProjectDetector', () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    await Promise.all(
      temporaryDirectories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  it('passes registered paths into the read-only core detector', async () => {
    const projectPath = await mkdtemp(join(tmpdir(), 'dwp-detector-'));
    temporaryDirectories.push(projectPath);
    await writeFile(join(projectPath, 'package.json'), JSON.stringify({ name: 'duplicate' }));
    let pathLookups = 0;
    const detector = new ProjectDetector(async () => {
      pathLookups += 1;
      return [`${projectPath}/`];
    });

    await expect(detector.detect(projectPath)).resolves.toMatchObject({
      status: 'duplicate',
      actions: [],
    });
    expect(pathLookups).toBe(1);
  });
});
