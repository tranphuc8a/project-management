import { describe, expect, it } from 'vitest';
import { buildCommand, snapshotEnvironment } from '../../src/executions/command';
import {
  DuplicateStartError,
  ExecutionScheduler,
  InvalidJobStateError,
  RerunNotAllowedError,
  UnknownJobError,
  planRerun,
  type ExecutionRecord,
  type JobInput,
} from '../../src/executions/scheduler';

const job = (id: string, extra: Partial<JobInput> = {}): JobInput => ({
  id,
  actionId: `action-${id}`,
  mode: 'concurrent',
  ...extra,
});

const ids = (jobs: ReadonlyArray<{ id: string }>): string[] => jobs.map((j) => j.id);

const attempt = (state: 'failed' | 'timed_out' | 'succeeded' | 'cancelled', n: number) => ({
  state,
  exitCode: state === 'succeeded' ? 0 : 1,
  startedAt: `2026-01-01T00:00:0${n}Z`,
  endedAt: `2026-01-01T00:00:0${n + 1}Z`,
});

describe('ExecutionScheduler concurrency and queue', () => {
  it('validates maxConcurrent', () => {
    expect(() => new ExecutionScheduler({ maxConcurrent: 0 })).toThrow(RangeError);
    expect(() => new ExecutionScheduler({ maxConcurrent: 1.5 })).toThrow(RangeError);
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    expect(() => s.setMaxConcurrent(0)).toThrow(RangeError);
  });

  it('honours the global limit and FIFO order', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    for (const id of ['a', 'b', 'c', 'd']) s.enqueue(job(id));
    expect(ids(s.takeRunnable())).toEqual(['a', 'b']);
    expect(s.takeRunnable()).toEqual([]);
    s.markRunning('a');
    s.markFinished('a', 'succeeded');
    expect(ids(s.takeRunnable())).toEqual(['c']);
    s.markRunning('b');
    s.markFinished('b', 'failed');
    expect(ids(s.takeRunnable())).toEqual(['d']);
  });

  it('counts starting jobs against the limit', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a'));
    s.enqueue(job('b'));
    expect(ids(s.takeRunnable())).toEqual(['a']);
    // a is still "starting" (markRunning not yet called)
    expect(s.takeRunnable()).toEqual([]);
  });

  it('applies a raised limit on the next take', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    for (const id of ['a', 'b', 'c']) s.enqueue(job(id));
    expect(ids(s.takeRunnable())).toEqual(['a']);
    s.setMaxConcurrent(3);
    expect(ids(s.takeRunnable())).toEqual(['b', 'c']);
  });

  it('lowering the limit does not stop running jobs but blocks new ones', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 3 });
    for (const id of ['a', 'b', 'c', 'd']) s.enqueue(job(id));
    s.takeRunnable();
    s.setMaxConcurrent(1);
    expect(s.snapshot().running).toHaveLength(3);
    s.markRunning('a');
    s.markFinished('a', 'succeeded');
    expect(s.takeRunnable()).toEqual([]);
  });
});

