import { MONITORING_ERROR_API_CODE, NOTIFICATION_ERROR_API_CODE } from '@dwp/contracts';
import { MonitoringError, NotificationServiceError, ProjectNotFoundError } from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

/**
 * Maps monitoring and notification errors to API errors; returns false for any other error.
 * Not-found errors are 404, an invalid pagination cursor is 400.
 */
export function sendMonitoringOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof MonitoringError) {
    sendApiError(reply, request, 404, MONITORING_ERROR_API_CODE[error.code], error.message, {
      errorCode: error.code,
    });
    return true;
  }
  if (error instanceof NotificationServiceError) {
    const status = error.code === 'INVALID_EVENT_CURSOR' ? 400 : 404;
    sendApiError(reply, request, status, NOTIFICATION_ERROR_API_CODE[error.code], error.message, {
      errorCode: error.code,
    });
    return true;
  }
  if (error instanceof ProjectNotFoundError) {
    sendApiError(reply, request, 404, 'NOT_FOUND', error.message, {
      errorCode: 'PROJECT_NOT_FOUND',
    });
    return true;
  }
  return false;
}
