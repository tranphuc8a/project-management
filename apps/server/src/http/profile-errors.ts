import {
  AppProfileNameConflictError,
  AppProfileNotFoundError,
  EditorNameConflictError,
  EditorNotFoundError,
  InvalidEditorInputError,
  InvalidProfileInputError,
} from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

/** Maps application-profile and editor-configuration errors; returns false for any other error. */
export function sendProfileOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  const send = (
    status: number,
    code: 'NOT_FOUND' | 'CONFLICT' | 'VALIDATION_FAILED',
    errorCode: string,
  ): true => {
    sendApiError(reply, request, status, code, (error as Error).message, { errorCode });
    return true;
  };
  if (error instanceof AppProfileNotFoundError) return send(404, 'NOT_FOUND', 'PROFILE_NOT_FOUND');
  if (error instanceof EditorNotFoundError) return send(404, 'NOT_FOUND', 'EDITOR_NOT_FOUND');
  if (error instanceof AppProfileNameConflictError) {
    return send(409, 'CONFLICT', 'PROFILE_NAME_CONFLICT');
  }
  if (error instanceof EditorNameConflictError) {
    return send(409, 'CONFLICT', 'EDITOR_NAME_CONFLICT');
  }
  if (error instanceof InvalidProfileInputError) {
    return send(422, 'VALIDATION_FAILED', 'PROFILE_INVALID');
  }
  if (error instanceof InvalidEditorInputError) {
    return send(422, 'VALIDATION_FAILED', 'EDITOR_INVALID');
  }
  return false;
}
