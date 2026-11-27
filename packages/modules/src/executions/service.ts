import { randomUUID } from 'node:crypto';
import {
  buildCommand,
  DuplicateStartError,
  ExecutionScheduler,
  planRerun,
  snapshotEnvironment,
  type JobMode,
  type TerminalExecutionState,
} from '@dwp/core';
import type {
  ExecutionAttemptRecord,
  ExecutionListOptions,
  ExecutionRecord,
  ExecutionsRepository,
  ProjectsRepository,
} from '@dwp/storage';
import type { ExecutionRunner, ExecutionResult } from './execution-runner';
import type { LogEntry, LogStore } from './log-store';

export { DuplicateStartError };

export type ExecutionEvent =
  | { type: 'state'; execution: ExecutionRecord }
  | { type: 'output'; executionId: string; entries: readonly LogEntry[] };

export interface ExecutionServiceDeps {
  projects: ProjectsRepository;
  executions: ExecutionsRepository;
  runner: ExecutionRunner;
  logStore: LogStore;
  scheduler: ExecutionScheduler;
  /** Environment given to child processes; resolved at spawn time, never read from a snapshot. */
  environment: () => Record<string, string>;
  /** Receives state changes and output batches (the server forwards them to realtime). */
  publish?: (event: ExecutionEvent) => void;
  newId?: () => string;
}

export interface StartActionOptions {
  mode?: JobMode;
  groupKey?: string;
}

export class ActionNotFoundError extends Error {
  constructor(actionId: string) {
    super(`Action not found: ${actionId}`);
    this.name = 'ActionNotFoundError';
  }
}

export class ExecutionNotFoundError extends Error {
  constructor(executionId: string) {
    super(`Execution not found: ${executionId}`);
    this.name = 'ExecutionNotFoundError';
  }
}

const SECRET_KEY_PATTERN = /(token|secret|password|passwd|credential|api[_-]?key|private[_-]?key)/i;

interface ActiveRun {
  stopRequested: boolean;
  completion: Promise<void>;
}

/**
 * Orchestrates queued → running → terminal executions: the scheduler decides what may run,
 * the runner owns processes, the log store keeps output, the repository keeps history.
 */
export class ExecutionService {
  private readonly deps: ExecutionServiceDeps;
  private readonly active = new Map<string, ActiveRun>();
  private closed = false;

  constructor(deps: ExecutionServiceDeps) {
    this.deps = deps;
  }

  /** Closes executions left non-terminal by a previous backend (their processes are not adopted). */
  recoverOnStartup(): number {
    return this.deps.executions.failInterruptedExecutions();
  }

  startAction(actionId: string, options: StartActionOptions = {}): ExecutionRecord {
    const action = this.deps.projects.getAction(actionId);
    if (!action) throw new ActionNotFoundError(actionId);
    const env = this.deps.environment();
    const command = buildCommand({
      executable: action.executable,
      args: action.args,
      workingDirectory: action.workingDirectory,
      env,
      useShell: action.useShell,
    });
    return this.enqueue({
      projectId: action.projectId,
      actionId: action.id,
      actionName: action.name,
      command: {
        executable: command.executable,
        args: [...command.args],
        cwd: command.cwd,
        useShell: command.useShell,
      },
      env,
      timeoutMs: action.timeoutMs,
      maxAttempts: action.maxAttempts,
      mode: options.mode ?? 'concurrent',
      ...(options.groupKey === undefined ? {} : { groupKey: options.groupKey }),
    });
  }

  /** Re-runs a finished execution with its original command; the original record is untouched. */
  rerun(executionId: string): ExecutionRecord {
    const original = this.require(executionId);
    const newId = this.newId();
    const plan = planRerun(
      {
        id: original.id,
        actionId: original.actionId,
        mode: 'concurrent',
        state: original.state,
        command: { ...original.command, args: [...original.command.args], env: {} },
        environment: { values: original.environment, maskedKeys: [] },
      },
      newId,
    );
    return this.enqueue({
      id: plan.id,
      projectId: original.projectId,
      actionId: original.actionId,
      actionName: original.actionName,
      rerunOf: original.id,
      command: original.command,
      env: this.deps.environment(),
      timeoutMs: original.timeoutMs,
      maxAttempts: original.maxAttempts,
      mode: plan.mode,
    });
  }

  /** Cancels a queued execution, or stops a running one (the whole process tree). */
  async cancel(executionId: string): Promise<ExecutionRecord> {
    const record = this.require(executionId);
    if (record.state === 'queued') {
      this.deps.scheduler.cancel(executionId);
      const cancelled = this.deps.executions.updateExecution(executionId, {
        state: 'cancelled',
        endedAt: Date.now(),
      });
      this.emitState(cancelled);
      this.pump();
      return cancelled;
    }
    const run = this.active.get(executionId);
    if (run) {
      run.stopRequested = true;
      await this.deps.runner.stop(executionId);
      await run.completion;
    }
    return this.require(executionId);
  }

  get(executionId: string): ExecutionRecord | null {
    return this.deps.executions.getExecution(executionId);
  }

  list(options: ExecutionListOptions = {}): ExecutionRecord[] {
    return this.deps.executions.listExecutions(options);
  }

  attempts(executionId: string): ExecutionAttemptRecord[] {
    return this.deps.executions.listAttempts(executionId);
  }

  /** Executions that are waiting or running, oldest first. */
  queue(): { queued: ExecutionRecord[]; running: ExecutionRecord[] } {
    const byAge = (left: ExecutionRecord, right: ExecutionRecord) => left.queuedAt - right.queuedAt;
    const queued = this.deps.executions.listExecutions({ state: 'queued', limit: 200 });
    const running = [
      ...this.deps.executions.listExecutions({ state: 'starting', limit: 200 }),
      ...this.deps.executions.listExecutions({ state: 'running', limit: 200 }),
    ];
    return { queued: queued.sort(byAge), running: running.sort(byAge) };
  }

