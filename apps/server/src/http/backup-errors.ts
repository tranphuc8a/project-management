import {
  ActiveRunsError,
  BackupError,
  ConfirmationInvalidError,
  RestoreFailedError,
  SnapshotInvalidError,
} from '@dwp/modules';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { basename } from 'node:path';
import { sendApiError } from './errors';

/**
 * Maps backup/restore errors to API errors; returns false for any other error. Messages and
 * details never contain values from a snapshot or from the database (secrets included).
 */
export function sendBackupOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof SnapshotInvalidError) {
    sendApiError(reply, request, 422, 'VALIDATION_FAILED', error.message, {
      errorCode: 'SNAPSHOT_INVALID',
      report: error.report,
    });
    return true;
  }
  if (error instanceof ConfirmationInvalidError) {
    sendApiError(reply, request, 412, 'CONFIRMATION_REQUIRED', error.message, {
      errorCode: 'CONFIRMATION_INVALID',
      reason: error.reason,
    });
    return true;
  }
  if (error instanceof ActiveRunsError) {
    sendApiError(reply, request, 409, 'CONFLICT', error.message, {
      errorCode: 'ACTIVE_RUNS',
      executions: error.executions,
      workflowRuns: error.workflowRuns,
    });
    return true;
  }
  if (error instanceof RestoreFailedError) {
    sendApiError(reply, request, 500, 'INTERNAL_ERROR', error.message, {
      errorCode: 'RESTORE_FAILED',
      preRestoreBackup: basename(error.preRestoreBackup),
      previousConfigurationIntact: true,
    });
    return true;
  }
  if (error instanceof BackupError) {
    switch (error.code) {
      case 'SECRET_EXPORT_NOT_CONFIRMED':
        sendApiError(reply, request, 412, 'CONFIRMATION_REQUIRED', error.message, {
          errorCode: 'CONFIRMATION_REQUIRED',
          requires: 'confirm',
        });
        return true;
      case 'CONFIRMATION_REQUIRED':
        sendApiError(reply, request, 412, 'CONFIRMATION_REQUIRED', error.message, {
          errorCode: 'CONFIRMATION_REQUIRED',
          requires: 'token',
        });
        return true;
      case 'BACKUP_NOT_FOUND':
        sendApiError(reply, request, 404, 'NOT_FOUND', error.message, {
          errorCode: 'BACKUP_NOT_FOUND',
        });
        return true;
      case 'BACKUP_WRITE_FAILED':
        sendApiError(reply, request, 500, 'INTERNAL_ERROR', error.message, {
          errorCode: 'BACKUP_WRITE_FAILED',
        });
        return true;
      default:
        sendApiError(reply, request, 422, 'VALIDATION_FAILED', error.message, {
          errorCode: error.code,
        });
        return true;
    }
  }
  return false;
}
