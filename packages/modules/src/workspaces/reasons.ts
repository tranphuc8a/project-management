import type { WorkspaceRunMember, WorkspaceRunReason, WorkspaceRunReasonCode } from './types';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const REASON_TEXT: Record<
  WorkspaceRunReasonCode,
  (params: Record<string, string | number>) => string
> = {
  start_cancelled: () => 'The start was cancelled.',
  dependency_blocked: (p) => `Blocked because a dependency did not start: ${p.names}.`,
  no_start_action: () => 'No start action is configured.',
  execution_record_missing: () => 'The execution record disappeared.',
  process_failed_to_start: () => 'The process failed to start.',
  process_exit_code: (p) => `The process exited with code ${p.code}.`,
  process_timed_out: () => 'The process timed out.',
  cancelled_before_ready: () => 'The execution was cancelled before it became ready.',
  finish_timeout: (p) => `Did not finish within ${p.ms} ms.`,
  ready_timeout: (p) => `Did not become ready within ${p.ms} ms.`,
  not_running: () => 'It was not running.',
  still_running_after_stop: () => 'It is still running after the stop.',
  stop_failed: (p) => `Could not stop it: ${p.detail}`,
  condition_not_met: () => 'Skipped: the condition of a dependency edge was not met.',
  fail_fast: () => 'Stopped because another member failed (fail fast).',
  disabled: () => 'The member is disabled.',
  manually_skipped: () => 'Skipped by hand.',
  marked_success: () => 'Marked as succeeded by hand.',
  retries_exhausted: (p) => `Failed after ${p.attempts} attempts: ${p.detail}`,
  retry_scheduled: (p) => `Attempt ${p.attempt} starts in ${p.delayMs} ms after: ${p.detail}`,
  interrupted: () => 'The backend restarted during this run.',
  slot_wait: () => 'Waiting for a free start slot.',
};

/** A reason with its English text (kept for old clients and logs) and its stable code. */
export function reasonOf(
  reasonCode: WorkspaceRunReasonCode,
  reasonParams?: Record<string, string | number>,
): WorkspaceRunReason {
  return {
    reason: REASON_TEXT[reasonCode](reasonParams ?? {}),
    reasonCode,
    ...(reasonParams ? { reasonParams } : {}),
  };
}

export function exitReason(exitCode: number | null): WorkspaceRunReason {
  return exitCode === null
    ? reasonOf('process_failed_to_start')
    : reasonOf('process_exit_code', { code: exitCode });
}

/** Sets the reason fields of a member; the code fields exist only while the reason has a code. */
export function applyReason(member: WorkspaceRunMember, reason: Partial<WorkspaceRunReason>): void {
  member.reason = reason.reason ?? null;
  if (reason.reasonCode) member.reasonCode = reason.reasonCode;
  else delete member.reasonCode;
  if (reason.reasonParams) member.reasonParams = reason.reasonParams;
  else delete member.reasonParams;
}
