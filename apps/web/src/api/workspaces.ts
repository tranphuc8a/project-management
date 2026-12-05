import type {
  AddWorkspaceMemberRequest,
  ApiDataResponse,
  CancelWorkspaceRunRequest,
  CreateWorkspaceRequest,
  ImportWorkspaceRequest,
  ReplaceWorkspaceGraphRequest,
  RetryWorkspaceRunRequest,
  RunWorkspaceMemberRequest,
  StartWorkspaceRequest,
  StopWorkspaceMemberRequest,
  UpdateWorkspaceMemberRequest,
  UpdateWorkspaceRequest,
  ValidateWorkspaceGraphRequest,
  WorkspaceDependencyDto,
  WorkspaceDependencyRequest,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceExportFile,
  WorkspaceGraphDto,
  WorkspaceGraphValidationDto,
  WorkspaceImportReportDto,
  WorkspaceMemberDto,
  WorkspaceMemberRunResultDto,
  WorkspaceNodeActionRequest,
  WorkspaceNodeDetailDto,
  WorkspacePlanDto,
  WorkspacePlanRequest,
  WorkspaceReadinessDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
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
  plan: (id: string, operation: string) => ['workspaces', 'plan', id, operation] as const,
  graph: (id: string) => ['workspaces', 'graph', id] as const,
  readiness: (id: string) => ['workspaces', 'readiness', id] as const,
  status: (id: string) => ['workspaces', 'status', id] as const,
  runs: (id: string) => ['workspaces', 'runs', id] as const,
  node: (id: string, runId: string, memberId: string) =>
    ['workspaces', 'node', id, runId, memberId] as const,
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

/** Checks a graph without saving it (cycles, unknown members, warnings): used by the canvas editor. */
export const validateWorkspaceGraph = (id: string, request: ValidateWorkspaceGraphRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceGraphValidationDto>>(
      `${base(id)}/graph/validate`,
      json('POST', request),
    ),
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

// --- Node actions and retry (docs/design/15 §3.2; FB-D2 routes) ---------------------------------

const runBase = (id: string, runId: string) => `${base(id)}/runs/${seg(runId)}`;

/** One member of a run with its attempts and the actions run ad hoc on it. */
export const getWorkspaceNode = (id: string, runId: string, memberId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceNodeDetailDto>>(
      `${runBase(id, runId)}/nodes/${seg(memberId)}`,
    ),
  );

/**
 * A manual action on one member of a run. 409 `WORKSPACE_NODE_ACTION_INVALID` (with `state` and
 * `allowed`) when its state no longer allows it; 409 `WORKSPACE_BUSY` when another run is active.
 */
export const performWorkspaceNodeAction = (
  id: string,
  runId: string,
  memberId: string,
  request: WorkspaceNodeActionRequest,
) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceRunMemberDto>>(
      `${runBase(id, runId)}/nodes/${seg(memberId)}/actions`,
      json('POST', request),
    ),
  );

/** Cancels what the run has not started (and, with `stopStarted`, what it started). Idempotent. */
export const cancelWorkspaceRun = (
  id: string,
  runId: string,
  request?: CancelWorkspaceRunRequest,
) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceRunDto>>(
      `${runBase(id, runId)}/cancel`,
      json('POST', request ?? {}),
    ),
  );

/** Answers 202 with the NEW run (`resumeOf` = `runId`). */
export const retryWorkspaceRun = (id: string, runId: string, request: RetryWorkspaceRunRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceRunDto>>(
      `${runBase(id, runId)}/retry`,
      json('POST', request),
    ),
  );

/** "Run this node": a run limited to it (and its neighbours if asked). 202. */
export const runWorkspaceMember = (
  id: string,
  memberId: string,
  request: RunWorkspaceMemberRequest = {},
) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceMemberRunResultDto>>(
      `${base(id)}/members/${seg(memberId)}/run`,
      json('POST', request),
    ),
  );

/** Stops one member (what depends on it first, unless `cascade: false`). 202 with the stop run. */
export const stopWorkspaceMember = (
  id: string,
  memberId: string,
  request: StopWorkspaceMemberRequest = {},
) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceRunDto>>(
      `${base(id)}/members/${seg(memberId)}/stop`,
      json('POST', request),
    ),
  );

// --- Plan (dry-run) and export/import (docs/design/15 §2.5.6, §2.8; FB-D7a) -----------------------

/** What a start or stop would do. Nothing is started or written. */
export const planWorkspace = (id: string, request: WorkspacePlanRequest = {}) =>
  unwrap(apiRequest<ApiDataResponse<WorkspacePlanDto>>(`${base(id)}/plan`, json('POST', request)));

/** The graph configuration as a portable file (no run history, no environment values). */
export const exportWorkspace = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkspaceExportFile>>(`${base(id)}/export`));

export type WorkspaceImportInput = Omit<ImportWorkspaceRequest, 'mode'>;

/** Reads a file against this machine; writes nothing. */
export const checkWorkspaceImport = (request: WorkspaceImportInput) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkspaceImportReportDto>>(
      '/workspaces/import',
      json('POST', { ...request, mode: 'check' }),
    ),
  );

/** Creates a NEW workspace from the file; 422 (`details.report`) while a problem is left. */
export const applyWorkspaceImport = (request: WorkspaceImportInput) =>
  unwrap(
    apiRequest<
      ApiDataResponse<{ workspace: WorkspaceDetailDto; report: WorkspaceImportReportDto }>
    >('/workspaces/import', json('POST', { ...request, mode: 'apply' })),
  );
