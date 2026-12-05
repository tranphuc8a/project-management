import type { WorkflowErrorCode } from '@dwp/contracts';
import { WORKFLOW_ERROR_API_CODE } from '@dwp/contracts';
import { WorkflowValidationError } from '@dwp/core';
import { WorkflowNotFoundError, WorkflowRunNotFoundError } from '@dwp/modules';
import { WorkflowNameConflictError } from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

function send(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  errorCode: WorkflowErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): true {
  sendApiError(reply, request, status, WORKFLOW_ERROR_API_CODE[errorCode], message, {
    errorCode,
    ...extra,
  });
  return true;
}

/** Maps workflow-domain errors to API errors; returns false when the error is not one of them. */
export function sendWorkflowOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof WorkflowNotFoundError) {
    return send(reply, request, 404, 'WORKFLOW_NOT_FOUND', error.message);
  }
  if (error instanceof WorkflowRunNotFoundError) {
    return send(reply, request, 404, 'WORKFLOW_RUN_NOT_FOUND', error.message);
  }
  if (error instanceof WorkflowNameConflictError) {
    return send(reply, request, 409, 'WORKFLOW_NAME_CONFLICT', error.message);
  }
  if (error instanceof WorkflowValidationError) {
    return send(reply, request, 422, 'WORKFLOW_INVALID', 'The workflow definition is invalid.', {
      issues: error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
    });
  }
  return false;
}

export function sendWorkflowNodeNotFound(reply: FastifyReply, request: FastifyRequest): void {
  send(reply, request, 404, 'WORKFLOW_NODE_NOT_FOUND', 'The node is not part of this run.');
}
