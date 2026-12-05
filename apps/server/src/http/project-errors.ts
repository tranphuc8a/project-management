import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ProjectDuplicateError,
  ProjectImportError,
  ProjectNotFoundError,
  ProjectPathConflictError,
} from '@dwp/modules';
import { sendApiError } from './errors';

function isPathError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    ['EACCES', 'ELOOP', 'ENAMETOOLONG', 'ENOENT', 'ENOTDIR', 'EPERM'].includes(String(error.code))
  );
}

export function sendProjectOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof ProjectNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.', {
      errorCode: 'PROJECT_NOT_FOUND',
    });
    return true;
  }
  if (error instanceof ProjectPathConflictError) {
    sendApiError(
      reply,
      request,
      409,
      'CONFLICT',
      'A project is already registered for this path.',
      {
        errorCode: 'PROJECT_PATH_CONFLICT',
      },
    );
    return true;
  }
  if (error instanceof ProjectDuplicateError) {
    if (error.code === 'SAME_PATH') {
      sendApiError(reply, request, 422, 'VALIDATION_FAILED', error.message, {
        errorCode: 'PROJECT_SAME_PATH',
        issues: [{ code: 'custom', path: ['path'], message: error.message }],
      });
    } else {
      sendApiError(
        reply,
        request,
        403,
        'PATH_NOT_ALLOWED',
        'The selected project path is not allowed.',
        { errorCode: 'PROJECT_PATH_NOT_ALLOWED' },
      );
    }
    return true;
  }
  if (error instanceof ProjectImportError) {
    const invalidSelection = error.code === 'INVALID_SUGGESTION_SELECTION';
    sendApiError(
      reply,
      request,
      invalidSelection ? 400 : 409,
      invalidSelection ? 'VALIDATION_FAILED' : 'CONFLICT',
      invalidSelection
        ? 'The accepted suggestion selection is invalid.'
        : 'The project cannot be imported.',
      {
        errorCode: invalidSelection
          ? 'PROJECT_IMPORT_INVALID_SELECTION'
          : 'PROJECT_IMPORT_CONFLICT',
        detection: error.detection,
      },
    );
    return true;
  }
  if (
    isPathError(error) ||
    (error instanceof TypeError && /project path|project working directory/i.test(error.message))
  ) {
    sendApiError(
      reply,
      request,
      403,
      'PATH_NOT_ALLOWED',
      'The selected project path is not allowed.',
      { errorCode: 'PROJECT_PATH_NOT_ALLOWED' },
    );
    return true;
  }
  return false;
}
