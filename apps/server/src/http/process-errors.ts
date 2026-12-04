import { PROCESS_ERROR_API_CODE, type ApiErrorCode } from '@dwp/contracts';
import { UnsupportedPlatformError } from '@dwp/host';
import { AcknowledgementRequiredError, ProcessServiceError } from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

const STATUS_BY_API_CODE: Partial<Record<ApiErrorCode, number>> = {
  CONFIRMATION_REQUIRED: 412,
  NOT_FOUND: 404,
  CONFLICT: 409,
  FORBIDDEN: 403,
};

/** Reported by the inspectors on platforms without a process/port driver (Linux only for now). */
export function sendUnsupportedPlatformError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (!(error instanceof UnsupportedPlatformError)) return false;
  sendApiError(
    reply,
    request,
    501,
    'INTERNAL_ERROR',
    'Process and port inspection is not available on this operating system.',
  );
  return true;
}

/** Maps process-domain errors to API errors; returns false when the error is not one of them. */
export function sendProcessOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (sendUnsupportedPlatformError(reply, request, error)) return true;
  if (!(error instanceof ProcessServiceError)) return false;

  const code = PROCESS_ERROR_API_CODE[error.code];
  const status = STATUS_BY_API_CODE[code] ?? 500;
  if (error instanceof AcknowledgementRequiredError) {
    sendApiError(
      reply,
      request,
      status,
      code,
      `Process ${error.pid} (${error.command}) was not started by the portal. Stopping it ends it and all of its child processes immediately; unsaved work is lost and the portal cannot restart it. Send acknowledged: true to confirm.`,
      {
        errorCode: error.code,
        pid: error.pid,
        command: error.command,
        requiresAcknowledgement: true,
      },
    );
    return true;
  }
  sendApiError(reply, request, status, code, error.message, {
    errorCode: error.code,
    pid: error.pid,
  });
  return true;
}
