import type { ApiErrorCode, RepoErrorCode } from '@dwp/contracts';
import { RepoServiceError } from '@dwp/modules';
import { InvalidRepoInputError, RepoNotFoundError, RepoPathConflictError } from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';
import { sendGitOperationError } from './git-errors';

const API_CODE_BY_REPO_CODE: Record<RepoErrorCode, { status: number; code: ApiErrorCode }> = {
  REPO_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
  REPO_PATH_CONFLICT: { status: 409, code: 'CONFLICT' },
  REPO_PATH_NOT_ALLOWED: { status: 403, code: 'PATH_NOT_ALLOWED' },
  REPO_PATH_INVALID: { status: 422, code: 'VALIDATION_FAILED' },
  CLONE_JOB_NOT_FOUND: { status: 404, code: 'NOT_FOUND' },
};

/**
 * Maps repository-registry, clone and Git errors to API errors; returns false for anything else.
 * Every response carries `details.errorCode` (a `RepoErrorCode` or `GitErrorCode`).
 */
export function sendRepoOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof RepoNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The repository was not found.', {
      errorCode: 'REPO_NOT_FOUND' satisfies RepoErrorCode,
    });
    return true;
  }
  if (error instanceof RepoPathConflictError) {
    sendApiError(reply, request, 409, 'CONFLICT', 'This folder is already registered.', {
      errorCode: 'REPO_PATH_CONFLICT' satisfies RepoErrorCode,
      path: error.path,
    });
    return true;
  }
  if (error instanceof InvalidRepoInputError) {
    sendApiError(reply, request, 400, 'VALIDATION_FAILED', error.message);
    return true;
  }
  if (error instanceof RepoServiceError) {
    const { status, code } = API_CODE_BY_REPO_CODE[error.code];
    sendApiError(reply, request, status, code, error.message, { errorCode: error.code });
    return true;
  }
  return sendGitOperationError(reply, request, error);
}
