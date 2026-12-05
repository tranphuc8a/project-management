import type {
  ApiDataResponse,
  CloneJobDto,
  CloneRepoRequest,
  GitConfirmation,
  GitOperationResult,
  GitPullMode,
  GitTag,
  InitRepoAtPathRequest,
  RegisterRepoRequest,
  RepoDto,
  RepoListDto,
  UpdateRepoRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';
import { gitBasePath, type GitTarget } from './git-target';

// Client of docs/20-repos-git-contract.md: repositories registered independently of projects, the
// clone job, and the repository-scoped Git calls (remote, branch, tag, fetch, pull, push). The
// network calls always carry an explicit remote (and branch): there is no `fetch --all` and no
// bare `pull`.

export type RepoListParams = {
  query?: string;
  isGit?: boolean;
  tag?: string;
  limit?: number;
  offset?: number;
};

export const repoKeys = {
  all: ['repos'] as const,
  lists: ['repos', 'list'] as const,
  list: (params: RepoListParams) => ['repos', 'list', params] as const,
  detail: (id: string) => ['repos', 'detail', id] as const,
  ofProject: (projectId: string) => ['repos', 'project', projectId] as const,
  cloneJobs: ['repos', 'clone'] as const,
  cloneJob: (jobId: string) => ['repos', 'clone', jobId] as const,
};

const seg = encodeURIComponent;

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const post = (body?: unknown): RequestInit =>
  body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };

// --- Registry -----------------------------------------------------------------------------

/** `GET /repos` answers `{data, nextCursor, total}` at the top level (not wrapped in `data`). */
export function listRepos(params: RepoListParams = {}): Promise<RepoListDto> {
  return apiRequest<RepoListDto>(
    `/repos${toQueryString({
      query: params.query?.trim() || undefined,
      isGit: params.isGit === undefined ? undefined : params.isGit ? 'true' : 'false',
      tag: params.tag?.trim() || undefined,
      limit: params.limit,
      offset: params.offset,
    })}`,
  );
}

export const getRepo = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>(`/repos/${seg(id)}`));

/** Registers an existing directory; it does not have to be a Git repository. */
export const registerRepo = (input: RegisterRepoRequest) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>('/repos', post(input)));

/** Registers `path` (when new) and runs `git init` in it. */
export const initRepoAtPath = (input: InitRepoAtPathRequest) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>('/repos/init', post(input)));

export const updateRepo = (id: string, patch: UpdateRepoRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<RepoDto>>(`/repos/${seg(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  );

/** Removes the record only; the files stay where they are. */
export const unregisterRepo = (id: string) =>
  apiRequest<void>(`/repos/${seg(id)}`, { method: 'DELETE' });

export const refreshRepo = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>(`/repos/${seg(id)}/refresh`, post()));

/** `git init` in a registered folder that is not a repository yet. */
export const initRepo = (id: string, input: { initialBranch?: string } = {}) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>(`/repos/${seg(id)}/init`, post(input)));

/** The repository of a project's folder (registered on first use). */
export const getProjectRepo = (projectId: string) =>
  unwrap(apiRequest<ApiDataResponse<RepoDto>>(`/projects/${seg(projectId)}/repo`));

// --- Clone job ----------------------------------------------------------------------------

/** Always answers 202 with a running job; poll `getCloneJob` about once a second. */
export const startClone = (input: CloneRepoRequest) =>
  unwrap(apiRequest<ApiDataResponse<CloneJobDto>>('/repos/clone', post(input)));

export const listCloneJobs = () =>
  unwrap(apiRequest<ApiDataResponse<CloneJobDto[]>>('/repos/clone'));

export const getCloneJob = (jobId: string) =>
  unwrap(apiRequest<ApiDataResponse<CloneJobDto>>(`/repos/clone/${seg(jobId)}`));

export const cancelCloneJob = (jobId: string) =>
  unwrap(apiRequest<ApiDataResponse<CloneJobDto>>(`/repos/clone/${seg(jobId)}/cancel`, post()));

// --- Git of one repository ----------------------------------------------------------------

const gitBase = (repoId: string) => gitBasePath({ kind: 'repo', id: repoId } as GitTarget);

const gitPost = (repoId: string, route: string, body?: unknown) =>
  unwrap(apiRequest<ApiDataResponse<GitOperationResult>>(`${gitBase(repoId)}${route}`, post(body)));

export const listGitTags = (repoId: string) =>
  unwrap(apiRequest<ApiDataResponse<GitTag[]>>(`${gitBase(repoId)}/tags`));

export type FetchInput = { remote: string; branch?: string; tags?: boolean; prune?: boolean };
export type PullInput = {
  remote: string;
  branch: string;
  mode?: GitPullMode;
  confirmation?: GitConfirmation;
};
export type PushInput = { remote: string; branch: string; setUpstream?: boolean; tags?: boolean };

export const fetchRepo = (repoId: string, input: FetchInput) => gitPost(repoId, '/fetch', input);

/** `ff-only` and `merge` run at once; `rebase` rewrites commits and goes through a token. */
export const pullRepo = (repoId: string, input: PullInput) => gitPost(repoId, '/pull', input);

/** Never forces: a rejected non-fast-forward push is an error. Force push needs a token. */
export const pushRepo = (repoId: string, input: PushInput) => gitPost(repoId, '/push', input);

export const addGitRemote = (
  repoId: string,
  input: { name: string; url: string; pushUrl?: string },
) => gitPost(repoId, '/remotes', input);

export const renameGitRemote = (repoId: string, name: string, newName: string) =>
  gitPost(repoId, `/remotes/${seg(name)}/rename`, { newName });

/** `push: true` changes the push URL instead of the fetch URL. */
export const setGitRemoteUrl = (repoId: string, name: string, url: string, push = false) =>
  gitPost(repoId, `/remotes/${seg(name)}/url`, { url, push });

export const renameGitBranch = (repoId: string, from: string, to: string) =>
  gitPost(repoId, '/branches/rename', { from, to });

/** Both `remote` and `remoteBranch`, or neither to unset the upstream. */
export const setGitUpstream = (
  repoId: string,
  input: { branch: string; remote?: string; remoteBranch?: string },
) => gitPost(repoId, '/branches/upstream', input);

export const createGitTag = (
  repoId: string,
  input: { name: string; ref?: string; message?: string },
) => gitPost(repoId, '/tags', input);

/** Deletes the tag locally only. */
export const deleteGitTag = (repoId: string, name: string) =>
  gitPost(repoId, '/tags/delete', { name });

export const pushGitTag = (repoId: string, remote: string, name: string) =>
  gitPost(repoId, '/tags/push', { remote, name });
