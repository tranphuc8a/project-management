import type { ApiErrorCode, WorkspaceErrorCode } from '@dwp/contracts';
import { WORKSPACE_ERROR_API_CODE } from '@dwp/contracts';
import {
  DependencyCycleError,
  DuplicateDependencyError,
  DuplicateMemberError,
  InvalidConditionError,
  SelfDependencyError,
  UnknownMemberError,
  WorkspaceGraphError,
} from '@dwp/core';
import {
  DuplicateStartError,
  WorkspaceBusyError,
  WorkspaceClosedError,
  WorkspaceNodeActionInvalidError,
  WorkspaceNotReadyError,
  WorkspaceRunMemberNotFoundError,
  WorkspaceRunNotFoundError,
  WorkspaceRunNotRetryableError,
} from '@dwp/modules';
import {
  WorkspaceGraphStaleError,
  WorkspaceMemberConflictError,
  WorkspaceMemberNotFoundError,
  WorkspaceNameConflictError,
  WorkspaceNotFoundError,
  WorkspaceReferenceError,
} from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

function send(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  errorCode: WorkspaceErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): true {
  const code: ApiErrorCode = WORKSPACE_ERROR_API_CODE[errorCode];
  sendApiError(reply, request, status, code, message, { errorCode, ...extra });
  return true;
}

function graphDetails(error: WorkspaceGraphError): Record<string, unknown> {
  if (error instanceof DependencyCycleError) {
    return { reason: 'cycle', cycle: [...error.cycle] };
  }
  if (error instanceof SelfDependencyError) {
    return { reason: 'self_dependency', memberId: error.memberId };
  }
  if (error instanceof UnknownMemberError) {
    return { reason: 'unknown_member', memberId: error.memberId };
  }
  if (error instanceof DuplicateMemberError) {
    return { reason: 'duplicate_member', memberId: error.memberId };
  }
  if (error instanceof DuplicateDependencyError) {
    return {
      reason: 'duplicate_dependency',
      memberId: error.memberId,
      dependsOnMemberId: error.dependsOnMemberId,
    };
  }
  if (error instanceof InvalidConditionError) {
    return {
      reason: 'invalid_condition',
      memberId: error.memberId,
      dependsOnMemberId: error.dependsOnMemberId,
      condition: error.condition,
    };
  }
  return { reason: 'invalid' };
}

/**
 * Maps workspace-domain errors to API errors; returns false when the error is not one of them.
 * Messages come from the domain errors, which name ids but never environment override values.
 */
export function sendWorkspaceOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof WorkspaceNotFoundError) {
    return send(reply, request, 404, 'WORKSPACE_NOT_FOUND', error.message);
  }
  if (error instanceof WorkspaceMemberNotFoundError) {
    return send(reply, request, 404, 'WORKSPACE_MEMBER_NOT_FOUND', error.message);
  }
  if (error instanceof WorkspaceRunNotFoundError) {
    return send(reply, request, 404, 'WORKSPACE_RUN_NOT_FOUND', error.message);
  }
  if (error instanceof WorkspaceRunMemberNotFoundError) {
    return send(reply, request, 404, 'WORKSPACE_MEMBER_NOT_FOUND', error.message);
  }
  if (error instanceof WorkspaceNodeActionInvalidError) {
    return send(reply, request, 409, 'WORKSPACE_NODE_ACTION_INVALID', error.message, {
      runId: error.runId,
      memberId: error.memberId,
      action: error.action,
      state: error.state,
      allowed: [...error.allowed],
    });
  }
  if (error instanceof WorkspaceRunNotRetryableError) {
    return send(reply, request, 409, 'WORKSPACE_NODE_ACTION_INVALID', error.message, {
      runId: error.runId,
    });
  }
  if (error instanceof WorkspaceNameConflictError) {
    return send(reply, request, 409, 'WORKSPACE_NAME_CONFLICT', error.message);
  }
  if (error instanceof WorkspaceMemberConflictError) {
    return send(reply, request, 409, 'WORKSPACE_MEMBER_CONFLICT', error.message);
  }
  if (error instanceof WorkspaceReferenceError) {
    return send(reply, request, 422, 'WORKSPACE_REFERENCE_INVALID', error.message, {
      projectId: error.projectId,
      actionId: error.actionId,
    });
  }
  if (error instanceof WorkspaceGraphError) {
    return send(reply, request, 422, 'WORKSPACE_GRAPH_INVALID', error.message, graphDetails(error));
  }
  if (error instanceof WorkspaceGraphStaleError) {
    return send(reply, request, 409, 'WORKSPACE_GRAPH_STALE', error.message, {
      baseRevision: error.baseRevision,
      currentRevision: error.currentRevision,
    });
  }
  if (error instanceof WorkspaceBusyError) {
    return send(reply, request, 409, 'WORKSPACE_BUSY', error.message, {
      runId: error.runId,
      operation: error.operation,
    });
  }
  if (error instanceof WorkspaceNotReadyError) {
    return send(
      reply,
      request,
      409,
      'WORKSPACE_NOT_READY',
      'Some members cannot be started yet (choose an action for each member).',
      { issues: error.issues.map((issue) => ({ ...issue })) },
    );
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
  if (error instanceof WorkspaceClosedError) {
    sendApiError(reply, request, 503, 'INTERNAL_ERROR', 'The backend is shutting down.', {
      errorCode: 'SHUTTING_DOWN',
    });
    return true;
  }
  return false;
}