  readOutput(
    executionId: string,
    options: { afterSeq?: number; stream?: 'stdout' | 'stderr'; limit?: number } = {},
  ) {
    this.require(executionId);
    return this.deps.logStore.read(executionId, options);
  }

  /** Stops every active execution and releases log handles; used on backend shutdown. */
  async close(): Promise<void> {
    this.closed = true;
    const runs = [...this.active.entries()];
    for (const [id, run] of runs) {
      run.stopRequested = true;
      await this.deps.runner.stop(id).catch(() => false);
    }
    await Promise.all(runs.map(([, run]) => run.completion));
    await this.deps.logStore.close();
  }

  // ---------------------------------------------------------------------------------------

  private enqueue(input: {
    id?: string;
    projectId: string;
    actionId: string;
    actionName: string;
    rerunOf?: string;
    command: ExecutionRecord['command'];
    env: Record<string, string>;
    timeoutMs: number | null;
    maxAttempts: number;
    mode: JobMode;
    groupKey?: string;
  }): ExecutionRecord {
    if (this.closed) throw new Error('The execution service is shutting down.');
    const id = input.id ?? this.newId();
    // Throws DuplicateStartError before anything is persisted.
    this.deps.scheduler.enqueue({
      id,
      actionId: input.actionId,
      mode: input.mode,
      ...(input.groupKey === undefined ? {} : { groupKey: input.groupKey }),
      ...(input.timeoutMs === null ? {} : { timeoutMs: input.timeoutMs }),
      maxAttempts: input.maxAttempts,
    });
    const secretKeys = Object.keys(input.env).filter((key) => SECRET_KEY_PATTERN.test(key));
    const record = this.deps.executions.createExecution({
      id,
      projectId: input.projectId,
      actionId: input.actionId,
      actionName: input.actionName,
      rerunOf: input.rerunOf ?? null,
      state: 'queued',
      maxAttempts: input.maxAttempts,
      timeoutMs: input.timeoutMs,
      command: input.command,
      environment: { ...snapshotEnvironment(input.env, secretKeys).values },
    });
    this.emitState(record);
    this.pump();
    return record;
  }

  private pump(): void {
    for (const job of this.deps.scheduler.takeRunnable()) {
      let finish!: () => void;
      const completion = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const run: ActiveRun = { stopRequested: false, completion };
      this.active.set(job.id, run);
      void this.launch(job.id, run).finally(() => {
        this.active.delete(job.id);
        finish();
        this.pump();
      });
    }
  }

  private async launch(id: string, run: ActiveRun): Promise<void> {
    const { executions, scheduler, runner, logStore } = this.deps;
    const record = this.require(id);
    const attempt = scheduler.nextAttemptNumber(id);
    const startedAt = Date.now();
    this.emitState(
      executions.updateExecution(id, {
        state: 'starting',
        attempt,
        startedAt: record.startedAt ?? startedAt,
      }),
    );

    let result: ExecutionResult;
    try {
      const handle = await runner.start(
        {
          executable: record.command.executable,
          args: record.command.args,
          cwd: record.command.cwd,
          env: this.deps.environment(),
          useShell: record.command.useShell,
        },
        {
          executionId: id,
          logStore,
          ...(record.timeoutMs === null ? {} : { timeoutMs: record.timeoutMs }),
          onBatch: (entries) => this.deps.publish?.({ type: 'output', executionId: id, entries }),
        },
      );
      scheduler.markRunning(id);
      this.emitState(executions.updateExecution(id, { state: 'running' }));
      if (run.stopRequested) void runner.stop(id);
      result = await handle.completion;
    } catch (error) {
      // The process could not be started (missing executable, bad working directory, ...).
      const message = error instanceof Error ? error.message : String(error);
      logStore.append(id, 'stderr', `Failed to start process: ${message}\n`);
      scheduler.markRunning(id);
      result = {
        id,
        state: 'failed',
        exitCode: null,
        signal: null,
        startedAt,
        endedAt: Date.now(),
        durationMs: Date.now() - startedAt,
      };
    }
    this.finishAttempt(id, attempt, result);
  }

  private finishAttempt(id: string, attempt: number, result: ExecutionResult): void {
    const { executions, scheduler } = this.deps;
    const state: TerminalExecutionState = result.state;
    scheduler.recordAttempt(id, {
      state,
      exitCode: result.exitCode,
      startedAt: new Date(result.startedAt).toISOString(),
      endedAt: new Date(result.endedAt).toISOString(),
    });
    executions.recordAttempt({
      executionId: id,
      attempt,
      state,
      exitCode: result.exitCode,
      signal: result.signal,
      startedAt: result.startedAt,
      endedAt: result.endedAt,
    });
    scheduler.markFinished(id, state);
    if (!this.closed && scheduler.shouldRetry(id)) {
      scheduler.retry(id);
      this.emitState(
        executions.updateExecution(id, {
          state: 'queued',
          exitCode: result.exitCode,
          signal: result.signal,
        }),
      );
      return;
    }
    this.emitState(
      executions.updateExecution(id, {
        state,
        exitCode: result.exitCode,
        signal: result.signal,
        endedAt: result.endedAt,
        durationMs: result.durationMs,
      }),
    );
  }

  private emitState(execution: ExecutionRecord): void {
    this.deps.publish?.({ type: 'state', execution });
  }

  private require(executionId: string): ExecutionRecord {
    const record = this.deps.executions.getExecution(executionId);
    if (!record) throw new ExecutionNotFoundError(executionId);
    return record;
  }

  private newId(): string {
    return (this.deps.newId ?? randomUUID)();
  }
}
