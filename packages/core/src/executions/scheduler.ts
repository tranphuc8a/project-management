import type { BuiltCommand, EnvironmentSnapshot } from './command';
import {
  isTerminalState,
  transition,
  type ExecutionState,
  type TerminalExecutionState,
} from './state-machine';

/** In-memory, deterministic execution scheduler (pure; no I/O, no timers). */

export type JobMode = 'concurrent' | 'sequential';

export interface JobInput {
  id: string;
  actionId: string;
  groupKey?: string;
  mode: JobMode;
  timeoutMs?: number;
  maxAttempts?: number;
}

export interface AttemptInput {
  state: TerminalExecutionState;
  exitCode: number | null;
  startedAt: string;
  endedAt: string;
}

export interface AttemptRecord extends AttemptInput {
  readonly attempt: number;
}

export interface JobView {
  readonly id: string;
  readonly actionId: string;
  readonly groupKey?: string;
  readonly mode: JobMode;
  readonly state: ExecutionState;
  readonly enqueuedAt: number;
  readonly attempts: number;
}

export interface SchedulerSnapshot {
  readonly queued: readonly JobView[];
  readonly running: readonly JobView[];
  readonly finished: readonly JobView[];
}

export interface SchedulerOptions {
  maxConcurrent: number;
  /** Clock in epoch milliseconds; injectable for deterministic tests. */
  now?: () => number;
}

/** Group used by sequential jobs that carry no explicit groupKey. */
const DEFAULT_GROUP = '\0default';

export class DuplicateStartError extends Error {
  readonly actionId: string;
  readonly activeExecutionId: string;

  constructor(actionId: string, activeExecutionId: string) {
    super(`Action ${actionId} already has an active execution (${activeExecutionId})`);
    this.name = 'DuplicateStartError';
    this.actionId = actionId;
    this.activeExecutionId = activeExecutionId;
  }
}

export class UnknownJobError extends Error {
  readonly jobId: string;

  constructor(jobId: string) {
    super(`Unknown job: ${jobId}`);
    this.name = 'UnknownJobError';
    this.jobId = jobId;
  }
}

export class InvalidJobStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidJobStateError';
  }
}

export class RerunNotAllowedError extends Error {
  readonly executionId: string;
  readonly state: ExecutionState;

  constructor(executionId: string, state: ExecutionState) {
    super(`Execution ${executionId} is ${state}; only finished executions can be rerun`);
    this.name = 'RerunNotAllowedError';
    this.executionId = executionId;
    this.state = state;
  }
}

