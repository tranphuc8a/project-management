import type { ApiErrorCode, GitErrorCode } from '@dwp/contracts';
import { GitNotRepositoryError, GitUnavailableError } from '@dwp/host';
import {
  ConfirmationRequiredError,
  DirtyWorkingTreeError,
  GitOperationFailedError,
  GitServiceError,
} from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';
import { sendProjectOperationError } from './project-errors';

const API_CODE_BY_GIT_CODE: Record<GitErrorCode, { status: number; code: ApiErrorCode }> = {
  NOT_A_REPOSITORY: { status: 409, code: 'CONFLICT' },
  GIT_UNAVAILABLE: { status: 503, code: 'INTERNAL_ERROR' },
  CONFIRMATION_REQUIRED: { status: 412, code: 'CONFIRMATION_REQUIRED' },
  DIRTY_WORKING_TREE: { status: 409, code: 'CONFLICT' },
  PATH_NOT_ALLOWED: { status: 403, code: 'PATH_NOT_ALLOWED' },
  INVALID_ARGUMENT: { status: 400, code: 'VALIDATION_FAILED' },
  NOTHING_TO_COMMIT: { status: 409, code: 'CONFLICT' },
  REF_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
  REMOTE_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
  OPERATION_FAILED: { status: 409, code: 'CONFLICT' },
  TIMEOUT: { status: 504, code: 'INTERNAL_ERROR' },
  // The portal itself is fine; the remote refused the machine's credentials or cannot be reached.
  AUTH_FAILED: { status: 502, code: 'INTERNAL_ERROR' },
  REMOTE_UNREACHABLE: { status: 502, code: 'INTERNAL_ERROR' },
  TARGET_EXISTS: { status: 409, code: 'CONFLICT' },
  ALREADY_A_REPOSITORY: { status: 409, code: 'CONFLICT' },
  INVALID_URL: { status: 422, code: 'VALIDATION_FAILED' },
  BRANCH_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
  TAG_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
  ALREADY_EXISTS: { status: 409, code: 'CONFLICT' },
  REMOTE_REQUIRED: { status: 422, code: 'VALIDATION_FAILED' },
  BRANCH_REQUIRED: { status: 422, code: 'VALIDATION_FAILED' },
  CANCELLED: { status: 409, code: 'CONFLICT' },
};

/**
 * Maps project and Git-domain errors to API errors; returns false when the error is not one of
 * them. Git's own messages and stderr are credential-masked by the host layer.
 */
export function sendGitOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
  options: { legacy?: boolean } = {},
): boolean {
  if (sendProjectOperationError(reply, request, error)) return true;

  if (error instanceof GitNotRepositoryError) {
    sendApiError(
      reply,
      request,
      409,
      'CONFLICT',
      'The folder is not the root of a Git repository.',
      { errorCode: 'NOT_A_REPOSITORY' },
    );
    return true;
  }
  if (error instanceof GitUnavailableError) {
    sendApiError(reply, request, 503, 'INTERNAL_ERROR', 'The git executable is not available.', {
      errorCode: 'GIT_UNAVAILABLE',
    });
    return true;
  }
  if (!(error instanceof GitServiceError)) return false;

  // `/projects/:id/git/*` predates the remote-failure codes: it keeps reporting them as plain
  // OPERATION_FAILED (409), the repository API reports AUTH_FAILED / REMOTE_UNREACHABLE (502).
  const errorCode: GitErrorCode =
    options.legacy === true && (error.code === 'AUTH_FAILED' || error.code === 'REMOTE_UNREACHABLE')
      ? 'OPERATION_FAILED'
      : error.code;
  const { status, code } = API_CODE_BY_GIT_CODE[errorCode];
  if (error instanceof ConfirmationRequiredError) {
    sendApiError(reply, request, status, code, error.message, {
      errorCode,
      reason: error.reason,
      description: error.description,
    });
  } else if (error instanceof DirtyWorkingTreeError) {
    sendApiError(reply, request, status, code, error.message, {
      errorCode,
      files: [...error.files],
    });
  } else if (error instanceof GitOperationFailedError) {
    sendApiError(reply, request, status, code, error.message, {
      errorCode,
      exitCode: error.exitCode,
      stderr: error.stderr,
    });
  } else {
    sendApiError(reply, request, status, code, error.message, { errorCode });
  }
  return true;
}
