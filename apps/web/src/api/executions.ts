import type {
  ApiDataResponse,
  ApiListResponse,
  CreateActionRequest,
  ExecutionDetailDto,
  ExecutionDto,
  ExecutionOutputDto,
  ExecutionQueueDto,
  ExecutionStateDto,
  OutputStreamDto,
  ProjectActionDto,
  RunActionRequest,
  UpdateActionRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';

/** Action as returned by the server: the US1 shape plus the US2 scheduling fields. */
export type ActionDto = ProjectActionDto & {
  timeoutMs?: number | null;
  maxAttempts?: number;
};

export type ExecutionListParams = {
  projectId?: string;
  actionId?: string;
  state?: ExecutionStateDto;
  limit?: number;
  offset?: number;
};

export type ExecutionOutputParams = {
  afterSeq?: number;
  stream?: OutputStreamDto;
  limit?: number;
};

export const executionKeys = {
  all: ['executions'] as const,
  lists: ['executions', 'list'] as const,
  list: (params: ExecutionListParams) => ['executions', 'list', params] as const,
  queue: ['executions', 'queue'] as const,
  detail: (id: string) => ['executions', 'detail', id] as const,
  /** Lightweight per-execution state used by quick actions (no attempts/environment). */
  state: (id: string) => ['executions', 'state', id] as const,
};

function post(body?: unknown): RequestInit {
  return body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };
}

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const seg = encodeURIComponent;

/** Builds `?a=1&b=2` from defined, non-empty values; exported for tests. */
export function toQueryString(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

// --- Actions ---------------------------------------------------------------------------

export const createAction = (projectId: string, body: CreateActionRequest) =>
  unwrap(apiRequest<ApiDataResponse<ActionDto>>(`/projects/${seg(projectId)}/actions`, post(body)));

export const updateAction = (actionId: string, body: UpdateActionRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<ActionDto>>(`/actions/${seg(actionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  );

/** Removes the action only; its execution history is kept by the server. */
export const deleteAction = (actionId: string) =>
  apiRequest<void>(`/actions/${seg(actionId)}`, { method: 'DELETE' });

// --- Executions ------------------------------------------------------------------------

/** Enqueues a run; the server answers 202 with the new (queued) execution. */
export const runAction = (actionId: string, request?: RunActionRequest) =>
  unwrap(apiRequest<ApiDataResponse<ExecutionDto>>(`/actions/${seg(actionId)}/run`, post(request)));

/**
 * Same as `runAction` but in a pseudo-terminal (`tty: true`): colours, prompts and keystrokes.
 * Only offered when the server announces `executions.tty`; otherwise it answers 409
 * `TTY_UNAVAILABLE`. A rerun of a `tty` execution keeps `tty` by itself; to re-run a pipe
 * execution in a terminal start its action again with this.
 */
export const runActionInTerminal = (actionId: string, request?: RunActionRequest) =>
  runAction(actionId, { ...request, tty: true });

export function listExecutions(params: ExecutionListParams = {}) {
  return apiRequest<ApiListResponse<ExecutionDto>>(`/executions${toQueryString(params)}`);
}

export const getExecutionQueue = () =>
  unwrap(apiRequest<ApiDataResponse<ExecutionQueueDto>>('/executions/queue'));

export const getExecution = (executionId: string) =>
  unwrap(apiRequest<ApiDataResponse<ExecutionDetailDto>>(`/executions/${seg(executionId)}`));

export const getExecutionOutput = (executionId: string, params: ExecutionOutputParams = {}) =>
  unwrap(
    apiRequest<ApiDataResponse<ExecutionOutputDto>>(
      `/executions/${seg(executionId)}/output${toQueryString(params)}`,
    ),
  );

export const cancelExecution = (executionId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ExecutionDetailDto>>(
      `/executions/${seg(executionId)}/cancel`,
      post(),
    ),
  );

export const rerunExecution = (executionId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ExecutionDto>>(`/executions/${seg(executionId)}/rerun`, post()),
  );

/** Same-origin download link for the raw log (served as an attachment). */
export const executionLogUrl = (executionId: string) =>
  `/api/v1/executions/${seg(executionId)}/log`;