interface JobEntry {
  readonly input: Readonly<JobInput>;
  readonly maxAttempts: number;
  readonly enqueuedAt: number;
  state: ExecutionState;
  startedAt: number | undefined;
  attempts: AttemptRecord[];
}

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be an integer >= 1`);
  }
}

export class ExecutionScheduler {
  private maxConcurrent: number;
  private readonly now: () => number;
  private readonly jobs = new Map<string, JobEntry>();
  /** Queued job ids in enqueue order. */
  private queue: string[] = [];
  /** Finished job ids in completion order. */
  private finishedOrder: string[] = [];

  constructor(options: SchedulerOptions) {
    assertPositiveInt(options.maxConcurrent, 'maxConcurrent');
    this.maxConcurrent = options.maxConcurrent;
    this.now = options.now ?? (() => Date.now());
  }

  setMaxConcurrent(value: number): void {
    assertPositiveInt(value, 'maxConcurrent');
    this.maxConcurrent = value;
  }

  enqueue(input: JobInput): void {
    if (typeof input.id !== 'string' || input.id === '') throw new RangeError('job id is required');
    if (typeof input.actionId !== 'string' || input.actionId === '') {
      throw new RangeError('actionId is required');
    }
    if (input.timeoutMs !== undefined) assertPositiveInt(input.timeoutMs, 'timeoutMs');
    if (input.maxAttempts !== undefined) assertPositiveInt(input.maxAttempts, 'maxAttempts');
    if (this.jobs.has(input.id)) throw new InvalidJobStateError(`Job already exists: ${input.id}`);
    this.assertNoActiveRun(input.actionId);

    this.jobs.set(input.id, {
      input: Object.freeze({ ...input }),
      maxAttempts: input.maxAttempts ?? 1,
      enqueuedAt: this.now(),
      state: 'queued',
      startedAt: undefined,
      attempts: [],
    });
    this.queue.push(input.id);
  }

  /** Moves every currently runnable job to `starting` (FIFO) and returns them. */
  takeRunnable(): JobView[] {
    const taken: JobView[] = [];
    let active = this.activeCount();
    const busyGroups = new Set<string>();
    for (const entry of this.jobs.values()) {
      if (this.isActive(entry) && entry.input.mode === 'sequential') {
        busyGroups.add(groupOf(entry));
      }
    }

    const remaining: string[] = [];
    for (const id of this.queue) {
      const entry = this.entry(id);
      const group = groupOf(entry);
      const sequential = entry.input.mode === 'sequential';
      const blocked = active >= this.maxConcurrent || (sequential && busyGroups.has(group));
      if (blocked) {
        // A blocked sequential job keeps its group closed so later ones cannot jump ahead.
        if (sequential) busyGroups.add(group);
        remaining.push(id);
        continue;
      }
      entry.state = transition(entry.state, 'starting');
      active += 1;
      if (sequential) busyGroups.add(group);
      taken.push(view(id, entry));
    }
    this.queue = remaining;
    return taken;
  }

  markRunning(id: string): void {
    const entry = this.entry(id);
    if (entry.state !== 'starting') {
      throw new InvalidJobStateError(`Job ${id} is ${entry.state}; expected starting`);
    }
    entry.state = transition(entry.state, 'running');
    entry.startedAt = this.now();
  }

  markFinished(id: string, terminalState: TerminalExecutionState): void {
    const entry = this.entry(id);
    if (!isTerminalState(terminalState)) {
      throw new RangeError(`markFinished requires a terminal state, got ${String(terminalState)}`);
    }
    entry.state = transition(entry.state, terminalState);
    this.finishedOrder.push(id);
  }

  /** Cancels a job that is still waiting in the queue. */
  cancel(id: string): void {
    const entry = this.entry(id);
    if (entry.state !== 'queued') {
      throw new InvalidJobStateError(
        `Job ${id} is ${entry.state}; only queued jobs can be cancelled`,
      );
    }
    entry.state = transition(entry.state, 'cancelled');
    this.queue = this.queue.filter((queuedId) => queuedId !== id);
    this.finishedOrder.push(id);
  }

  /** Ids of running jobs whose `timeoutMs` has elapsed. */
  overdue(): string[] {
    const now = this.now();
    const result: string[] = [];
    for (const [id, entry] of this.jobs) {
      const { timeoutMs } = entry.input;
      if (
        entry.state === 'running' &&
        entry.startedAt !== undefined &&
        timeoutMs !== undefined &&
        now - entry.startedAt >= timeoutMs
      ) {
        result.push(id);
      }
    }
    return result;
  }

  recordAttempt(id: string, attempt: AttemptInput): AttemptRecord {
    const entry = this.entry(id);
    if (!isTerminalState(attempt.state)) {
      throw new RangeError(`Attempt state must be terminal, got ${String(attempt.state)}`);
    }
    const record: AttemptRecord = Object.freeze({
      attempt: entry.attempts.length + 1,
      state: attempt.state,
      exitCode: attempt.exitCode,
      startedAt: attempt.startedAt,
      endedAt: attempt.endedAt,
    });
    entry.attempts = [...entry.attempts, record];
    return record;
  }

  attemptsOf(id: string): readonly AttemptRecord[] {
    return Object.freeze([...this.entry(id).attempts]);
  }

  nextAttemptNumber(id: string): number {
    return this.entry(id).attempts.length + 1;
  }

  /** True when the last attempt failed or timed out and attempts remain. */
  shouldRetry(id: string): boolean {
    const entry = this.entry(id);
    const last = entry.attempts[entry.attempts.length - 1];
    if (!last) return false;
    if (last.state !== 'failed' && last.state !== 'timed_out') return false;
    return entry.attempts.length < entry.maxAttempts;
  }

  /** Re-queues a finished job for its next attempt, keeping attempt history. */
  retry(id: string): void {
    const entry = this.entry(id);
    if (!isTerminalState(entry.state)) {
      throw new InvalidJobStateError(`Job ${id} is ${entry.state}; only finished jobs can retry`);
    }
    if (!this.shouldRetry(id))
      throw new InvalidJobStateError(`Job ${id} is not eligible for retry`);
    this.assertNoActiveRun(entry.input.actionId);
    entry.state = 'queued';
    entry.startedAt = undefined;
    this.finishedOrder = this.finishedOrder.filter((finishedId) => finishedId !== id);
    this.queue.push(id);
  }

  snapshot(): SchedulerSnapshot {
    const running: JobView[] = [];
    for (const [id, entry] of this.jobs) {
      if (this.isActive(entry)) running.push(view(id, entry));
    }
    return {
      queued: this.queue.map((id) => view(id, this.entry(id))),
      running,
      finished: this.finishedOrder.map((id) => view(id, this.entry(id))),
    };
  }

  private entry(id: string): JobEntry {
    const entry = this.jobs.get(id);
    if (!entry) throw new UnknownJobError(id);
    return entry;
  }

  private isActive(entry: JobEntry): boolean {
    return entry.state === 'starting' || entry.state === 'running';
  }

  private activeCount(): number {
    let count = 0;
    for (const entry of this.jobs.values()) if (this.isActive(entry)) count += 1;
    return count;
  }

  private assertNoActiveRun(actionId: string): void {
    for (const [id, entry] of this.jobs) {
      const live = entry.state === 'queued' || this.isActive(entry);
      if (live && entry.input.actionId === actionId) throw new DuplicateStartError(actionId, id);
    }
  }
}

function groupOf(entry: JobEntry): string {
  return entry.input.groupKey ?? DEFAULT_GROUP;
}

function view(id: string, entry: JobEntry): JobView {
  const { actionId, groupKey, mode } = entry.input;
  return {
    id,
    actionId,
    ...(groupKey === undefined ? {} : { groupKey }),
    mode,
    state: entry.state,
    enqueuedAt: entry.enqueuedAt,
    attempts: entry.attempts.length,
  };
}

/** A finished execution as stored by the caller (command/env are its snapshots). */
export interface ExecutionRecord extends JobInput {
  state: ExecutionState;
  command: BuiltCommand;
  environment: EnvironmentSnapshot;
}

export interface RerunPlan extends JobInput {
  readonly originalExecutionId: string;
  /** Attempt numbering restarts at 1 for a rerun. */
  readonly attempt: 1;
  readonly command: BuiltCommand;
  readonly environment: EnvironmentSnapshot;
}

/**
 * Plans a rerun of a finished execution under a caller-supplied new id.
 * Reuses the original command/environment snapshots; never touches the original record.
 */
export function planRerun(record: ExecutionRecord, newId: string): RerunPlan {
  if (!isTerminalState(record.state)) throw new RerunNotAllowedError(record.id, record.state);
  if (typeof newId !== 'string' || newId === '') throw new RangeError('newId is required');
  if (newId === record.id) throw new RangeError('newId must differ from the original execution id');
  const { actionId, groupKey, mode, timeoutMs, maxAttempts } = record;
  return Object.freeze({
    id: newId,
    actionId,
    ...(groupKey === undefined ? {} : { groupKey }),
    mode,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
    originalExecutionId: record.id,
    attempt: 1 as const,
    command: record.command,
    environment: record.environment,
  });
}
