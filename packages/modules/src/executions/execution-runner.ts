import { randomUUID } from 'node:crypto';
import {
  ProcessInputError,
  type ManagedProcessIdentity,
  type OutputStream,
  type ProcessCommand,
  type ProcessDriver,
} from '@dwp/host';
import type { LogEntry, LogStore } from './log-store';

export type ExecutionFinalState = 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export interface ExecutionResult {
  id: string;
  state: ExecutionFinalState;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface ExecutionStartOptions {
  /** Stop the whole process tree and report `timed_out` after this many milliseconds. */
  timeoutMs?: number;
  /** Called synchronously for every output entry. */
  onEntry?: (entry: LogEntry) => void;
  /** Called with output entries grouped by `batchIntervalMs` / `maxBatchEntries`. */
  onBatch?: (entries: readonly LogEntry[]) => void;
  /** Every chunk is appended here (with its stream) when given. */
  logStore?: LogStore;
  /** Defaults to a random UUID. Must be `[A-Za-z0-9_-]` when a log store is used. */
  executionId?: string;
}

export interface ExecutionHandle {
  id: string;
  processIdentity: ManagedProcessIdentity;
  completion: Promise<ExecutionResult>;
}

export interface ExecutionRunnerOptions {
  /** Grace between SIGTERM and SIGKILL of the process group. Default 300. */
  gracePeriodMs?: number;
  /** Maximum delay before buffered output is delivered to `onBatch`. Default 50. */
  batchIntervalMs?: number;
  /** Buffered entries that trigger an immediate batch. Default 100. */
  maxBatchEntries?: number;
}

interface ActiveExecution {
  identity: ManagedProcessIdentity;
  /** Started in a pseudo-terminal: accepts `write` / `resize`. */
  interactive: boolean;
  stopReason: 'cancelled' | 'timed_out' | undefined;
  exited: boolean;
  stopping: Promise<void> | undefined;
}

export class ExecutionRunner {
  private readonly active = new Map<string, ActiveExecution>();
  private readonly processes: ProcessDriver;
  private readonly gracePeriodMs: number;
  private readonly batchIntervalMs: number;
  private readonly maxBatchEntries: number;

  constructor(processes: ProcessDriver, options: ExecutionRunnerOptions = {}) {
    this.processes = processes;
    this.gracePeriodMs = options.gracePeriodMs ?? 300;
    this.batchIntervalMs = options.batchIntervalMs ?? 50;
    this.maxBatchEntries = options.maxBatchEntries ?? 100;
  }

  async start(
    command: ProcessCommand,
    options: ExecutionStartOptions = {},
  ): Promise<ExecutionHandle> {
    const { timeoutMs, onEntry, onBatch, logStore } = options;
    if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
      throw new RangeError('timeoutMs must be a positive number.');
    }
    const id = options.executionId ?? randomUUID();
    if (this.active.has(id)) {
      throw new Error(`Execution ${id} is already running.`);
    }

    let seq = 0;
    let buffer: LogEntry[] = [];
    let timer: NodeJS.Timeout | undefined;
    const deliver = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (buffer.length === 0) return;
      const batch = buffer;
      buffer = [];
      try {
        onBatch?.(batch);
      } catch {
        // a failing consumer must not break the execution
      }
    };
    const record = (chunk: string, stream: OutputStream = 'stdout') => {
      let entry: LogEntry;
      if (logStore) {
        entry = logStore.append(id, stream, chunk);
      } else {
        seq += 1;
        entry = { seq, at: new Date().toISOString(), stream, text: chunk };
      }
      try {
        onEntry?.(entry);
      } catch {
        // see above
      }
      if (!onBatch) return;
      buffer.push(entry);
      if (buffer.length >= this.maxBatchEntries) {
        deliver();
      } else {
        timer ??= setTimeout(deliver, this.batchIntervalMs);
      }
    };

    const startedAt = Date.now();
    const identity = await this.processes.start(command, record);
    const execution: ActiveExecution = {
      identity,
      interactive: command.tty !== undefined,
      stopReason: undefined,
      exited: false,
      stopping: undefined,
    };
    this.active.set(id, execution);

    let timeoutTimer: NodeJS.Timeout | undefined;
    if (timeoutMs !== undefined) {
      timeoutTimer = setTimeout(() => {
        void this.requestStop(execution, 'timed_out');
      }, timeoutMs);
    }

    const completion = this.processes.waitForExit(identity).then(async (exit) => {
      execution.exited = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      this.active.delete(id);
      await execution.stopping?.catch(() => undefined);
      deliver();
      if (logStore) {
        await logStore.flush().catch(() => undefined);
      }
      const endedAt = Date.now();
      const state: ExecutionFinalState =
        execution.stopReason ?? (exit.exitCode === 0 ? 'succeeded' : 'failed');
      return {
        id,
        state,
        exitCode: exit.exitCode,
        signal: exit.signal,
        startedAt,
        endedAt,
        durationMs: endedAt - startedAt,
      } satisfies ExecutionResult;
    });
    return { id, processIdentity: identity, completion };
  }

  /** Read-only snapshot of the executions whose process is alive right now. */
  activeProcesses(): ReadonlyArray<{ executionId: string; identity: ManagedProcessIdentity }> {
    return [...this.active.entries()]
      .filter(([, execution]) => !execution.exited)
      .map(([executionId, execution]) => ({ executionId, identity: execution.identity }));
  }

  /**
   * Types `data` into a running pseudo-terminal execution. Throws `ProcessInputError`:
   * `NOT_RUNNING` (unknown or finished), `NOT_INTERACTIVE` (pipe execution / driver without stdin).
   * The data is never recorded or logged here.
   */
  write(id: string, data: string): void {
    const execution = this.requireInteractive(id);
    if (!this.processes.write) {
      throw new ProcessInputError('NOT_INTERACTIVE', 'The process driver has no stdin.');
    }
    this.processes.write(execution.identity, data);
  }

  /** Resizes the pseudo-terminal of a running execution (same errors as `write`). */
  resize(id: string, cols: number, rows: number): void {
    const execution = this.requireInteractive(id);
    if (!this.processes.resize) {
      throw new ProcessInputError('NOT_INTERACTIVE', 'The process driver has no terminal.');
    }
    this.processes.resize(execution.identity, cols, rows);
  }

  private requireInteractive(id: string): ActiveExecution {
    const execution = this.active.get(id);
    if (!execution || execution.exited) {
      throw new ProcessInputError('NOT_RUNNING', 'The execution is not running.');
    }
    if (!execution.interactive) {
      throw new ProcessInputError('NOT_INTERACTIVE', 'The execution did not run in a terminal.');
    }
    return execution;
  }

  /**
   * Cancels a running execution (whole process tree). Resolves true when this
   * call (or an earlier one) stopped it, false when it is unknown or finished.
   * Repeated calls are safe.
   */
  async stop(id: string): Promise<boolean> {
    const execution = this.active.get(id);
    if (!execution || execution.exited) return false;
    await this.requestStop(execution, 'cancelled');
    return true;
  }

  private requestStop(
    execution: ActiveExecution,
    reason: 'cancelled' | 'timed_out',
  ): Promise<void> {
    if (execution.exited) return Promise.resolve();
    execution.stopReason ??= reason;
    execution.stopping ??= this.processes
      .stop(execution.identity, this.gracePeriodMs)
      .catch((error: unknown) => {
        if (!execution.exited) throw error;
      });
    return execution.stopping;
  }
}
