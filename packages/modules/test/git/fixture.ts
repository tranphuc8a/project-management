import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Keeps the developer's global git config (signing, hooks, templates) out of the tests. */
export const ISOLATED_GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
} as const;

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...ISOLATED_GIT_ENV, LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const cleanups: string[] = [];

export async function tempDirectory(prefix = 'dwp-git-'): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  cleanups.push(directory);
  return directory;
}

export async function removeTempDirectories(): Promise<void> {
  await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

export async function createRepository(): Promise<string> {
  const directory = await tempDirectory();
  git(directory, 'init', '-q', '-b', 'main');
  git(directory, 'config', 'user.name', 'Test User');
  git(directory, 'config', 'user.email', 'test@example.com');
  git(directory, 'config', 'commit.gpgsign', 'false');
  return directory;
}

export async function write(directory: string, name: string, content: string): Promise<void> {
  await writeFile(join(directory, name), content);
}

/** Writes `files` and commits them; returns the new commit id. */
export async function commitFiles(
  directory: string,
  files: Record<string, string>,
  message: string,
): Promise<string> {
  for (const [name, content] of Object.entries(files)) {
    await write(directory, name, content);
  }
  git(directory, 'add', '-A');
  git(directory, 'commit', '-q', '-m', message);
  return git(directory, 'rev-parse', 'HEAD').trim();
}

/** A bare repository used as `origin`, with the working repository's `main` pushed to it. */
export async function attachBareRemote(directory: string, name = 'origin'): Promise<string> {
  const bare = await tempDirectory('dwp-git-remote-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(directory, 'remote', 'add', name, bare);
  git(directory, 'push', '-q', '-u', name, 'main');
  return bare;
}
