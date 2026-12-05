import type {
  ApiDataResponse,
  CreateEnvProfileRequest,
  EnvHistoryEntryDto,
  EnvPreviewDto,
  EnvProfileDetailDto,
  EnvProfileDto,
  EnvProfileExport,
  EnvSecretAuditEntryDto,
  EnvVariableDto,
  ImportEnvProfileRequest,
  ReplaceEnvVariablesRequest,
  RevealSecretResponse,
  SetEnvVariableRequest,
  UpdateEnvProfileRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/16-environments-git-contract.md (Environments). Secret values only ever come
// from `revealEnvSecret` and `exportEnvProfile(includeSecrets)`; neither result goes through the
// query cache: callers hold the value in component state and drop it quickly.

export const envKeys = {
  all: ['environments'] as const,
  profiles: ['environments', 'profiles'] as const,
  profile: (id: string) => ['environments', 'profile', id] as const,
  history: (id: string, limit: number) => ['environments', 'history', id, limit] as const,
  audit: (profileId: string | null, limit: number) =>
    ['environments', 'audit', profileId, limit] as const,
  actionProfile: (actionId: string) => ['environments', 'action-profile', actionId] as const,
  preview: (actionId: string, workspaceId: string | null) =>
    ['environments', 'preview', actionId, workspaceId] as const,
  scoped: (scope: 'project' | 'action', id: string) =>
    ['environments', 'scoped', scope, id] as const,
};

export type ActionEnvProfileDto = { actionId: string; profileId: string | null };

const seg = encodeURIComponent;

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

// --- Profiles -----------------------------------------------------------------------------

export const listEnvProfiles = () =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDto[]>>('/env-profiles'));

export const createEnvProfile = (request: CreateEnvProfileRequest) =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDto>>('/env-profiles', json('POST', request)));

export const getEnvProfile = (profileId: string) =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDetailDto>>(`/env-profiles/${seg(profileId)}`));

export const updateEnvProfile = (profileId: string, request: UpdateEnvProfileRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvProfileDto>>(
      `/env-profiles/${seg(profileId)}`,
      json('PATCH', request),
    ),
  );

export const deleteEnvProfile = (profileId: string) =>
  apiRequest<void>(`/env-profiles/${seg(profileId)}`, { method: 'DELETE' });

// --- Variables ----------------------------------------------------------------------------

/** Replaces every variable of the profile atomically. */
export const replaceEnvVariables = (profileId: string, request: ReplaceEnvVariablesRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvVariableDto[]>>(
      `/env-profiles/${seg(profileId)}/variables`,
      json('PUT', request),
    ),
  );

export const setEnvVariable = (
  profileId: string,
  key: string,
  request: Omit<SetEnvVariableRequest, 'key'>,
) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvVariableDto>>(
      `/env-profiles/${seg(profileId)}/variables/${seg(key)}`,
      json('PUT', request),
    ),
  );

export const deleteEnvVariable = (profileId: string, key: string) =>
  apiRequest<void>(`/env-profiles/${seg(profileId)}/variables/${seg(key)}`, { method: 'DELETE' });

// --- History, audit, secrets --------------------------------------------------------------

export const listEnvHistory = (profileId: string, limit = 100) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvHistoryEntryDto[]>>(
      `/env-profiles/${seg(profileId)}/history${toQueryString({ limit })}`,
    ),
  );

export const listEnvSecretAudit = (profileId?: string | null, limit = 200) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvSecretAuditEntryDto[]>>(
      `/env-profiles/secret-audit${toQueryString({ profileId: profileId ?? undefined, limit })}`,
    ),
  );

/** The only call that returns a secret's plaintext; it is audited. Never cache its result. */
export const revealEnvSecret = (profileId: string, key: string) =>
  unwrap(
    apiRequest<ApiDataResponse<RevealSecretResponse>>(
      `/env-profiles/${seg(profileId)}/secrets/${seg(key)}/reveal`,
      json('POST', { confirm: true }),
    ),
  );

// --- Export / import ----------------------------------------------------------------------

/** Secrets are left out unless `includeSecrets`, which also sends the mandatory `confirm`. */
export const exportEnvProfile = (profileId: string, includeSecrets = false) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvProfileExport>>(
      `/env-profiles/${seg(profileId)}/export${
        includeSecrets ? '?includeSecrets=true&confirm=true' : '?includeSecrets=false'
      }`,
    ),
  );

export const importEnvProfile = (request: ImportEnvProfileRequest) =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDto>>('/env-profiles/import', json('POST', request)));

// --- Actions ------------------------------------------------------------------------------

export const getActionEnvProfile = (actionId: string) =>
  unwrap(apiRequest<ApiDataResponse<ActionEnvProfileDto>>(`/actions/${seg(actionId)}/env-profile`));

export const selectActionEnvProfile = (actionId: string, profileId: string | null) =>
  unwrap(
    apiRequest<ApiDataResponse<ActionEnvProfileDto>>(
      `/actions/${seg(actionId)}/env-profile`,
      json('PUT', { profileId }),
    ),
  );

/** Resolved variables of an action, masked, with the winning layer of each key. */
export const previewActionEnv = (actionId: string, workspaceId?: string) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvPreviewDto>>(
      `/actions/${seg(actionId)}/env-preview${toQueryString({ workspaceId })}`,
    ),
  );

/** POST variant: one-off overrides travel in the body so they never land in a URL. */
export const previewActionEnvWithOverrides = (
  actionId: string,
  body: { workspaceId?: string; overrides?: Record<string, string> },
) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvPreviewDto>>(
      `/actions/${seg(actionId)}/env-preview`,
      json('POST', body),
    ),
  );

// --- Project / action scoped variables ----------------------------------------------------

export const getProjectEnv = (projectId: string) =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDetailDto>>(`/projects/${seg(projectId)}/env`));

export const replaceProjectEnv = (projectId: string, request: ReplaceEnvVariablesRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvProfileDetailDto>>(
      `/projects/${seg(projectId)}/env`,
      json('PUT', request),
    ),
  );

export const getActionEnv = (actionId: string) =>
  unwrap(apiRequest<ApiDataResponse<EnvProfileDetailDto>>(`/actions/${seg(actionId)}/env`));

export const replaceActionEnv = (actionId: string, request: ReplaceEnvVariablesRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<EnvProfileDetailDto>>(
      `/actions/${seg(actionId)}/env`,
      json('PUT', request),
    ),
  );
