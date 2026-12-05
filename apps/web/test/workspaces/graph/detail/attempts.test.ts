import { describe, expect, it } from 'vitest';
import type { RetryPolicyDto, WorkspaceRunAttemptDto } from '@dwp/contracts';
import {
  attemptProgress,
  attemptReasonText,
  attemptRows,
  backoffDelayMs,
  describeRetryPolicy,
  retryDelays,
  scheduleText,
  waitedMs,
} from '../../../../src/screens/workspaces/graph/detail/attempts';

const attempt = (
  n: number,
  patch: Partial<WorkspaceRunAttemptDto> = {},
): WorkspaceRunAttemptDto => ({
  attempt: n,
  executionId: `e${n}`,
  state: 'failed',
  exitCode: 1,
  startedAt: 1_000_000 * n,
  endedAt: 1_000_000 * n + 12_000,
  ...patch,
});

describe('attemptRows', () => {
  it('orders attempts oldest first with exit code and duration', () => {
    const rows = attemptRows([attempt(2), attempt(1, { exitCode: 137 })], 0);
    expect(rows.map((row) => row.attempt)).toEqual([1, 2]);
    expect(rows[0]).toMatchObject({ exit: '137', executionId: 'e1', live: false });
    expect(rows[0]?.duration).toBe('12 s');
  });

  it('counts a running attempt up to now and marks it live', () => {
    const rows = attemptRows(
      [attempt(1, { state: 'running', exitCode: null, endedAt: null, startedAt: 10_000 })],
      40_000,
    );
    expect(rows[0]).toMatchObject({ live: true, exit: '—', ended: '—', duration: '30 s' });
  });

  it('an attempt that never started has dashes', () => {
    const rows = attemptRows(
      [attempt(1, { startedAt: null, endedAt: null, executionId: null, exitCode: null })],
      0,
    );
    expect(rows[0]).toMatchObject({ started: '—', duration: '—', executionId: null });
  });

  it('names the state in words', () => {
    const rows = attemptRows(
      [
        attempt(1, { state: 'timed_out' }),
        attempt(2, { state: 'cancelled' }),
        attempt(3, { state: 'succeeded', exitCode: 0 }),
      ],
      0,
    );
    expect(rows.map((row) => row.stateLabel)).toEqual(['Quá thời gian', 'Đã hủy', 'Thành công']);
  });
});

describe('attemptReasonText', () => {
  it('translates a known code, shows an unknown one as it is, and nothing for none', () => {
    expect(attemptReasonText('process_exit_code')).toContain('');
    expect(attemptReasonText('manually_skipped')).toBe('Được bỏ qua thủ công.');
    expect(attemptReasonText('something_new')).toBe('something_new');
    expect(attemptReasonText(undefined)).toBeNull();
  });
});

describe('retry policy', () => {
  const exponential: RetryPolicyDto = {
    maxAttempts: 4,
    backoff: { kind: 'exponential', delayMs: 5000, factor: 2, maxDelayMs: 15_000 },
  };
  const fixed: RetryPolicyDto = { maxAttempts: 3, backoff: { kind: 'fixed', delayMs: 5000 } };

  it('computes the wait before each attempt like the engine, without jitter', () => {
    expect(backoffDelayMs(exponential, 2)).toBe(5000);
    expect(backoffDelayMs(exponential, 3)).toBe(10_000);
    expect(backoffDelayMs(exponential, 4)).toBe(15_000); // 20 s capped at 15 s
    expect(backoffDelayMs(fixed, 3)).toBe(5000);
    expect(backoffDelayMs({ maxAttempts: 3 }, 2)).toBe(0);
    expect(backoffDelayMs(null, 2)).toBe(0);
  });

  it('lists the waits for attempts 2..max', () => {
    expect(retryDelays(exponential)).toEqual([5000, 10_000, 15_000]);
    expect(retryDelays(fixed)).toEqual([5000, 5000]);
    expect(retryDelays(null)).toEqual([]);
  });

  it('previews the schedule, first attempt at 0', () => {
    expect(scheduleText(exponential)).toBe('0 ms, 5.0 s, 10 s, 15 s');
    expect(scheduleText({ maxAttempts: 1 })).toBeNull();
    expect(scheduleText(null)).toBeNull();
  });

  it('describes the policy in one sentence', () => {
    expect(describeRetryPolicy(null)).toBe('Không tự thử lại (1 lần).');
    expect(describeRetryPolicy(fixed)).toBe('Tối đa 3 lần thử · chờ cố định 5.0 s');
    expect(describeRetryPolicy(exponential)).toBe(
      'Tối đa 4 lần thử · chờ 5.0 s, nhân 2 mỗi lần · tối đa 15 s mỗi lần chờ',
    );
    expect(describeRetryPolicy({ maxAttempts: 2 })).toBe('Tối đa 2 lần thử · thử lại ngay');
    expect(
      describeRetryPolicy({
        maxAttempts: 2,
        backoff: { kind: 'fixed', delayMs: 1000, jitter: 0.25 },
        retryOn: ['timed_out'],
      }),
    ).toBe('Tối đa 2 lần thử · chờ cố định 1.0 s · dao động ±25% · chỉ khi quá thời gian');
  });
});

describe('progress and waiting', () => {
  it('attempt progress never has a max below the attempts used', () => {
    expect(attemptProgress(2, 3)).toEqual({ used: 2, max: 3 });
    expect(attemptProgress(4, 3)).toEqual({ used: 4, max: 4 });
    expect(attemptProgress(0, 1)).toEqual({ used: 0, max: 1 });
  });

  it('wait before the first attempt is the gap after the run start', () => {
    expect(waitedMs(1000, 4500)).toBe(3500);
    expect(waitedMs(1000, null)).toBeNull();
    expect(waitedMs(null, 4500)).toBeNull();
    expect(waitedMs(5000, 1000)).toBe(0);
  });
});
