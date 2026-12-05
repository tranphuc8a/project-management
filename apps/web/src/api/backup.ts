import type {
  ApiDataResponse,
  BackupFileDto,
  BackupFileListDto,
  ConfigSnapshotDto,
  RestorePreviewDto,
  RestoreResultDto,
  ValidationReportDto,
} from '@dwp/contracts';
import { apiRequest } from './client';

// Client of docs/18-monitoring-files-backup-contract.md (Config export / validate / restore).
// Snapshots only travel through callers' component state, never through the query cache: an
// export with secrets contains plaintext values.

export const backupKeys = {
  all: ['config-backups'] as const,
  list: ['config-backups', 'list'] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

/**
 * Exports the configuration. Default: no secret values. `includeSecrets` always sends
 * `confirm=true` as well (the server answers 412 without it) and is audited server-side.
 */
export const exportConfig = (options: { includeSecrets?: boolean } = {}) =>
  unwrap(
    apiRequest<ApiDataResponse<ConfigSnapshotDto>>(
      options.includeSecrets
        ? '/config/export?includeSecrets=true&confirm=true'
        : '/config/export?includeSecrets=false',
    ),
  );

/** Always 200 for a well-shaped body: a damaged snapshot yields `valid:false` plus `errors`. */
export const validateSnapshot = (snapshot: unknown) =>
  unwrap(
    apiRequest<ApiDataResponse<ValidationReportDto>>(
      '/config/validate',
      json('POST', { snapshot }),
    ),
  );

export const previewRestore = (snapshot: unknown) =>
  unwrap(
    apiRequest<ApiDataResponse<RestorePreviewDto>>(
      '/config/restore/preview',
      json('POST', { snapshot }),
    ),
  );

/** The same snapshot that was previewed, plus the single-use token of that preview. */
export const restoreConfig = (request: {
  snapshot: unknown;
  token: string;
  acknowledgeActiveRuns?: boolean;
}) =>
  unwrap(apiRequest<ApiDataResponse<RestoreResultDto>>('/config/restore', json('POST', request)));

export const listBackups = () =>
  unwrap(apiRequest<ApiDataResponse<BackupFileListDto>>('/config/backups'));

/** Writes a snapshot without secrets into the portal's backup folder. */
export const createBackup = () =>
  unwrap(apiRequest<ApiDataResponse<BackupFileDto>>('/config/backups', json('POST')));

export const getBackup = (name: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ConfigSnapshotDto>>(`/config/backups/${encodeURIComponent(name)}`),
  );
