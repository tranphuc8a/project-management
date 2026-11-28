import type {
  ApiDataResponse,
  ApiListResponse,
  ProjectDetectionDto,
  ProjectDto,
  ProjectImportDto,
  ProjectListItemDto,
  ProjectDuplicateDto,
  ProjectModuleDto,
  UpdateProjectRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import type { ActionDto } from './executions';

export type ProjectListParams = {
  search?: string;
  language?: string;
  tag?: string;
  favorite?: boolean;
  pinned?: boolean;
  includeArchived?: boolean;
  sortBy?: 'name' | 'createdAt' | 'updatedAt' | 'favorite' | 'pinned';
  sortDirection?: 'asc' | 'desc';
  limit?: number;
};

export type ProjectFlag = 'favorite' | 'pin' | 'archive';

export const projectKeys = {
  all: ['projects'] as const,
  lists: ['projects', 'list'] as const,
  list: (params: ProjectListParams) => ['projects', 'list', params] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
  modules: (id: string) => ['projects', 'modules', id] as const,
  actions: (id: string) => ['projects', 'actions', id] as const,
};

function post(body?: unknown): RequestInit {
  return body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) };
}

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

export function listProjects(params: ProjectListParams = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  return apiRequest<ApiListResponse<ProjectListItemDto>>(`/projects${suffix}`);
}

export const getProject = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<ProjectDto>>(`/projects/${encodeURIComponent(id)}`));

export const listModules = (projectId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectModuleDto[]>>(
      `/projects/${encodeURIComponent(projectId)}/modules`,
    ),
  );

export const listActions = (projectId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ActionDto[]>>(`/projects/${encodeURIComponent(projectId)}/actions`),
  );

export const detectProject = (path: string) =>
  unwrap(apiRequest<ApiDataResponse<ProjectDetectionDto>>('/projects/detect', post({ path })));

export const importProject = (path: string, accept: string[]) =>
  unwrap(apiRequest<ApiDataResponse<ProjectImportDto>>('/projects/import', post({ path, accept })));

export const createProject = (input: { name: string; path: string }) =>
  unwrap(apiRequest<ApiDataResponse<ProjectDto>>('/projects', post(input)));

export const setProjectFlag = (id: string, flag: ProjectFlag, value: boolean) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectDto>>(
      `/projects/${encodeURIComponent(id)}/${flag}`,
      post({ value }),
    ),
  );

/** Deletes the project record only; project files are never touched. */
export const deleteProjectRecord = (id: string) =>
  apiRequest<void>(`/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  });

/** PATCH /projects/:id: only the fields present are changed. */
export const updateProject = (id: string, patch: ProjectPatch) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectDto>>(`/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  );

export type ProjectPatch = Pick<
  UpdateProjectRequest,
  | 'name'
  | 'description'
  | 'projectType'
  | 'language'
  | 'framework'
  | 'workingDirectory'
  | 'defaultPort'
  | 'tags'
>;

export type ModuleInput = {
  name: string;
  /** Existing directory inside the project (relative to the project root). */
  path: string;
  kind: string;
  defaultPort?: number | null;
};

export const createModule = (projectId: string, input: ModuleInput) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectModuleDto>>(
      `/projects/${encodeURIComponent(projectId)}/modules`,
      post(input),
    ),
  );

export const updateModule = (projectId: string, moduleId: string, patch: Partial<ModuleInput>) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectModuleDto>>(
      `/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(moduleId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  );

/** Removes the module record only; its directory and files are never touched. */
export const deleteModule = (projectId: string, moduleId: string) =>
  apiRequest<void>(
    `/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(moduleId)}`,
    { method: 'DELETE' },
  );

// --- Configuration duplicate -------------------------------------------------------------------
// Only called when `useFeature('projects.duplicate')` is true (see ./features.ts). Cloning a remote
// repository goes through `startClone` in ./repos.ts.

export type DuplicateProjectInput = {
  name: string;
  /** Existing directory, different from the source project's. */
  path: string;
  includeModules: boolean;
  includeActions: boolean;
  includeTags: boolean;
  includeEnvProfileLink: boolean;
};

/** POST /projects/:id/duplicate: copies the configuration record, never files. */
export const duplicateProject = (id: string, input: DuplicateProjectInput) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectDuplicateDto>>(
      `/projects/${encodeURIComponent(id)}/duplicate`,
      post(input),
    ),
  );
