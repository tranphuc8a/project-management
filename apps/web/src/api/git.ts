import type {
  ApiDataResponse,
  GitBranchList,
  GitConfirmation,
  GitCreateBranchRequest,
  GitDiff,
  GitHistory,
  GitOperationDescription,
  GitOperationRequest,
  GitOperationResult,
  GitRemote,
  GitStatus,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';
import { gitBasePath, gitKeyPrefix, type GitTarget } from './git-target';

// Client of the common Git routes (docs/16, docs/20). Every call addresses a repository through a
// `GitTarget`; a bare string is a project id (the legacy `/projects/:id/git/*` routes) so older
// callers keep working. Fetch, pull and push live in `./repos` because the repository routes
// require an explicit remote and branch.

export type GitOwner = GitTarget | string;

export function toGitTarget(owner: GitOwner): GitTarget {
  return typeof owner === 'string' ? { kind: 'project', id: owner } : owner;
}

export const gitKeys = {
  all: ['git'] as const,
  /** Everything of one repository (status, diffs, history, branches, remotes, tags...). */
  target: (owner: GitOwner) => gitKeyPrefix(toGitTarget(owner)),
  project: (projectId: string) => gitKeyPrefix({ kind: 'project', id: projectId }),
  status: (owner: GitOwner) => [...gitKeyPrefix(toGitTarget(owner)), 'status'] as const,
  history: (owner: GitOwner) => [...gitKeyPrefix(toGitTarget(owner)), 'history'] as const,
  diff: (owner: GitOwner, path: string | null, staged: boolean, untracked = false) =>
    [
      ...gitKeyPrefix(toGitTarget(owner)),
      'diff',
      path,
      staged,
      ...(untracked ? (['untracked'] as const) : []),
    ] as const,
  branches: (owner: GitOwner) => [...gitKeyPrefix(toGitTarget(owner)), 'branches'] as const,
  remotes: (owner: GitOwner) => [...gitKeyPrefix(toGitTarget(owner)), 'remotes'] as const,
  tags: (owner: GitOwner) => [...gitKeyPrefix(toGitTarget(owner)), 'tags'] as const,
};

const base = (owner: GitOwner) => gitBasePath(toGitTarget(owner));

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const post = (body?: unknown): RequestInit =>
  body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };

export const getGitStatus = (owner: GitOwner) =>
  unwrap(apiRequest<ApiDataResponse<GitStatus>>(`${base(owner)}/status`));

export const getGitHistory = (owner: GitOwner, limit = 50, offset = 0) =>
  unwrap(
    apiRequest<ApiDataResponse<GitHistory>>(
      `${base(owner)}/history${toQueryString({ limit, offset })}`,
    ),
  );

/** `untracked`: `path` is an untracked file; the answer shows its content as a new file. */
export const getGitDiff = (
  owner: GitOwner,
  path: string | null,
  staged: boolean,
  untracked = false,
) =>
  unwrap(
    apiRequest<ApiDataResponse<GitDiff>>(
      `${base(owner)}/diff${toQueryString({
        path: path ?? undefined,
        staged: staged ? 'true' : 'false',
        untracked: untracked ? 'true' : undefined,
      })}`,
    ),
  );

export const listGitBranches = (owner: GitOwner) =>
  unwrap(apiRequest<ApiDataResponse<GitBranchList>>(`${base(owner)}/branches`));

export const listGitRemotes = (owner: GitOwner) =>
  unwrap(apiRequest<ApiDataResponse<GitRemote[]>>(`${base(owner)}/remotes`));

export const stageGitPaths = (owner: GitOwner, paths: string[]) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(owner)}/stage`, post({ paths })));

export const unstageGitPaths = (owner: GitOwner, paths: string[]) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(owner)}/unstage`, post({ paths })),
  );

/** Body of a commit; the server defaults every flag to `false`. */
export type GitCommitInput = {
  message?: string;
  amend?: boolean;
  /** Allow a commit without staged changes (not for amend). */
  allowEmpty?: boolean;
  /** Add a `Signed-off-by` trailer. */
  signoff?: boolean;
  confirmation?: GitConfirmation;
};

export const commitGit = (owner: GitOwner, request: GitCommitInput) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(owner)}/commit`, post(request)));

export type GitCreateBranchInput = Pick<GitCreateBranchRequest, 'name'> &
  Partial<Pick<GitCreateBranchRequest, 'from' | 'checkout'>>;

export const createGitBranch = (owner: GitOwner, request: GitCreateBranchInput) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(owner)}/branch`, post(request)));

export type GitCheckoutInput = { ref: string; force?: boolean; confirmation?: GitConfirmation };

export const checkoutGit = (owner: GitOwner, request: GitCheckoutInput) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(owner)}/checkout`, post(request)));

/** Step 1 of a destructive operation: what would it do, and which token confirms it? */
export const describeGitOperation = (owner: GitOwner, request: GitOperationRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationDescription>>(
      `${base(owner)}/operations/describe`,
      post(request),
    ),
  );

/** Step 2: the same request plus the token from `describeGitOperation`. */
export const executeGitOperation = (
  owner: GitOwner,
  request: GitOperationRequest,
  confirmationToken?: string,
) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(
      `${base(owner)}/operations/execute`,
      post(
        confirmationToken ? { ...request, confirmation: { token: confirmationToken } } : request,
      ),
    ),
  );
