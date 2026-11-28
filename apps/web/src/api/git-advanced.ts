import type {
  ApiDataResponse,
  GitBlame,
  GitBranchList,
  GitCherryPickRequest,
  GitCommitDetail,
  GitCompare,
  GitConflicts,
  GitGraph,
  GitMergeRequest,
  GitOperationDescription,
  GitOperationRequest,
  GitOperationResult,
  GitReflog,
  GitRepoState,
  GitResolveRequest,
  GitRevertRequest,
  GitStashDetail,
  GitStashEntry,
  GitStashPushRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';
import { gitBasePath, gitKeyPrefix, type GitTarget } from './git-target';

// Client of docs/21-git-advanced-contract.md. Every call addresses a `GitTarget`, so the same code
// serves an independent repository (`/repos/:id/git/*`) and a project (`/projects/:id/git/*`).

export type GraphScope = { all: boolean; branches: string[]; since?: string };

export const gitAdvancedKeys = {
  /** Everything of one repository (shared with the rest of the Git screens). */
  target: (target: GitTarget) => gitKeyPrefix(target),
  branches: (target: GitTarget) => [...gitKeyPrefix(target), 'adv', 'branches'] as const,
  state: (target: GitTarget) => [...gitKeyPrefix(target), 'adv', 'state'] as const,
  graph: (target: GitTarget, scope: GraphScope) =>
    [
      ...gitKeyPrefix(target),
      'adv',
      'graph',
      scope.all ? 'all' : 'head',
      scope.branches.join(','),
      scope.since ?? '',
    ] as const,
  commit: (target: GitTarget, sha: string, path: string | null) =>
    [...gitKeyPrefix(target), 'adv', 'commit', sha, path] as const,
  compare: (target: GitTarget, base: string, head: string, threeDot: boolean) =>
    [...gitKeyPrefix(target), 'adv', 'compare', base, head, threeDot] as const,
  reflog: (target: GitTarget, ref: string, limit: number) =>
    [...gitKeyPrefix(target), 'adv', 'reflog', ref, limit] as const,
  stashes: (target: GitTarget) => [...gitKeyPrefix(target), 'adv', 'stash'] as const,
  stash: (target: GitTarget, index: number, sha: string) =>
    [...gitKeyPrefix(target), 'adv', 'stash', index, sha] as const,
  conflicts: (target: GitTarget) => [...gitKeyPrefix(target), 'adv', 'conflicts'] as const,
  blame: (target: GitTarget, path: string, rev: string) =>
    [...gitKeyPrefix(target), 'adv', 'blame', path, rev] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const post = (body?: unknown): RequestInit =>
  body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };

const get = <T>(
  target: GitTarget,
  route: string,
  query: Record<string, string | number | undefined> = {},
) =>
  unwrap(apiRequest<ApiDataResponse<T>>(`${gitBasePath(target)}${route}${toQueryString(query)}`));

const write = (target: GitTarget, route: string, body?: unknown) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${gitBasePath(target)}${route}`, post(body)),
  );

// --- Reads ---------------------------------------------------------------------------------

export const listBranches = (target: GitTarget) => get<GitBranchList>(target, '/branches');

export const getRepoState = (target: GitTarget) => get<GitRepoState>(target, '/state');

export type GraphRequest = GraphScope & {
  cursor?: string | null;
  limit?: number;
  /** Ask for the "files +added -deleted" of every commit. */
  stats?: boolean;
};

export const getGraph = (target: GitTarget, request: GraphRequest) =>
  get<GitGraph>(target, '/graph', {
    limit: request.limit ?? 100,
    cursor: request.cursor ?? undefined,
    all: request.all ? 'true' : undefined,
    stats: request.stats ? 'true' : undefined,
    branches: request.branches.length > 0 ? request.branches.join(',') : undefined,
    since: request.since,
  });

export const getCommitDetail = (target: GitTarget, sha: string, path?: string) =>
  get<GitCommitDetail>(target, `/commits/${encodeURIComponent(sha)}`, { path });

export const getCompare = (
  target: GitTarget,
  base: string,
  head: string,
  threeDot = false,
  path?: string,
) =>
  get<GitCompare>(target, '/compare', {
    base,
    head,
    threeDot: threeDot ? 'true' : undefined,
    path,
  });

export const getReflog = (target: GitTarget, limit = 100, ref?: string) =>
  get<GitReflog>(target, '/reflog', { limit, ref });

export const listStashes = (target: GitTarget) => get<GitStashEntry[]>(target, '/stash');

export const getStash = (target: GitTarget, index: number) =>
  get<GitStashDetail>(target, `/stash/${index}`);

export const getConflicts = (target: GitTarget) => get<GitConflicts>(target, '/conflicts');

export const getBlame = (target: GitTarget, path: string, rev?: string) =>
  get<GitBlame>(target, '/blame', { path, rev });

// --- Safe writes (no confirmation token) ------------------------------------------------------

export const mergeGit = (target: GitTarget, request: GitMergeRequest) =>
  write(target, '/merge', request);

export const cherryPickGit = (target: GitTarget, request: GitCherryPickRequest) =>
  write(target, '/cherry-pick', request);

export const revertGit = (target: GitTarget, request: GitRevertRequest) =>
  write(target, '/revert', request);

export const continueGit = (target: GitTarget) => write(target, '/continue');
export const skipGit = (target: GitTarget) => write(target, '/skip');
export const abortGit = (target: GitTarget) => write(target, '/abort');

export const stashPushGit = (target: GitTarget, request: GitStashPushRequest) =>
  write(target, '/stash', request);
export const stashApplyGit = (target: GitTarget, index: number) =>
  write(target, '/stash/apply', { index });
export const stashPopGit = (target: GitTarget, index: number) =>
  write(target, '/stash/pop', { index });
export const stashBranchGit = (target: GitTarget, index: number, name: string) =>
  write(target, '/stash/branch', { index, name });

export const resolveConflictGit = (target: GitTarget, request: GitResolveRequest) =>
  write(target, '/resolve', request);

/** `commit` with the advanced switches (`allowEmpty`, `signoff`). */
export const commitAdvancedGit = (
  target: GitTarget,
  request: { message: string; allowEmpty?: boolean; signoff?: boolean },
) => write(target, '/commit', request);

/** Checkout of a commit, tag or branch (a commit sha leaves HEAD detached). */
export const checkoutRefGit = (target: GitTarget, ref: string) =>
  write(target, '/operations/execute', { operation: 'checkout', ref });

export const createBranchAtGit = (
  target: GitTarget,
  request: { name: string; from: string; checkout: boolean },
) => write(target, '/operations/execute', { operation: 'createBranch', ...request });

export const createTagAtGit = (
  target: GitTarget,
  request: { name: string; ref: string; message?: string },
) => write(target, '/operations/execute', { operation: 'tagCreate', ...request });

// --- Destructive operations: describe, then execute with the token -----------------------------

/** Step 1: what would the operation do, and which token confirms it? */
export const describeOperation = (target: GitTarget, request: GitOperationRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationDescription>>(
      `${gitBasePath(target)}/operations/describe`,
      post(request),
    ),
  );

/** Step 2: the same request plus the token from `describeOperation`. */
export const executeOperation = (
  target: GitTarget,
  request: GitOperationRequest,
  confirmationToken?: string,
) =>
  write(
    target,
    '/operations/execute',
    confirmationToken ? { ...request, confirmation: { token: confirmationToken } } : request,
  );
