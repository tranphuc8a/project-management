import { randomUUID } from 'node:crypto';
import {
  buildCommand,
  DuplicateStartError,
  ExecutionScheduler,
  isSecretKeyName,
  planRerun,
  resolveEnvironment,
  type JobMode,
  type ResolvedEnvironment,
  type TerminalExecutionState,
} from '@dwp/core';
import type {
  ActionRecord,
  ExecutionAttemptRecord,
  ExecutionListOptions,
  ExecutionRecord,
  ExecutionsRepository,
  ProjectsRepository,
} from '@dwp/storage';
import { ProcessInputError, type ManagedProcessIdentity, type ProcessCommand } from '@dwp/host';
import type { ExecutionRunner, ExecutionResult } from './execution-runner';
import type { LogEntry, LogStore } from './log-store';

export { DuplicateStartError };

/** An execution whose OS process is alive in this backend right now. */
export interface ActiveProcessRef {
  executionId: string;
  projectId: string;
  actionId: string;
  attempt: number;
  identity: ManagedProcessIdentity;
}

export interface ProcessRegistration {
  executionId: string;
  projectId: string;
  actionId: string;
  attempt: number;
  identity: ManagedProcessIdentity;
  command: { executable: string; args: string[]; cwd: string };
}

/**
 * Durable record of started processes, so a later backend can tell its own leftovers from
 * strangers. Failures are swallowed: bookkeeping must never break an execution.
 */
export interface ProcessRegistry {
  registerStart(registration: ProcessRegistration): void;
  registerExit(identityId: string, endedAt: number): void;
}

/** What the execution service needs from the environment module (see `EnvironmentsService`). */
export interface EnvironmentResolverPort {
  /** Resolves the real environment for an action at spawn time; may throw (required, cycle). */
  resolveForAction(context: {
    actionId: string;
    projectId: string;
    workingDirectory: string;
    hostEnvironment: Readonly<Record<string, string>>;
    overrides?: Readonly<Record<string, string>>;
    /** Activates the workspace environment layer when the run is part of a workspace start. */
    workspaceId?: string;
  }): ResolvedEnvironment;
}

export type ExecutionEvent =
  | { type: 'state'; execution: ExecutionRecord }
  | { type: 'output'; executionId: string; entries: readonly LogEntry[] };

export interface ExecutionServiceDeps {
  projects: ProjectsRepository;
  executions: ExecutionsRepository;
  runner: ExecutionRunner;
  logStore: LogStore;
  scheduler: ExecutionScheduler;
  /** Optional durable registry of started processes (see `ProcessesService`). */
  processRegistry?: ProcessRegistry;
  /**
   * Host environment given to child processes: the lowest precedence layer, an allowlist of the
   * backend's own variables. Read at start time, never taken from a stored snapshot.
   */
  environment: () => Record<string, string>;
  /**
   * Resolves profile/project/action/run layers on top of the host environment. Without it the
   * host environment alone is used (actions behave as before environment profiles existed).
   */
  environments?: EnvironmentResolverPort;
  /** Receives state changes and output batches (the server forwards them to realtime). */
  publish?: (event: ExecutionEvent) => void;
  newId?: () => string;
  /**
   * Whether runs may use a pseudo-terminal (`tty`). Default true; the server turns it off with
   * `DWP_EXEC_TTY=off` (default on Windows). Off: a `tty` start or rerun throws `TtyUnavailableError`.
   */
  ttyEnabled?: boolean;
}

export interface StartActionOptions {
  mode?: JobMode;
  groupKey?: string;
  /** One-off environment values for this run (highest precedence). */
  envOverrides?: Record<string, string>;
  /** Set when the run is a workspace member start (enables the workspace environment layer). */
  workspaceId?: string;
  /** Run in a pseudo-terminal (docs/design/14 §2.3). Kept by reruns and retries. */
  tty?: boolean;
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

/** `tty` was requested while pseudo-terminal runs are switched off. */
export class TtyUnavailableError extends Error {
  constructor() {
    super('Running in a terminal (tty) is not available on this backend.');
    this.name = 'TtyUnavailableError';
  }
}

export type ExecutionInputErrorCode = 'NOT_INTERACTIVE' | 'NOT_RUNNING' | 'INVALID_INPUT';

/** Input or resize refused: the execution is not a running `tty` execution, or the input is bad. */
export class ExecutionInputError extends Error {
  readonly code: ExecutionInputErrorCode;

