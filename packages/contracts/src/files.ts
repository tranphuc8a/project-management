import { z } from 'zod';
import type { ApiErrorCode } from './errors';

/** Project-relative path with `/` separators. Absolute paths and `..` are rejected by the service. */
export const FileRelativePathSchema = z.string().max(4096);

export const FileErrorCodeSchema = z.enum([
  'PATH_NOT_ALLOWED',
  'INVALID_PATH',
  'FILE_NOT_FOUND',
  'NOT_A_DIRECTORY',
  'NOT_A_REGULAR_FILE',
  'FILE_TOO_LARGE',
  'FILE_BINARY',
  'FILE_CONFLICT',
  'PROTECTED_PATH',
  'BACKUP_NOT_FOUND',
  'EDITOR_UNAVAILABLE',
  'OUTSIDE_ACCESS_DENIED',
]);

export type FileErrorCode = z.infer<typeof FileErrorCodeSchema>;

export const FILE_ERROR_API_CODE: Record<FileErrorCode, ApiErrorCode> = {
  PATH_NOT_ALLOWED: 'PATH_NOT_ALLOWED',
  INVALID_PATH: 'VALIDATION_FAILED',
  FILE_NOT_FOUND: 'NOT_FOUND',
  NOT_A_DIRECTORY: 'VALIDATION_FAILED',
  NOT_A_REGULAR_FILE: 'PATH_NOT_ALLOWED',
  FILE_TOO_LARGE: 'VALIDATION_FAILED',
  FILE_BINARY: 'VALIDATION_FAILED',
  FILE_CONFLICT: 'CONFLICT',
  PROTECTED_PATH: 'PATH_NOT_ALLOWED',
  BACKUP_NOT_FOUND: 'NOT_FOUND',
  EDITOR_UNAVAILABLE: 'CONFLICT',
  OUTSIDE_ACCESS_DENIED: 'CONFIRMATION_REQUIRED',
};

export const FileBrowseQuerySchema = z.object({
  /** Directory relative to the project root; empty means the root. */
  path: FileRelativePathSchema.default(''),
});

export const FileReadQuerySchema = z.object({
  path: FileRelativePathSchema.min(1),
});

export const FileBackupListQuerySchema = FileReadQuerySchema;

export const FileSearchModeSchema = z.enum(['name', 'content']);

export const FileSearchRequestSchema = z.object({
  query: z.string().min(1).max(200),
  mode: FileSearchModeSchema.default('name'),
  /** Directory to search below, relative to the project root. */
  path: FileRelativePathSchema.default(''),
  /** Also search `.git` and `node_modules`, which are skipped by default. */
  includeIgnored: z.boolean().default(false),
  caseSensitive: z.boolean().default(false),
  maxResults: z.number().int().min(1).max(500).default(100),
});

export const FileWriteRequestSchema = z.object({
  path: FileRelativePathSchema.min(1),
  content: z.string(),
  /** Etag of the version the edit started from; `null` only to create a file that does not exist. */
  etag: z.string().min(1).max(200).nullable(),
});

export const FileBackupIdSchema = z.string().regex(/^\d{13,16}(?:-\d{1,4})?$/);

export const FileRestoreBackupRequestSchema = z.object({
  path: FileRelativePathSchema.min(1),
  backupId: FileBackupIdSchema,
  /** Etag of the file as the user saw it (`null` when the file no longer exists). */
  etag: z.string().min(1).max(200).nullable(),
});

export const FileOpenInEditorRequestSchema = z.object({
  /** Project-relative, or absolute together with `outsideToken`. */
  path: z.string().min(1).max(4096),
  editorId: z.string().min(1).max(100),
  line: z.number().int().min(1).max(10_000_000).optional(),
  outsideToken: z.string().min(1).max(200).optional(),
});

export const FileOutsideAccessRequestSchema = z.object({
  /** Absolute path of an existing file outside the project that the user explicitly wants to open once. */
  path: z.string().min(1).max(4096),
});

export type FileBrowseQuery = z.infer<typeof FileBrowseQuerySchema>;
export type FileReadQuery = z.infer<typeof FileReadQuerySchema>;
export type FileSearchMode = z.infer<typeof FileSearchModeSchema>;
export type FileSearchRequest = z.infer<typeof FileSearchRequestSchema>;
export type FileWriteRequest = z.infer<typeof FileWriteRequestSchema>;
export type FileRestoreBackupRequest = z.infer<typeof FileRestoreBackupRequestSchema>;
export type FileOpenInEditorRequest = z.infer<typeof FileOpenInEditorRequestSchema>;
export type FileOutsideAccessRequest = z.infer<typeof FileOutsideAccessRequestSchema>;

export type FileEntryKind = 'file' | 'directory' | 'symlink' | 'other';

export interface FileEntryDto {
  name: string;
  /** Project-relative path, `/` separated. */
  path: string;
  kind: FileEntryKind;
  size: number;
  mtimeMs: number;
  /** Raw link text for symlinks (never followed), otherwise null. */
  linkTarget: string | null;
  /** True when the symlink points outside the project or cannot be resolved. */
  linkEscapes: boolean;
}

export interface FileListingDto {
  path: string;
  entries: FileEntryDto[];
  /** True when the directory has more entries than the listing limit. */
  truncated: boolean;
}

export interface FileReadDto {
  path: string;
  content: string;
  encoding: 'utf-8';
  size: number;
  mtimeMs: number;
  /** Send back as `etag` when saving; a different current value means someone else changed the file. */
  etag: string;
  /** True for paths the portal never writes (for example `.git`). */
  readOnly: boolean;
}

export interface FileBackupDto {
  id: string;
  path: string;
  createdAt: number;
  size: number;
  etag: string;
  reason: 'write' | 'restore';
}

export interface FileBackupListDto {
  path: string;
  backups: FileBackupDto[];
}

export interface FileWriteResultDto {
  path: string;
  etag: string;
  mtimeMs: number;
  size: number;
  /** False when the content equals the current file: nothing was written and no backup was made. */
  changed: boolean;
  /** The recoverable copy of the version that was replaced; null when the file was new or unchanged. */
  backup: FileBackupDto | null;
}

export interface FileSearchMatchDto {
  path: string;
  kind: 'name' | 'content';
  line: number | null;
  column: number | null;
  preview: string | null;
}

export interface FileSearchResultDto {
  query: string;
  mode: FileSearchMode;
  matches: FileSearchMatchDto[];
  truncated: boolean;
  truncatedReason: 'results' | 'timeout' | null;
  scannedFiles: number;
}

/** Details of a `FILE_CONFLICT` error: the version currently on disk. */
export interface FileConflictDetailsDto {
  path: string;
  currentEtag: string | null;
  currentMtimeMs: number | null;
}

export interface FileOutsideAccessGrantDto {
  /** Single-use; valid only for this path and project until `expiresAt`. */
  token: string;
  path: string;
  expiresAt: number;
}

export interface ExternalEditorInfoDto {
  id: string;
  name: string;
  available: boolean;
  /** Why the editor cannot be used (missing executable, disabled...); null when available. */
  unavailableReason: string | null;
}

export interface FileOpenInEditorResultDto {
  editorId: string;
  pid: number | null;
}
