import { FILE_ERROR_API_CODE, type FileErrorCode } from '@dwp/contracts';
import { FileConflictError, FileGuardError } from '@dwp/host';
import { EditorUnavailableError, OutsideAccessError } from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';
import { sendProjectOperationError } from './project-errors';

/** HTTP status of each file error code (the API error code comes from `FILE_ERROR_API_CODE`). */
const FILE_STATUS: Record<FileErrorCode, number> = {
  // Traversal, absolute paths and NUL are "not allowed" for the client, same as a symlink escape.
  INVALID_PATH: 403,
  PATH_NOT_ALLOWED: 403,
  PROTECTED_PATH: 403,
  NOT_A_REGULAR_FILE: 403,
  FILE_NOT_FOUND: 404,
  BACKUP_NOT_FOUND: 404,
  NOT_A_DIRECTORY: 422,
  FILE_TOO_LARGE: 413,
  FILE_BINARY: 422,
  FILE_CONFLICT: 409,
  EDITOR_UNAVAILABLE: 409,
  OUTSIDE_ACCESS_DENIED: 403,
};

/**
 * Maps file, editor and project errors to API errors; returns false for any other error.
 * Messages come from the domain errors: they name paths relative to the project, never content.
 */
export function sendFileOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof FileConflictError) {
    sendApiError(reply, request, 409, 'CONFLICT', error.message, {
      errorCode: 'FILE_CONFLICT',
      path: error.path,
      currentEtag: error.currentEtag,
      currentMtimeMs: error.currentMtimeMs,
    });
    return true;
  }
  if (error instanceof FileGuardError) {
    // The contract maps INVALID_PATH to VALIDATION_FAILED, but a traversal or absolute path is a
    // refusal (403), so the API code says so too.
    const apiCode =
      error.code === 'INVALID_PATH' ? 'PATH_NOT_ALLOWED' : FILE_ERROR_API_CODE[error.code];
    sendApiError(reply, request, FILE_STATUS[error.code], apiCode, error.message, {
      errorCode: error.code,
    });
    return true;
  }
  if (error instanceof EditorUnavailableError) {
    sendApiError(reply, request, 409, FILE_ERROR_API_CODE.EDITOR_UNAVAILABLE, error.message, {
      errorCode: error.code,
      editorId: error.editorId,
      reason: error.reason,
    });
    return true;
  }
  if (error instanceof OutsideAccessError) {
    sendApiError(reply, request, 403, FILE_ERROR_API_CODE.OUTSIDE_ACCESS_DENIED, error.message, {
      errorCode: error.code,
      reason: error.reason,
    });
    return true;
  }
  return sendProjectOperationError(reply, request, error);
}
