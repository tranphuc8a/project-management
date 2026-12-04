import { PORT_ERROR_API_CODE, type ApiErrorCode } from '@dwp/contracts';
import { PortServiceError } from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';
import { sendUnsupportedPlatformError } from './process-errors';

const STATUS_BY_API_CODE: Partial<Record<ApiErrorCode, number>> = {
  VALIDATION_FAILED: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

/** Maps port-domain errors to API errors; returns false when the error is not one of them. */
export function sendPortOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (sendUnsupportedPlatformError(reply, request, error)) return true;
  if (!(error instanceof PortServiceError)) return false;

  const code = PORT_ERROR_API_CODE[error.code];
  sendApiError(reply, request, STATUS_BY_API_CODE[code] ?? 500, code, error.message, {
    errorCode: error.code,
  });
  return true;
}