  constructor(code: ExecutionInputErrorCode, message: string) {
    super(message);
    this.name = 'ExecutionInputError';
    this.code = code;
  }
}

/** Largest `sendInput` payload in UTF-8 bytes (same as the realtime limit of 64 KiB). */
export const EXECUTION_MAX_INPUT_BYTES = 64 * 1024;
/** Size of the pseudo-terminal until the client resizes it. */
const TTY_DEFAULT_SIZE = { cols: 120, rows: 30 } as const;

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
  /**
   * Real environments of queued/running executions, in memory only: the database holds just the
   * masked snapshot. Fixed when the execution is created, so editing a profile afterwards cannot
   * change what a queued execution or one of its retries gets.
   */
  private readonly spawnEnvironments = new Map<string, Readonly<Record<string, string>>>();
  private closed = false;

  constructor(deps: ExecutionServiceDeps) {
    this.deps = deps;
  }

  /** Closes executions left non-terminal by a previous backend (their processes are not adopted). */
  recoverOnStartup(): number {
    return this.deps.executions.failInterruptedExecutions();
  }

  startAction(actionId: string, options: StartActionOptions = {}): ExecutionRecord {
    this.assertTtyAllowed(options.tty === true);
    const action = this.deps.projects.getAction(actionId);
    if (!action) throw new ActionNotFoundError(actionId);
    const resolved = this.resolveEnvironment(
      action,
      options.envOverrides,
      action.workingDirectory,
      options.workspaceId,
    );
    const command = buildCommand({
      executable: action.executable,
      args: action.args,
      workingDirectory: action.workingDirectory,
      env: resolved.env,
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
      env: resolved,
      timeoutMs: action.timeoutMs,
      maxAttempts: action.maxAttempts,
      mode: options.mode ?? 'concurrent',
      tty: options.tty === true,
      ...(options.groupKey === undefined ? {} : { groupKey: options.groupKey }),
    });
  }