describe('ExecutionScheduler sequential groups', () => {
  it('runs sequential jobs of the same group one at a time in enqueue order', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 5 });
    s.enqueue(job('s1', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('s2', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('s3', { mode: 'sequential', groupKey: 'g' }));
    expect(ids(s.takeRunnable())).toEqual(['s1']);
    s.markRunning('s1');
    expect(s.takeRunnable()).toEqual([]);
    s.markFinished('s1', 'failed');
    expect(ids(s.takeRunnable())).toEqual(['s2']);
    s.markRunning('s2');
    s.markFinished('s2', 'cancelled');
    expect(ids(s.takeRunnable())).toEqual(['s3']);
  });

  it('runs different groups in parallel', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 5 });
    s.enqueue(job('a1', { mode: 'sequential', groupKey: 'A' }));
    s.enqueue(job('a2', { mode: 'sequential', groupKey: 'A' }));
    s.enqueue(job('b1', { mode: 'sequential', groupKey: 'B' }));
    expect(ids(s.takeRunnable())).toEqual(['a1', 'b1']);
  });

  it('does not block concurrent jobs behind a sequential group', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 5 });
    s.enqueue(job('s1', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('s2', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('c1', { mode: 'concurrent', groupKey: 'g' }));
    expect(ids(s.takeRunnable())).toEqual(['s1', 'c1']);
  });

  it('respects the global limit when a group head is blocked', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('s1', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('c1'));
    expect(ids(s.takeRunnable())).toEqual(['s1']);
    s.markRunning('s1');
    s.markFinished('s1', 'succeeded');
    expect(ids(s.takeRunnable())).toEqual(['c1']);
  });

  it('keeps group order even when a later group job could fit', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('s1', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('s2', { mode: 'sequential', groupKey: 'g' }));
    expect(ids(s.takeRunnable())).toEqual(['s1']);
    s.markRunning('s1');
    s.markFinished('s1', 'succeeded');
    expect(ids(s.takeRunnable())).toEqual(['s2']);
  });

  it('treats sequential jobs without a groupKey as one shared default group', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 5 });
    s.enqueue(job('x1', { mode: 'sequential' }));
    s.enqueue(job('x2', { mode: 'sequential' }));
    expect(ids(s.takeRunnable())).toEqual(['x1']);
  });

  it('a cancelled queued group head unblocks the next job', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('s0'));
    s.enqueue(job('s1', { mode: 'sequential', groupKey: 'g' }));
    s.enqueue(job('s2', { mode: 'sequential', groupKey: 'g' }));
    s.takeRunnable();
    s.cancel('s1');
    s.markRunning('s0');
    s.markFinished('s0', 'succeeded');
    expect(ids(s.takeRunnable())).toEqual(['s2']);
  });
});

describe('ExecutionScheduler duplicate-start protection and lifecycle', () => {
  it('rejects enqueue for an action that is queued, starting or running', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    s.enqueue({ id: 'e1', actionId: 'act', mode: 'concurrent' });
    expect(() => s.enqueue({ id: 'e2', actionId: 'act', mode: 'concurrent' })).toThrow(
      DuplicateStartError,
    );
    s.takeRunnable(); // starting
    expect(() => s.enqueue({ id: 'e3', actionId: 'act', mode: 'concurrent' })).toThrow(
      DuplicateStartError,
    );
    s.markRunning('e1');
    expect(() => s.enqueue({ id: 'e4', actionId: 'act', mode: 'concurrent' })).toThrow(
      DuplicateStartError,
    );
  });

  it('exposes the conflicting action and execution on the error', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    s.enqueue({ id: 'e1', actionId: 'act', mode: 'concurrent' });
    try {
      s.enqueue({ id: 'e2', actionId: 'act', mode: 'concurrent' });
      expect.unreachable();
    } catch (error) {
      const e = error as DuplicateStartError;
      expect(e.actionId).toBe('act');
      expect(e.activeExecutionId).toBe('e1');
    }
  });

  it('allows a new start after the previous run finished or was cancelled', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    s.enqueue({ id: 'e1', actionId: 'act', mode: 'concurrent' });
    s.takeRunnable();
    s.markRunning('e1');
    s.markFinished('e1', 'succeeded');
    s.enqueue({ id: 'e2', actionId: 'act', mode: 'concurrent' });
    s.cancel('e2');
    expect(() => s.enqueue({ id: 'e3', actionId: 'act', mode: 'concurrent' })).not.toThrow();
  });

  it('rejects duplicate job ids and invalid job input', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    s.enqueue(job('a'));
    expect(() => s.enqueue({ ...job('a'), actionId: 'other' })).toThrow(InvalidJobStateError);
    expect(() => s.enqueue(job(''))).toThrow(RangeError);
    expect(() => s.enqueue(job('t', { timeoutMs: 0 }))).toThrow(RangeError);
    expect(() => s.enqueue(job('m', { maxAttempts: 0 }))).toThrow(RangeError);
  });

  it('cancel removes only queued jobs and records them as cancelled', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a'));
    s.enqueue(job('b'));
    s.takeRunnable();
    s.cancel('b');
    expect(s.snapshot().queued).toEqual([]);
    expect(s.snapshot().finished.map((j) => [j.id, j.state])).toEqual([['b', 'cancelled']]);
    expect(() => s.cancel('a')).toThrow(InvalidJobStateError); // starting, not waiting
    expect(() => s.cancel('zzz')).toThrow(UnknownJobError);
  });

  it('validates transitions through the state machine', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 2 });
    s.enqueue(job('a'));
    expect(() => s.markRunning('a')).toThrow(InvalidJobStateError); // still queued
    s.takeRunnable();
    expect(() => s.markFinished('a', 'succeeded')).toThrow(); // starting -> succeeded invalid
    expect(() => s.markFinished('a', 'running' as never)).toThrow();
    s.markRunning('a');
    s.markFinished('a', 'timed_out');
    expect(() => s.markFinished('a', 'failed')).toThrow();
    expect(() => s.markRunning('zzz')).toThrow(UnknownJobError);
  });

  it('snapshot reflects queued, running and finished in order', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a'));
    s.enqueue(job('b'));
    s.enqueue(job('c'));
    s.takeRunnable();
    s.markRunning('a');
    let snap = s.snapshot();
    expect(ids(snap.queued)).toEqual(['b', 'c']);
    expect(snap.running.map((j) => [j.id, j.state])).toEqual([['a', 'running']]);
    s.markFinished('a', 'failed');
    snap = s.snapshot();
    expect(snap.finished.map((j) => [j.id, j.state])).toEqual([['a', 'failed']]);
  });

  it('is deterministic with an injected clock and reports overdue running jobs', () => {
    let t = 1000;
    const s = new ExecutionScheduler({ maxConcurrent: 3, now: () => t });
    s.enqueue(job('a', { timeoutMs: 500 }));
    s.enqueue(job('b'));
    s.enqueue(job('c', { timeoutMs: 100 }));
    s.takeRunnable();
    s.markRunning('a');
    s.markRunning('b');
    t = 1200;
    s.markRunning('c');
    t = 1550;
    // a: 550 >= 500, c: 350 >= 100, b has no timeout
    expect(s.overdue()).toEqual(['a', 'c']);
  });
});

