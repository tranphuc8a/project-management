import type {
  AddWorkspaceMemberRequest,
  ApiDataResponse,
  CreateWorkspaceRequest,
  ReplaceWorkspaceGraphRequest,
  StartWorkspaceRequest,
  UpdateWorkspaceMemberRequest,
  UpdateWorkspaceRequest,
  WorkspaceDependencyDto,
  WorkspaceDependencyRequest,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceReadinessDto,
  WorkspaceRunDto,
  WorkspaceRunOperationDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { apiRequest } from './client';

// Client of docs/17-workspaces-workflows-contract.md (Workspaces). Environment override values
// are write-only: no response carries them, only `envOverrideKeys`.

export const workspaceKeys = {
  all: ['workspaces'] as const,
  list: ['workspaces', 'list'] as const,
  detail: (id: string) => ['workspaces', 'detail', id] as const,
  graph: (id: string) => ['workspaces', 'graph', id] as const,
  readiness: (id: string) => ['workspaces', 'readiness', id] as const,
  status: (id: string) => ['workspaces', 'status', id] as const,
  runs: (id: string) => ['workspaces', 'runs', id] as const,
};

const seg = encodeURIComponent;

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

const base = (id: string) => `/workspaces/${seg(id)}`;

export const listWorkspaces = () =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceDto[]>>('/workspaces'));

export const createWorkspace = (request: CreateWorkspaceRequest) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceDto>>('/workspaces', json('POST', request)));

export const getWorkspace = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceDetailDto>>(base(id)));

export const updateWorkspace = (id: string, request: UpdateWorkspaceRequest) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceDto>>(base(id), json('PATCH', request)));

/** Removes the workspace record only; projects, actions and running processes are untouched. */
export const deleteWorkspace = (id: string) => apiRequest<void>(base(id), json('DELETE'));

export const replaceWorkspaceGraph = (id: string, request: ReplaceWorkspaceGraphRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceDetailDto>>(`${base(id)}/graph`, json('PUT', request)),
  );

export const getWorkspaceGraph = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceGraphDto>>(`${base(id)}/graph`));

export const addWorkspaceMember = (id: string, request: AddWorkspaceMemberRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceMemberDto>>(`${base(id)}/members`, json('POST', request)),
  );

export const updateWorkspaceMember = (
  id: string,
  memberId: string,
  request: UpdateWorkspaceMemberRequest,
) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceMemberDto>>(
      `${base(id)}/members/${seg(memberId)}`,
      json('PATCH', request),
    ),
  );

export const deleteWorkspaceMember = (id: string, memberId: string) =>
  apiRequest<void>(`${base(id)}/members/${seg(memberId)}`, json('DELETE'));

export const addWorkspaceDependency = (id: string, request: WorkspaceDependencyRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceDependencyDto>>(
      `${base(id)}/dependencies`,
      json('POST', request),
    ),
  );

export const deleteWorkspaceDependency = (
  id: string,
  memberId: string,
  dependsOnMemberId: string,
) =>
  apiRequest<void>(
    `${base(id)}/dependencies/${seg(memberId)}/${seg(dependsOnMemberId)}`,
    json('DELETE'),
  );

export const getWorkspaceReadiness = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceReadinessDto>>(`${base(id)}/readiness`));

export const getWorkspaceStatus = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceStatusDto>>(`${base(id)}/status`));

/** Answers 202 at once with every member `pending`; progress arrives by event or polling. */
export const startWorkspace = (id: string, request?: StartWorkspaceRequest) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceRunDto>>(`${base(id)}/start`, json('POST', request)));

export const stopWorkspace = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceRunDto>>(`${base(id)}/stop`, json('POST')));

export const listWorkspaceRuns = (id: string, operation?: WorkspaceRunOperationDto) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceRunDto[]>>(
      `${base(id)}/runs${operation ? `?operation=${operation}` : ''}`,
    ),
  );

export const getWorkspaceRun = (id: string, runId: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceRunDto>>(`${base(id)}/runs/${seg(runId)}`));
