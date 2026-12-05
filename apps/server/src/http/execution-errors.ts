import type { FastifyReply, FastifyRequest } from 'fastify';
import { RerunNotAllowedError } from '@dwp/core';
import {
  ActionNotFoundError,
  DuplicateStartError,
  ExecutionNotFoundError,
  TtyUnavailableError,
} from '@dwp/modules';
import { sendEnvironmentOperationError } from './env-errors';
import { sendApiError } from './errors';

/** Maps execution-domain errors to API errors; returns false when the error is not one of them. */
export function sendExecutionOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof ActionNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The action was not found.', {
      errorCode: 'ACTION_NOT_FOUND',
    });
    return true;
  }
  if (error instanceof ExecutionNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The execution was not found.', {
      errorCode: 'EXECUTION_NOT_FOUND',
    });
    return true;
  }
  if (error instanceof DuplicateStartError) {
    sendApiError(
      reply,
      request,
      409,
      'CONFLICT',
      'The action already has an execution that is queued or running.',
      { errorCode: 'ACTION_ALREADY_ACTIVE' },
    );
    return true;
  }
  if (error instanceof TtyUnavailableError) {
    sendApiError(
      reply,
      request,
      409,
      'CONFLICT',
      'Running in a terminal is not available on this backend.',
      { errorCode: 'TTY_UNAVAILABLE' },
    );
    return true;
  }
  if (error instanceof RerunNotAllowedError) {
    sendApiError(reply, request, 409, 'CONFLICT', 'Only finished executions can be rerun.', {
      errorCode: 'RERUN_NOT_ALLOWED',
      state: error.state,
    });
    return true;
  }
  return sendEnvironmentOperationError(reply, request, error);
}
