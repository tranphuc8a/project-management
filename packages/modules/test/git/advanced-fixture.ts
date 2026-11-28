import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitOperationRequest } from '@dwp/contracts';
import type { ProjectRecord } from '@dwp/storage';
import { ConfirmationRequiredError } from '../../src/git/errors';
import { GitService } from '../../src/git/service';
import { createRepository, git, ISOLATED_GIT_ENV } from './fixture';

export const PROJECT = 'project-1';

function projectRecord(path: string, id = PROJECT): ProjectRecord {
  return {
    id,
    name: id,
    description: '',
    path,
    projectType: null,
    language: null,
    framework: null,
    workingDirectory: path,
    defaultPort: null,
    tags: [],
    favorite: false,
    pinned: false,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

export function serviceFor(directory: string): GitService {
  return new GitService({
    projects: { getProject: (id) => (id === PROJECT ? projectRecord(directory) : null) },
    repos: { getRepo: (id) => (id === 'repo-1' ? { path: directory } : null) },
    git: { env: ISOLATED_GIT_ENV },
    networkTimeoutMs: 30_000,
  });
}

export { createRepository, git };

export const read = (directory: string, name: string) => readFile(join(directory, name), 'utf8');
export const head = (directory: string) => git(directory, 'rev-parse', 'HEAD').trim();
export const subjects = (directory: string, ...range: string[]) =>
  git(directory, 'log', '--format=%s', ...range)
    .trim()
    .split('\n')
    .filter(Boolean);

/** Runs a destructive operation the way the API does: describe (token) then execute with it. */
export async function confirmed(
  service: GitService,
  request: GitOperationRequest,
): Promise<ReturnType<GitService['executeOperation']>> {
  const description = await service.describeOperation(PROJECT, request);
  if (!description.confirmationToken) throw new Error('expected a token');
  return service.executeOperation(PROJECT, request, { token: description.confirmationToken });
}

export async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

export async function expectConfirmationError(promise: Promise<unknown>): Promise<void> {
  const error = await caught(promise);
  if (!(error instanceof ConfirmationRequiredError)) {
    throw new Error(`expected ConfirmationRequiredError, got ${String(error)}`);
  }
}
