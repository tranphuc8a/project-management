import type {
  ApiDataResponse,
  AppProfileDto,
  AppProfileListDto,
  CreateAppProfileRequest,
  CreateEditorConfigRequest,
  EditorCheckListDto,
  EditorConfigDto,
  EditorConfigListDto,
  ProfileActivationDto,
  UpdateAppProfileRequest,
  UpdateEditorConfigRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';

// Client of docs/18-monitoring-files-backup-contract.md (Application profiles & external editors).

export const profileKeys = {
  all: ['app-profiles'] as const,
  list: ['app-profiles', 'list'] as const,
  active: ['app-profiles', 'active'] as const,
  editors: ['app-profiles', 'editors'] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const seg = encodeURIComponent;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

export const listProfiles = () =>
  unwrap(apiRequest<ApiDataResponse<AppProfileListDto>>('/profiles'));

export const getActiveProfile = () =>
  unwrap(apiRequest<ApiDataResponse<{ profile: AppProfileDto | null }>>('/profiles/active'));

export const createProfile = (request: CreateAppProfileRequest) =>
  unwrap(apiRequest<ApiDataResponse<AppProfileDto>>('/profiles', json('POST', request)));

export const updateProfile = (profileId: string, request: UpdateAppProfileRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<AppProfileDto>>(
      `/profiles/${seg(profileId)}`,
      json('PATCH', request),
    ),
  );

export const deleteProfile = (profileId: string) =>
  apiRequest<void>(`/profiles/${seg(profileId)}`, json('DELETE'));

/** The profile always becomes active; tools it names that cannot run are listed, not replaced. */
export const activateProfile = (profileId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ProfileActivationDto>>(
      `/profiles/${seg(profileId)}/activate`,
      json('POST'),
    ),
  );

export const listEditorConfigs = () =>
  unwrap(apiRequest<ApiDataResponse<EditorConfigListDto>>('/editors/config'));

export const createEditorConfig = (request: CreateEditorConfigRequest) =>
  unwrap(apiRequest<ApiDataResponse<EditorConfigDto>>('/editors/config', json('POST', request)));

export const updateEditorConfig = (editorId: string, request: UpdateEditorConfigRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<EditorConfigDto>>(
      `/editors/config/${seg(editorId)}`,
      json('PATCH', request),
    ),
  );

export const deleteEditorConfig = (editorId: string) =>
  apiRequest<void>(`/editors/config/${seg(editorId)}`, json('DELETE'));

/** Checks one editor, or all when `editorId` is omitted. No fallback editor is ever suggested. */
export const checkEditors = (editorId?: string) =>
  unwrap(
    apiRequest<ApiDataResponse<EditorCheckListDto>>(
      '/editors/check',
      json('POST', editorId === undefined ? {} : { editorId }),
    ),
  );
