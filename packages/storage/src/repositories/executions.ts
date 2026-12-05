import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type ExecutionStateValue =
  | 'pending'
  | 'queued'
  | 'starting'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

const TERMINAL_STATES: readonly ExecutionStateValue[] = [
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
];

export interface ExecutionCommandSnapshot {
  executable: string;
  args: string[];
  cwd: string;
  useShell: boolean;
}

export interface ExecutionRecord {
  id: string;
  projectId: string;
  actionId: string;
  actionName: string;
  rerunOf: string | null;
  state: ExecutionStateValue;
  attempt: number;
  maxAttempts: number;
  exitCode: number | null;
  signal: string | null;
  timeoutMs: number | null;
  command: ExecutionCommandSnapshot;
  /**
   * Runs in a pseudo-terminal; kept by reruns and retries, never re-adopted after a restart.
   * Always set by the repository; optional in the type only so older literals keep compiling
   * (absent = false).
   */
  tty?: boolean;
  /** Masked environment snapshot; secret values are never stored. */
  environment: Record<string, string>;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
}

export interface CreateExecutionInput {
  id?: string;
  projectId: string;
  actionId: string;
  actionName: string;
  rerunOf?: string | null;
  state?: ExecutionStateValue;
  maxAttempts?: number;
  timeoutMs?: number | null;
  command: ExecutionCommandSnapshot;
  tty?: boolean;
  environment?: Record<string, string>;
  queuedAt?: number;
}

export interface ExecutionUpdate {
  state?: ExecutionStateValue;
  attempt?: number;
  exitCode?: number | null;
  signal?: string | null;
  startedAt?: number | null;
  endedAt?: number | null;
  durationMs?: number | null;
}

