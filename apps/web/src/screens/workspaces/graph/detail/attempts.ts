import type {
  RetryPolicyDto,
  WorkspaceAttemptStateDto,
  WorkspaceRunAttemptDto,
} from '@dwp/contracts';
import { hasMessageKey, translate, translateDynamic } from '../../../../i18n';
import { formatDuration, formatTimestamp } from '../../../executions/execution-state';

// Words and numbers of the retry side of the node panel: the history of attempts with the error of
// each, the node's retry policy and the schedule it implies. Pure apart from the translator.

export type AttemptRow = {
  attempt: number;
  executionId: string | null;
  state: WorkspaceAttemptStateDto;
  stateLabel: string;
  /** "—" while there is no exit code (still running, or killed before it reported one). */
  exit: string;
  started: string;
  ended: string;
  duration: string;
  /** Translated reason of a failed attempt; null when it has none. */
  reason: string | null;
  /** The attempt is the one in progress. */
  live: boolean;
};

const STATE_KEYS = {
  running: 'wsdag.detail.attemptState.running',
  succeeded: 'wsdag.detail.attemptState.succeeded',
  failed: 'wsdag.detail.attemptState.failed',
  timed_out: 'wsdag.detail.attemptState.timed_out',
  cancelled: 'wsdag.detail.attemptState.cancelled',
} as const;

export function attemptStateLabel(state: WorkspaceAttemptStateDto): string {
  const key = STATE_KEYS[state];
  return key ? translate(key) : String(state);
}

/** The words of an attempt's `reasonCode`; a code the dictionary does not know shows as it is. */
export function attemptReasonText(code: string | undefined): string | null {
  if (!code) return null;
  if (hasMessageKey(`wsdag.reason.${code}`)) return translateDynamic(`wsdag.reason.${code}`);
  if (hasMessageKey(`ws.reason.${code}`)) return translateDynamic(`ws.reason.${code}`);
  return code;
}

/** Attempts oldest first, with durations (a running attempt counts up to `now`). */
export function attemptRows(
  attempts: readonly WorkspaceRunAttemptDto[],
  now: number,
): AttemptRow[] {
  return [...attempts]
    .sort((left, right) => left.attempt - right.attempt)
    .map((item) => {
      const live = item.state === 'running';
      const duration =
        item.startedAt === null
          ? '—'
          : formatDuration(
              Math.max(0, (item.endedAt ?? (live ? now : item.startedAt)) - item.startedAt),
            );
      return {
        attempt: item.attempt,
        executionId: item.executionId,
        state: item.state,
        stateLabel: attemptStateLabel(item.state),
        exit: item.exitCode === null ? '—' : String(item.exitCode),
        started: item.startedAt === null ? '—' : formatTimestamp(item.startedAt),
        ended: item.endedAt === null ? '—' : formatTimestamp(item.endedAt),
        duration,
        reason: attemptReasonText(item.reasonCode),
        live,
      };
    });
}

// --- retry policy ---------------------------------------------------------------------------------

/** Wait before attempt `next` (>= 2), without the random spread: what the schedule preview shows. */
export function backoffDelayMs(policy: RetryPolicyDto | null | undefined, next: number): number {
  const backoff = policy?.backoff;
  if (!backoff) return 0;
  const grown =
    backoff.kind === 'fixed'
      ? backoff.delayMs
      : backoff.delayMs * Math.pow(backoff.factor ?? 2, Math.max(0, next - 2));
  const capped = backoff.maxDelayMs === undefined ? grown : Math.min(backoff.maxDelayMs, grown);
  return Math.max(0, Math.round(capped));
}

/** Waits before attempts 2..maxAttempts. */
export function retryDelays(policy: RetryPolicyDto | null | undefined): number[] {
  const max = policy?.maxAttempts ?? 1;
  const delays: number[] = [];
  for (let next = 2; next <= max; next += 1) delays.push(backoffDelayMs(policy, next));
  return delays;
}

/** "0 giây, 5 giây, 10 giây": when each attempt starts after the one before (the first at 0). */
export function scheduleText(policy: RetryPolicyDto | null | undefined): string | null {
  if (!policy || policy.maxAttempts <= 1) return null;
  const waits = [0, ...retryDelays(policy)];
  return waits.map((ms) => formatDuration(ms)).join(', ');
}

/** One sentence about the policy ("Tối đa 3 lần thử, chờ cố định 5s"), or none = no retry. */
export function describeRetryPolicy(policy: RetryPolicyDto | null | undefined): string {
  if (!policy || policy.maxAttempts <= 1) return translate('wsdag.detail.retry.none');
  const parts = [translate('wsdag.detail.retry.max', { max: policy.maxAttempts })];
  const backoff = policy.backoff;
  if (!backoff || (backoff.delayMs === 0 && backoff.kind === 'fixed')) {
    parts.push(translate('wsdag.detail.retry.immediate'));
  } else if (backoff.kind === 'fixed') {
    parts.push(translate('wsdag.detail.retry.fixed', { delay: formatDuration(backoff.delayMs) }));
  } else {
    parts.push(
      translate('wsdag.detail.retry.exponential', {
        delay: formatDuration(backoff.delayMs),
        factor: backoff.factor ?? 2,
      }),
    );
    if (backoff.maxDelayMs !== undefined) {
      parts.push(translate('wsdag.detail.retry.cap', { cap: formatDuration(backoff.maxDelayMs) }));
    }
  }
  if (backoff?.jitter) {
    parts.push(
      translate('wsdag.detail.retry.jitter', { percent: Math.round(backoff.jitter * 100) }),
    );
  }
  const on = policy.retryOn;
  if (on && on.length === 1) {
    parts.push(
      translate(
        on[0] === 'timed_out' ? 'wsdag.detail.retry.onTimeout' : 'wsdag.detail.retry.onFailed',
      ),
    );
  }
  return parts.join(' · ');
}

/**
 * How far the attempts have gone, as numbers for a progress bar: `used` of `max`. A manual retry
 * on a failed node gives a new budget, so `max` never falls below `used`.
 */
export function attemptProgress(
  attempt: number,
  maxAttempts: number,
): { used: number; max: number } {
  const used = Math.max(0, attempt);
  return { used, max: Math.max(maxAttempts, used, 1) };
}

/** Time the node waited (queue, slots, dependencies) before its first attempt started. */
export function waitedMs(runStartedAt: number | null, nodeStartedAt: number | null): number | null {
  if (runStartedAt === null || nodeStartedAt === null) return null;
  return Math.max(0, nodeStartedAt - runStartedAt);
}
