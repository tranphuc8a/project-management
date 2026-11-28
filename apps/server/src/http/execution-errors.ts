import type { FastifyReply, FastifyRequest } from 'fastify';
import { RerunNotAllowedError } from '@dwp/core';
import { ActionNotFoundError, DuplicateStartError, ExecutionNotFoundError } from '@dwp/modules';
import { sendEnvironmentOperationError } from './env-errors';
import { sendApiError } from './errors';

/** Maps execution-domain errors to API errors; returns false when the error is not one of them. */
export function sendExecutionOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof ActionNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The action was not found.');
    return true;
  }
  if (error instanceof ExecutionNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The execution was not found.');
    return true;
  }
  if (error instanceof DuplicateStartError) {
    sendApiError(
      reply,
      request,
      409,
      'CONFLICT',
      'The action already has an execution that is queued or running.',
    );
    return true;
  }
  if (error instanceof RerunNotAllowedError) {
    sendApiError(reply, request, 409, 'CONFLICT', 'Only finished executions can be rerun.', {
      state: error.state,
    });
    return true;
  }
  return sendEnvironmentOperationError(reply, request, error);
}
