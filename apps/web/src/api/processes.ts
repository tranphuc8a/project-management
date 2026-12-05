import type {
  ApiDataResponse,
  ProcessDetailDto,
  ProcessListDto,
  ProcessScope,
  StopProcessRequest,
  StopProcessResultDto,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

export type ProcessListParams = {
  scope?: ProcessScope;
  query?: string;
  limit?: number;
};

export const processKeys = {
  all: ['processes'] as const,
  lists: ['processes', 'list'] as const,
  list: (params: ProcessListParams) => ['processes', 'list', params] as const,
  detail: (pid: number) => ['processes', 'detail', pid] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

/** `portal` = managed/orphan/lost only; `all` adds every unmanaged process of the machine. */
export const listProcesses = (params: ProcessListParams = {}) =>
  unwrap(
    apiRequest<ApiDataResponse<ProcessListDto>>(
      `/processes${toQueryString({
        scope: params.scope,
        query: params.query?.trim(),
        limit: params.limit,
      })}`,
    ),
  );

export const getProcess = (pid: number) =>
  unwrap(apiRequest<ApiDataResponse<ProcessDetailDto>>(`/processes/${pid}`));

/**
 * Stops one process. Callers pass the `startTicks` they displayed as `expectedStartTicks` so a
 * reused pid is refused (409) instead of killing someone else's process.
 */
export const stopProcess = (pid: number, body: StopProcessRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<StopProcessResultDto>>(`/processes/${pid}/stop`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