describe('ExecutionScheduler retry history', () => {
  it('keeps every attempt and numbers them from 1', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a', { maxAttempts: 3 }));
    expect(s.nextAttemptNumber('a')).toBe(1);
    const first = s.recordAttempt('a', attempt('failed', 1));
    const second = s.recordAttempt('a', attempt('timed_out', 3));
    expect(first.attempt).toBe(1);
    expect(second.attempt).toBe(2);
    expect(s.nextAttemptNumber('a')).toBe(3);
    const history = s.attemptsOf('a');
    expect(history.map((h) => [h.attempt, h.state])).toEqual([
      [1, 'failed'],
      [2, 'timed_out'],
    ]);
    expect(history[0]).toMatchObject({ exitCode: 1, startedAt: '2026-01-01T00:00:01Z' });
  });

  it('returned history cannot be used to overwrite past attempts', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a', { maxAttempts: 2 }));
    s.recordAttempt('a', attempt('failed', 1));
    const history = s.attemptsOf('a') as unknown as Array<{ state: string }>;
    expect(() => history.push({ state: 'x' })).toThrow(TypeError);
    expect(() => {
      (history[0] as { state: string }).state = 'succeeded';
    }).toThrow(TypeError);
    expect(s.attemptsOf('a')[0]?.state).toBe('failed');
  });

  it('retries failed/timed_out attempts until maxAttempts', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a', { maxAttempts: 2 }));
    expect(s.shouldRetry('a')).toBe(false); // nothing recorded yet
    s.recordAttempt('a', attempt('failed', 1));
    expect(s.shouldRetry('a')).toBe(true);
    s.recordAttempt('a', attempt('timed_out', 3));
    expect(s.shouldRetry('a')).toBe(false); // exhausted
  });

  it('does not retry on success, cancellation, or when maxAttempts defaults to 1', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('ok', { maxAttempts: 3 }));
    s.recordAttempt('ok', attempt('succeeded', 1));
    expect(s.shouldRetry('ok')).toBe(false);
    s.enqueue(job('cx', { maxAttempts: 3 }));
    s.recordAttempt('cx', attempt('cancelled', 1));
    expect(s.shouldRetry('cx')).toBe(false);
    s.enqueue(job('once'));
    s.recordAttempt('once', attempt('failed', 1));
    expect(s.shouldRetry('once')).toBe(false);
  });

  it('rejects non-terminal attempt states and unknown jobs', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a'));
    expect(() =>
      s.recordAttempt('a', { ...attempt('failed', 1), state: 'running' as never }),
    ).toThrow(RangeError);
    expect(() => s.recordAttempt('zzz', attempt('failed', 1))).toThrow(UnknownJobError);
    expect(() => s.shouldRetry('zzz')).toThrow(UnknownJobError);
  });

  it('retry() requeues a finished job keeping its attempt history', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a', { maxAttempts: 2 }));
    s.takeRunnable();
    s.markRunning('a');
    s.recordAttempt('a', attempt('failed', 1));
    s.markFinished('a', 'failed');
    s.retry('a');
    expect(ids(s.snapshot().queued)).toEqual(['a']);
    expect(s.snapshot().finished).toEqual([]);
    expect(ids(s.takeRunnable())).toEqual(['a']);
    expect(s.attemptsOf('a')).toHaveLength(1);
    s.markRunning('a');
    s.recordAttempt('a', attempt('succeeded', 3));
    s.markFinished('a', 'succeeded');
    expect(s.attemptsOf('a').map((x) => x.state)).toEqual(['failed', 'succeeded']);
  });

  it('retry() refuses when shouldRetry is false or the job is not finished', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    s.enqueue(job('a', { maxAttempts: 2 }));
    expect(() => s.retry('a')).toThrow(InvalidJobStateError); // still queued
    s.takeRunnable();
    s.markRunning('a');
    s.recordAttempt('a', attempt('cancelled', 1));
    s.markFinished('a', 'cancelled');
    expect(() => s.retry('a')).toThrow(InvalidJobStateError);
  });
});

