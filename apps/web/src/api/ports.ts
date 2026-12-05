import type {
  ApiDataResponse,
  CreatePortBindingRequest,
  PortBindingDto,
  PortBindingListQuery,
  PortCheckDto,
  PortListDto,
  PortPreflightDto,
  PortPreflightRequest,
  PortSuggestionsDto,
  UpdatePortBindingRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

export const portKeys = {
  all: ['ports'] as const,
  lists: ['ports', 'list'] as const,
  list: (query: string) => ['ports', 'list', query] as const,
  check: (port: number) => ['ports', 'check', port] as const,
  suggest: (port: number, count: number) => ['ports', 'suggest', port, count] as const,
  bindings: ['ports', 'bindings'] as const,
  bindingList: (params: PortBindingListQuery) => ['ports', 'bindings', params] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

/** TCP listeners and who holds them; `query` matches the owner command and the port number. */
export const listPorts = (query = '') =>
  unwrap(
    apiRequest<ApiDataResponse<PortListDto>>(`/ports${toQueryString({ query: query.trim() })}`),
  );

export const checkPort = (port: number) =>
  unwrap(apiRequest<ApiDataResponse<PortCheckDto>>(`/ports/${port}`));

export const suggestPorts = (port: number, count = 3) =>
  unwrap(
    apiRequest<ApiDataResponse<PortSuggestionsDto>>(
      `/ports/${port}/suggest${toQueryString({ count })}`,
    ),
  );

/** Reports whether the port an action will use is taken. It never stops the owner. */
export const preflightPort = (request: PortPreflightRequest) =>
  unwrap(apiRequest<ApiDataResponse<PortPreflightDto>>('/ports/preflight', json('POST', request)));

export const listPortBindings = (params: PortBindingListQuery = {}) =>
  unwrap(
    apiRequest<ApiDataResponse<PortBindingDto[]>>(
      `/ports/bindings${toQueryString({
        projectId: params.projectId,
        actionId: params.actionId,
        port: params.port,
      })}`,
    ),
  );

export const createPortBinding = (request: CreatePortBindingRequest) =>
  unwrap(apiRequest<ApiDataResponse<PortBindingDto>>('/ports/bindings', json('POST', request)));

export const updatePortBinding = (id: string, request: UpdatePortBindingRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<PortBindingDto>>(
      `/ports/bindings/${encodeURIComponent(id)}`,
      json('PATCH', request),
    ),
  );

export const deletePortBinding = (id: string) =>
  apiRequest<void>(`/ports/bindings/${encodeURIComponent(id)}`, { method: 'DELETE' });