  /**
   * Re-runs a finished execution with its original command; the original record (and its
   * environment snapshot) is untouched. The environment is resolved again now, from the action's
   * current profiles; if the action no longer exists only the host environment applies.
   */
  rerun(executionId: string): ExecutionRecord {
    const original = this.require(executionId);
    this.assertTtyAllowed(original.tty === true);
    const action = this.deps.projects.getAction(original.actionId);
    const resolved = action
      ? this.resolveEnvironment(action, undefined, original.command.cwd)
      : this.hostOnlyEnvironment();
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
      env: resolved,
      timeoutMs: original.timeoutMs,
      maxAttempts: original.maxAttempts,
      mode: plan.mode,
      tty: original.tty === true,
    });
  }

  /** Cancels a queued execution, or stops a running one (the whole process tree). */
  async cancel(executionId: string): Promise<ExecutionRecord> {
    const record = this.require(executionId);
    if (record.state === 'queued') {
      this.deps.scheduler.cancel(executionId);
      this.spawnEnvironments.delete(executionId);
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

  /**
   * Types `data` into a running `tty` execution. The text is never stored or logged here: only the
   * pseudo-terminal's own output (including an echo, if the program echoes) reaches the log.
   * Throws `ExecutionNotFoundError` or `ExecutionInputError`.
   */
  sendInput(executionId: string, data: string): void {
    this.requireInteractive(executionId);
    if (Buffer.byteLength(data, 'utf8') > EXECUTION_MAX_INPUT_BYTES) {
      throw new ExecutionInputError(
        'INVALID_INPUT',
        `Input is larger than ${EXECUTION_MAX_INPUT_BYTES} bytes.`,
      );
    }
    this.forwardInput(() => this.deps.runner.write(executionId, data));
  }

  /** Resizes the pseudo-terminal of a running `tty` execution (same errors as `sendInput`). */
  resizeTerminal(executionId: string, cols: number, rows: number): void {
    this.requireInteractive(executionId);
    this.forwardInput(() => this.deps.runner.resize(executionId, cols, rows));
  }

  /** Read-only snapshot of executions with a live process, with their identities. */
  activeProcesses(): ActiveProcessRef[] {
    const result: ActiveProcessRef[] = [];
    for (const { executionId, identity } of this.deps.runner.activeProcesses()) {
      const record = this.deps.executions.getExecution(executionId);
      if (!record) continue;
      result.push({
        executionId,
        projectId: record.projectId,
        actionId: record.actionId,
        attempt: record.attempt,
        identity,
      });
    }
    return result;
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

  /**
   * Streams the retained output text (stdout and stderr interleaved in arrival order) one file at
   * a time, so downloading a very large log never builds it in memory. Throws synchronously when
   * the execution does not exist.
   */
  streamLogText(executionId: string): AsyncIterable<string> {
    this.require(executionId);
    const logStore = this.deps.logStore;
    return (async function* () {
      for await (const entry of logStore.iterate(executionId)) yield entry.text;
    })();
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
    this.spawnEnvironments.clear();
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
    env: ResolvedEnvironment;
    timeoutMs: number | null;
    maxAttempts: number;
    mode: JobMode;
    tty: boolean;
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
      tty: input.tty,
      environment: { ...input.env.snapshot.values },
    });
    this.spawnEnvironments.set(id, input.env.env);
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
          env: this.spawnEnvironments.get(id) ?? this.deps.environment(),
          useShell: record.command.useShell,
          ...(record.tty ? { tty: { ...TTY_DEFAULT_SIZE } } : {}),
        } satisfies ProcessCommand,
        {
          executionId: id,
          logStore,
          ...(record.timeoutMs === null ? {} : { timeoutMs: record.timeoutMs }),
          onBatch: (entries) => this.deps.publish?.({ type: 'output', executionId: id, entries }),
        },
      );
      this.registerProcess(record, attempt, handle.processIdentity);
      scheduler.markRunning(id);
      this.emitState(executions.updateExecution(id, { state: 'running' }));
      if (run.stopRequested) void runner.stop(id);
      result = await handle.completion;
      this.unregisterProcess(handle.processIdentity.id, result.endedAt);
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

  private unregisterProcess(identityId: string, endedAt: number): void {
    try {
      this.deps.processRegistry?.registerExit(identityId, endedAt);
    } catch {
      // bookkeeping must not break an execution
    }
  }

  private registerProcess(
    record: ExecutionRecord,
    attempt: number,
    identity: ManagedProcessIdentity,
  ): void {
    try {
      this.deps.processRegistry?.registerStart({
        executionId: record.id,
        projectId: record.projectId,
        actionId: record.actionId,
        attempt,
        identity,
        command: {
          executable: record.command.executable,
          args: record.command.args,
          cwd: record.command.cwd,
        },
      });
    } catch {
      // bookkeeping must not break an execution
    }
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
    this.spawnEnvironments.delete(id);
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

  /** Host layer plus profile/project/action/run layers when an environment module is wired. */
  private resolveEnvironment(
    action: ActionRecord,
    envOverrides?: Record<string, string>,
    workingDirectory = action.workingDirectory,
    workspaceId?: string,
  ): ResolvedEnvironment {
    const host = this.deps.environment();
    if (!this.deps.environments) return this.hostOnlyEnvironment(host, envOverrides);
    return this.deps.environments.resolveForAction({
      actionId: action.id,
      projectId: action.projectId,
      workingDirectory,
      hostEnvironment: host,
      ...(envOverrides === undefined ? {} : { overrides: envOverrides }),
      ...(workspaceId === undefined ? {} : { workspaceId }),
    });
  }

  private hostOnlyEnvironment(
    host: Readonly<Record<string, string>> = this.deps.environment(),
    overrides?: Readonly<Record<string, string>>,
  ): ResolvedEnvironment {
    const layer = (kind: 'host' | 'run', values: Readonly<Record<string, string>>) => ({
      kind,
      variables: Object.entries(values).map(([key, value]) => ({
        key,
        value,
        secret: isSecretKeyName(key),
      })),
    });
    return resolveEnvironment([
      layer('host', host),
      ...(overrides === undefined ? [] : [layer('run', overrides)]),
    ]);
  }

  private emitState(execution: ExecutionRecord): void {
    this.deps.publish?.({ type: 'state', execution });
  }

  private assertTtyAllowed(tty: boolean): void {
    if (tty && this.deps.ttyEnabled === false) throw new TtyUnavailableError();
  }

  private requireInteractive(executionId: string): ExecutionRecord {
    const record = this.require(executionId);
    if (record.tty !== true) {
      throw new ExecutionInputError('NOT_INTERACTIVE', 'The execution did not run in a terminal.');
    }
    if (record.state !== 'running') {
      throw new ExecutionInputError('NOT_RUNNING', 'The execution is not running.');
    }
    return record;
  }

  private forwardInput(action: () => void): void {
    try {
      action();
    } catch (error) {
      if (error instanceof ProcessInputError) {
        throw new ExecutionInputError(error.code, error.message);
      }
      throw error;
    }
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