describe('planRerun', () => {
  const command = buildCommand({
    executable: 'node',
    args: ['a b', ';x'],
    workingDirectory: '/w',
    env: { TOKEN: 'real', PORT: '1' },
  });
  const environment = snapshotEnvironment({ TOKEN: 'real', PORT: '1' }, ['TOKEN']);
  const record: ExecutionRecord = {
    id: 'exec-1',
    actionId: 'act-1',
    groupKey: 'g',
    mode: 'sequential',
    timeoutMs: 5000,
    maxAttempts: 3,
    state: 'failed',
    command,
    environment,
  };

  it('creates a fresh job that references the original and restarts attempts', () => {
    const plan = planRerun(record, 'exec-2');
    expect(plan.id).toBe('exec-2');
    expect(plan.originalExecutionId).toBe('exec-1');
    expect(plan.attempt).toBe(1);
    expect(plan.actionId).toBe('act-1');
    expect(plan.mode).toBe('sequential');
    expect(plan.groupKey).toBe('g');
    expect(plan.timeoutMs).toBe(5000);
    expect(plan.maxAttempts).toBe(3);
  });

  it('keeps the original command and environment snapshots', () => {
    const plan = planRerun(record, 'exec-2');
    expect(plan.command).toEqual(command);
    expect(plan.environment).toEqual(environment);
    expect(plan.environment.values.TOKEN).toBe('***');
    expect(Object.isFrozen(plan)).toBe(true);
  });

  it('does not modify the original record', () => {
    const before = JSON.stringify(record);
    planRerun(record, 'exec-2');
    expect(JSON.stringify(record)).toBe(before);
    expect(record.state).toBe('failed');
  });

  it('produces a plan that can be enqueued', () => {
    const s = new ExecutionScheduler({ maxConcurrent: 1 });
    const plan = planRerun(record, 'exec-2');
    s.enqueue(plan);
    expect(ids(s.takeRunnable())).toEqual(['exec-2']);
    expect(s.nextAttemptNumber('exec-2')).toBe(1);
  });

  it('only allows rerun of terminal executions', () => {
    for (const state of ['pending', 'queued', 'starting', 'running'] as const) {
      expect(() => planRerun({ ...record, state }, 'exec-2')).toThrow(RerunNotAllowedError);
    }
    for (const state of ['succeeded', 'failed', 'cancelled', 'timed_out'] as const) {
      expect(() => planRerun({ ...record, state }, 'exec-2')).not.toThrow();
    }
  });

  it('requires a new id different from the original', () => {
    expect(() => planRerun(record, '')).toThrow(RangeError);
    expect(() => planRerun(record, 'exec-1')).toThrow(RangeError);
  });
});
