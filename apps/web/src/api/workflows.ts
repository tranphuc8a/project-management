import type {
  ApiDataResponse,
  ApiListResponse,
  CreateWorkflowRequest,
  UpdateWorkflowRequest,
  WorkflowDto,
  WorkflowNodeOutputDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowRunStateDto,
  WorkflowValidateRequest,
  WorkflowValidationResultDto,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/17-workspaces-workflows-contract.md (Workflows). Workflows are local only.

export type WorkflowListParams = { templates?: boolean; projectId?: string };
export type WorkflowRunListParams = {
  workflowId?: string;
  state?: WorkflowRunStateDto;
  limit?: number;
  offset?: number;
};

export const workflowKeys = {
  all: ['workflows'] as const,
  lists: ['workflows', 'list'] as const,
  list: (params: WorkflowListParams) => ['workflows', 'list', params] as const,
  detail: (id: string) => ['workflows', 'detail', id] as const,
  runLists: ['workflows', 'runs'] as const,
  runList: (params: WorkflowRunListParams) => ['workflows', 'runs', params] as const,
  run: (runId: string) => ['workflows', 'run', runId] as const,
  nodeOutput: (runId: string, nodeId: string) => ['workflows', 'output', runId, nodeId] as const,
};

const seg = encodeURIComponent;

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

export function listWorkflows(params: WorkflowListParams = {}) {
  const query = toQueryString({
    templates: params.templates === undefined ? undefined : String(params.templates),
    projectId: params.projectId,
  });
  return unwrap(apiRequest<ApiDataResponse<WorkflowDto[]>>(`/workflows${query}`));
}

export const createWorkflow = (request: CreateWorkflowRequest) =>
  unwrap(apiRequest<ApiDataResponse<WorkflowDto>>('/workflows', json('POST', request)));

/** Always answers 200 for a well-formed body; `valid: false` lists every problem. Saves nothing. */
export const validateWorkflow = (request: WorkflowValidateRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkflowValidationResultDto>>(
      '/workflows/validate',
      json('POST', request),
    ),
  );

export const getWorkflow = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkflowDto>>(`/workflows/${seg(id)}`));

export const updateWorkflow = (id: string, request: UpdateWorkflowRequest) =>
  unwrap(apiRequest<ApiDataResponse<WorkflowDto>>(`/workflows/${seg(id)}`, json('PATCH', request)));

/** Removes the workflow; its runs (running or finished) are kept. */
export const deleteWorkflow = (id: string) =>
  apiRequest<void>(`/workflows/${seg(id)}`, json('DELETE'));

/** Answers 202 with a `queued` run; progress arrives by event or polling. */
export const runWorkflow = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkflowRunDto>>(`/workflows/${seg(id)}/run`, json('POST')));

export const listWorkflowRuns = (params: WorkflowRunListParams = {}) =>
  apiRequest<ApiListResponse<WorkflowRunDto>>(
    `/workflow-runs${toQueryString({
      workflowId: params.workflowId,
      state: params.state,
      limit: params.limit,
      offset: params.offset,
    })}`,
  );

export const getWorkflowRun = (runId: string) =>
  unwrap(apiRequest<ApiDataResponse<WorkflowRunDetailDto>>(`/workflow-runs/${seg(runId)}`));

/** Stops the whole process tree; idempotent for a finished run. */
export const cancelWorkflowRun = (runId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkflowRunDetailDto>>(
      `/workflow-runs/${seg(runId)}/cancel`,
      json('POST'),
    ),
  );

export const getWorkflowNodeOutput = (runId: string, nodeId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<WorkflowNodeOutputDto>>(
      `/workflow-runs/${seg(runId)}/nodes/${seg(nodeId)}/output`,
    ),
  );
