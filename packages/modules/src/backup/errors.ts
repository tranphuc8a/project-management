import type { ValidationReport } from './snapshot';

export type BackupErrorCode =
  | 'SECRET_EXPORT_NOT_CONFIRMED'
  | 'SNAPSHOT_INVALID'
  | 'CONFIRMATION_REQUIRED'
  | 'CONFIRMATION_INVALID'
  | 'ACTIVE_RUNS'
  | 'BACKUP_WRITE_FAILED'
  | 'BACKUP_NOT_FOUND'
  | 'RESTORE_FAILED';

/**
 * Base class of every backup/restore failure. Messages never contain values from a snapshot or
 * from the database (secrets included): they name tables, row positions and categories only.
 */
export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

export class SnapshotInvalidError extends BackupError {
  readonly report: ValidationReport;

  constructor(report: ValidationReport) {
    super('SNAPSHOT_INVALID', 'The configuration snapshot is not valid; nothing was changed.');
    this.name = 'SnapshotInvalidError';
    this.report = report;
  }
}

export type ConfirmationFailure = 'unknown' | 'expired' | 'used' | 'mismatch';

export class ConfirmationInvalidError extends BackupError {
  readonly reason: ConfirmationFailure;

  constructor(reason: ConfirmationFailure) {
    super(
      'CONFIRMATION_INVALID',
      {
        unknown: 'The restore confirmation is not recognised. Request a new preview.',
        expired: 'The restore confirmation expired. Request a new preview.',
        used: 'The restore confirmation was already used. Request a new preview.',
        mismatch:
          'The restore confirmation belongs to a different snapshot. Request a new preview.',
      }[reason],
    );
    this.name = 'ConfirmationInvalidError';
    this.reason = reason;
  }
}

export class ActiveRunsError extends BackupError {
  readonly executions: number;
  readonly workflowRuns: number;

  constructor(executions: number, workflowRuns: number) {
    super(
      'ACTIVE_RUNS',
      `Restore refused: ${executions} execution(s) and ${workflowRuns} workflow run(s) are still active. ` +
        'Stop them, or confirm explicitly that they may continue while configuration is replaced.',
    );
    this.name = 'ActiveRunsError';
    this.executions = executions;
    this.workflowRuns = workflowRuns;
  }
}

export class RestoreFailedError extends BackupError {
  /** The automatic copy of the previous configuration written before the attempt. */
  readonly preRestoreBackup: string;

  constructor(preRestoreBackup: string, detail: string) {
    super(
      'RESTORE_FAILED',
      `Restore failed (${detail}); the previous configuration was kept unchanged.`,
    );
    this.name = 'RestoreFailedError';
    this.preRestoreBackup = preRestoreBackup;
  }
}