export interface ExecutionAttemptRecord {
  executionId: string;
  attempt: number;
  state: ExecutionStateValue;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface ExecutionListOptions {
  projectId?: string;
  actionId?: string;
  state?: ExecutionStateValue;
  limit?: number;
  offset?: number;
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid execution database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new TypeError(`Execution row: ${key} must be a string.`);
  return value;
}

function nullableText(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  return text(row, key);
}

function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Execution row: ${key} must be a number.`);
  }
  return value;
}

function nullableInteger(row: Row, key: string): number | null {
  return row[key] === null ? null : integer(row, key);
}

function mapExecution(value: unknown): ExecutionRecord {
  const row = asRow(value);
  return {
    id: text(row, 'id'),
    projectId: text(row, 'project_id'),
    actionId: text(row, 'action_id'),
    actionName: text(row, 'action_name'),
    rerunOf: nullableText(row, 'rerun_of'),
    state: text(row, 'state') as ExecutionStateValue,
    attempt: integer(row, 'attempt'),
    maxAttempts: integer(row, 'max_attempts'),
    exitCode: nullableInteger(row, 'exit_code'),
    signal: nullableText(row, 'signal'),
    timeoutMs: nullableInteger(row, 'timeout_ms'),
    command: JSON.parse(text(row, 'command_json')) as ExecutionCommandSnapshot,
    tty: integer(row, 'tty') === 1,
    environment: JSON.parse(text(row, 'env_snapshot_json')) as Record<string, string>,
    queuedAt: integer(row, 'queued_at'),
    startedAt: nullableInteger(row, 'started_at'),
    endedAt: nullableInteger(row, 'ended_at'),
    durationMs: nullableInteger(row, 'duration_ms'),
  };
}

function mapAttempt(value: unknown): ExecutionAttemptRecord {
  const row = asRow(value);
  return {
    executionId: text(row, 'execution_id'),
    attempt: integer(row, 'attempt'),
    state: text(row, 'state') as ExecutionStateValue,
    exitCode: nullableInteger(row, 'exit_code'),
    signal: nullableText(row, 'signal'),
    startedAt: integer(row, 'started_at'),
    endedAt: nullableInteger(row, 'ended_at'),
  };
}

export class ExecutionsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  createExecution(input: CreateExecutionInput): ExecutionRecord {
    const id = input.id ?? randomUUID();
    this.database
      .prepare(
        `INSERT INTO executions (id, project_id, action_id, action_name, rerun_of, state,
           max_attempts, timeout_ms, command_json, env_snapshot_json, queued_at, tty)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.actionId,
        input.actionName,
        input.rerunOf ?? null,
        input.state ?? 'queued',
        input.maxAttempts ?? 1,
        input.timeoutMs ?? null,
        JSON.stringify(input.command),
        JSON.stringify(input.environment ?? {}),
        input.queuedAt ?? Date.now(),
        input.tty === true ? 1 : 0,
      );
    return this.requireExecution(id);
  }

  getExecution(id: string): ExecutionRecord | null {
    const row = this.database.prepare('SELECT * FROM executions WHERE id = ?').get(id);
    return row === undefined ? null : mapExecution(row);
  }

  listExecutions(options: ExecutionListOptions = {}): ExecutionRecord[] {
    const conditions: string[] = [];
    const parameters: (string | number)[] = [];
    if (options.projectId !== undefined) {
      conditions.push('project_id = ?');
      parameters.push(options.projectId);
    }
    if (options.actionId !== undefined) {
      conditions.push('action_id = ?');
      parameters.push(options.actionId);
    }
    if (options.state !== undefined) {
      conditions.push('state = ?');
      parameters.push(options.state);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.database
      .prepare(
        `SELECT * FROM executions ${where} ORDER BY queued_at DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...parameters, options.limit ?? 50, options.offset ?? 0);
    return rows.map(mapExecution);
  }

  updateExecution(id: string, update: ExecutionUpdate): ExecutionRecord {
    const columns: string[] = [];
    const parameters: (string | number | null)[] = [];
    const set = (column: string, value: string | number | null | undefined) => {
      if (value !== undefined) {
        columns.push(`${column} = ?`);
        parameters.push(value);
      }
    };
    set('state', update.state);
    set('attempt', update.attempt);
    set('exit_code', update.exitCode);
    set('signal', update.signal);
    set('started_at', update.startedAt);
    set('ended_at', update.endedAt);
    set('duration_ms', update.durationMs);
    if (columns.length > 0) {
      const result = this.database
        .prepare(`UPDATE executions SET ${columns.join(', ')} WHERE id = ?`)
        .run(...parameters, id);
      if (result.changes === 0) throw new Error(`Execution not found: ${id}`);
    }
    return this.requireExecution(id);
  }

  /** Appends an attempt; earlier attempts are never overwritten. */
  recordAttempt(attempt: ExecutionAttemptRecord): void {
    this.database
      .prepare(
        `INSERT INTO execution_attempts (execution_id, attempt, state, exit_code, signal, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attempt.executionId,
        attempt.attempt,
        attempt.state,
        attempt.exitCode,
        attempt.signal,
        attempt.startedAt,
        attempt.endedAt,
      );
  }

  listAttempts(executionId: string): ExecutionAttemptRecord[] {
    return this.database
      .prepare('SELECT * FROM execution_attempts WHERE execution_id = ? ORDER BY attempt ASC')
      .all(executionId)
      .map(mapAttempt);
  }

  /**
   * Called at backend start: processes of a previous backend are not re-adopted in this slice,
   * so any non-terminal execution is closed as failed with an explicit INTERRUPTED signal.
   */
  failInterruptedExecutions(now: number = Date.now()): number {
    const placeholders = TERMINAL_STATES.map(() => '?').join(', ');
    const result = this.database
      .prepare(
        `UPDATE executions SET state = 'failed', signal = 'INTERRUPTED', ended_at = ?
         WHERE state NOT IN (${placeholders})`,
      )
      .run(now, ...TERMINAL_STATES);
    return Number(result.changes);
  }

  deleteExecution(id: string): boolean {
    return this.database.prepare('DELETE FROM executions WHERE id = ?').run(id).changes > 0;
  }

  private requireExecution(id: string): ExecutionRecord {
    const execution = this.getExecution(id);
    if (!execution) throw new Error(`Execution not found: ${id}`);
    return execution;
  }
}
