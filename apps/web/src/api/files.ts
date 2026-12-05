import type {
  ApiDataResponse,
  ExternalEditorInfoDto,
  FileBackupListDto,
  FileListingDto,
  FileOpenInEditorRequest,
  FileOpenInEditorResultDto,
  FileOutsideAccessGrantDto,
  FileReadDto,
  FileSearchMode,
  FileSearchResultDto,
  FileWriteResultDto,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/18-monitoring-files-backup-contract.md (Files). Every path is project-relative;
// the only absolute path the API accepts is the explicit one-time `outside-access` grant.

export type FileSearchParams = {
  query: string;
  mode: FileSearchMode;
  path?: string;
  includeIgnored?: boolean;
  caseSensitive?: boolean;
  maxResults?: number;
};

export const fileKeys = {
  all: ['files'] as const,
  listing: (projectId: string, path: string) => ['files', 'listing', projectId, path] as const,
  content: (projectId: string, path: string) => ['files', 'content', projectId, path] as const,
  search: (projectId: string, params: FileSearchParams) =>
    ['files', 'search', projectId, params] as const,
  backups: (projectId: string, path: string) => ['files', 'backups', projectId, path] as const,
  editors: ['files', 'editors'] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const seg = encodeURIComponent;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };
const base = (projectId: string) => `/projects/${seg(projectId)}/files`;

export const listDirectory = (projectId: string, path = '') =>
  unwrap(
    apiRequest<ApiDataResponse<FileListingDto>>(`${base(projectId)}${toQueryString({ path })}`),
  );

export const readFile = (projectId: string, path: string) =>
  unwrap(
    apiRequest<ApiDataResponse<FileReadDto>>(
      `${base(projectId)}/content${toQueryString({ path })}`,
    ),
  );

/** Search is a GET with query parameters; flags travel as `true`/`false`. */
export const searchFiles = (projectId: string, params: FileSearchParams) =>
  unwrap(
    apiRequest<ApiDataResponse<FileSearchResultDto>>(
      `${base(projectId)}/search${toQueryString({
        query: params.query,
        mode: params.mode,
        path: params.path,
        includeIgnored:
          params.includeIgnored === undefined ? undefined : String(params.includeIgnored),
        caseSensitive:
          params.caseSensitive === undefined ? undefined : String(params.caseSensitive),
        maxResults: params.maxResults,
      })}`,
    ),
  );

/** `etag` is the version the edit started from; `null` only creates a file that does not exist. */
export const writeFile = (
  projectId: string,
  request: { path: string; content: string; etag: string | null },
) =>
  unwrap(
    apiRequest<ApiDataResponse<FileWriteResultDto>>(
      `${base(projectId)}/content`,
      json('PUT', request),
    ),
  );

export const listFileBackups = (projectId: string, path: string) =>
  unwrap(
    apiRequest<ApiDataResponse<FileBackupListDto>>(
      `${base(projectId)}/backups${toQueryString({ path })}`,
    ),
  );

export const restoreFileBackup = (
  projectId: string,
  request: { path: string; backupId: string; etag: string | null },
) =>
  unwrap(
    apiRequest<ApiDataResponse<FileWriteResultDto>>(
      `${base(projectId)}/backups/restore`,
      json('POST', request),
    ),
  );

/** Single-use grant to open one file outside the project; never widens the project root. */
export const requestOutsideAccess = (projectId: string, path: string) =>
  unwrap(
    apiRequest<ApiDataResponse<FileOutsideAccessGrantDto>>(
      `${base(projectId)}/outside-access`,
      json('POST', { path, confirm: true }),
    ),
  );

export const openInEditor = (projectId: string, request: FileOpenInEditorRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<FileOpenInEditorResultDto>>(
      `${base(projectId)}/open-in-editor`,
      json('POST', request),
    ),
  );

export const listEditors = () =>
  unwrap(apiRequest<ApiDataResponse<ExternalEditorInfoDto[]>>('/editors'));
