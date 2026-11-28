import type {
  ApiDataResponse,
  GitBranchList,
  GitCheckoutRequest,
  GitCommitRequest,
  GitCreateBranchRequest,
  GitDiff,
  GitFetchRequest,
  GitHistory,
  GitOperationDescription,
  GitOperationRequest,
  GitOperationResult,
  GitPullRequest,
  GitPushRequest,
  GitRemote,
  GitStatus,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/16-environments-git-contract.md (Git). The repository is always the project's
// root: the client never sends a repository path, only paths relative to it.

export const gitKeys = {
  all: ['git'] as const,
  project: (projectId: string) => ['git', projectId] as const,
  status: (projectId: string) => ['git', projectId, 'status'] as const,
  history: (projectId: string) => ['git', projectId, 'history'] as const,
  diff: (projectId: string, path: string | null, staged: boolean) =>
    ['git', projectId, 'diff', path, staged] as const,
  branches: (projectId: string) => ['git', projectId, 'branches'] as const,
  remotes: (projectId: string) => ['git', projectId, 'remotes'] as const,
};

const seg = encodeURIComponent;

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const post = (body?: unknown): RequestInit =>
  body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };

const base = (projectId: string) => `/projects/${seg(projectId)}/git`;

export const getGitStatus = (projectId: string) =>
  unwrap(apiRequest<ApiDataResponse<GitStatus>>(`${base(projectId)}/status`));

export const getGitHistory = (projectId: string, limit = 50, offset = 0) =>
  unwrap(
    apiRequest<ApiDataResponse<GitHistory>>(
      `${base(projectId)}/history${toQueryString({ limit, offset })}`,
    ),
  );

export const getGitDiff = (projectId: string, path: string | null, staged: boolean) =>
  unwrap(
    apiRequest<ApiDataResponse<GitDiff>>(
      `${base(projectId)}/diff${toQueryString({
        path: path ?? undefined,
        staged: staged ? 'true' : 'false',
      })}`,
    ),
  );

export const listGitBranches = (projectId: string) =>
  unwrap(apiRequest<ApiDataResponse<GitBranchList>>(`${base(projectId)}/branches`));

export const listGitRemotes = (projectId: string) =>
  unwrap(apiRequest<ApiDataResponse<GitRemote[]>>(`${base(projectId)}/remotes`));

export const stageGitPaths = (projectId: string, paths: string[]) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/stage`, post({ paths })),
  );

export const unstageGitPaths = (projectId: string, paths: string[]) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/unstage`, post({ paths })),
  );

export const commitGit = (projectId: string, request: GitCommitRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/commit`, post(request)),
  );

export const createGitBranch = (projectId: string, request: GitCreateBranchRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/branch`, post(request)),
  );

export const checkoutGit = (projectId: string, request: GitCheckoutRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/checkout`, post(request)),
  );

export const fetchGit = (projectId: string, request: GitFetchRequest = { prune: false }) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/fetch`, post(request)),
  );

export const pullGit = (projectId: string, request: GitPullRequest = {}) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/pull`, post(request)));

export const pushGit = (projectId: string, request: GitPushRequest = { setUpstream: false }) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${base(projectId)}/push`, post(request)));

/** Step 1 of a destructive operation: what would it do, and which token confirms it? */
export const describeGitOperation = (projectId: string, request: GitOperationRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationDescription>>(
      `${base(projectId)}/operations/describe`,
      post(request),
    ),
  );

/** Step 2: the same request plus the token from `describeGitOperation`. */
export const executeGitOperation = (
  projectId: string,
  request: GitOperationRequest,
  confirmationToken?: string,
) =>
  unwrap(
    apiRequest<ApiDataResponse<GitOperationResult>>(
      `${base(projectId)}/operations/execute`,
      post(
        confirmationToken ? { ...request, confirmation: { token: confirmationToken } } : request,
      ),
    ),
  );
