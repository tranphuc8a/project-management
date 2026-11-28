import type { FileErrorCode } from '@dwp/contracts';

/** A file operation was refused. `code` is stable and maps to an API error code in contracts. */
export class FileGuardError extends Error {
  readonly code: FileErrorCode;

  constructor(code: FileErrorCode, message: string) {
    super(message);
    this.name = 'FileGuardError';
    this.code = code;
  }
}

/**
 * The file on disk differs from the version the caller edited (or its existence differs from what
 * the caller assumed). Nothing was written; `currentEtag` is the version now on disk.
 */
export class FileConflictError extends FileGuardError {
  readonly path: string;
  /** Null when the file does not exist (or, for a create, when it already exists see `message`). */
  readonly currentEtag: string | null;
  readonly currentMtimeMs: number | null;

  constructor(
    path: string,
    currentEtag: string | null,
    currentMtimeMs: number | null,
    message?: string,
  ) {
    super(
      'FILE_CONFLICT',
      message ?? `The file changed on disk since it was read: ${path}. Reload before saving.`,
    );
    this.name = 'FileConflictError';
    this.path = path;
    this.currentEtag = currentEtag;
    this.currentMtimeMs = currentMtimeMs;
  }
}
