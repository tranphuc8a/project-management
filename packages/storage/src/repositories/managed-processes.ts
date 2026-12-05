import type { DatabaseSync } from 'node:sqlite';

export type ManagedProcessState = 'running' | 'exited' | 'lost';

export interface ManagedProcessRecord {
  /** Identity id issued by the process driver. */
  id: string;
  executionId: string;
  projectId: string;
  actionId: string;
  attempt: number;
  pid: number;
  startTicks: number | null;
  startedAt: number;
  commandHash: string;
  command: { executable: string; args: string[]; cwd: string };
  state: ManagedProcessState;
  lostReason: string | null;
  endedAt: number | null;
}

export interface RegisterManagedProcessInput {
  id: string;
  executionId: string;
  projectId: string;
  actionId: string;
  attempt?: number;
  pid: number;
  startTicks?: number | null;
  startedAt: number;
  commandHash: string;
  command: { executable: string; args: string[]; cwd: string };
}

type Row = Record<string, unknown>;

function mapRecord(value: unknown): ManagedProcessRecord {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid managed process database row.');
  }
  const row = value as Row;
  const text = (key: string): string => {
    const field = row[key];
    if (typeof field !== 'string') throw new TypeError(`Managed process row: ${key} must be text.`);
    return field;
  };
  const integer = (key: string): number => {
    const field = row[key];
    if (typeof field !== 'number') {
      throw new TypeError(`Managed process row: ${key} must be a number.`);
    }
    return field;
  };
  const nullableInteger = (key: string): number | null => (row[key] === null ? null : integer(key));
  return {
    id: text('id'),
    executionId: text('execution_id'),
    projectId: text('project_id'),
    actionId: text('action_id'),
    attempt: integer('attempt'),
    pid: integer('pid'),
    startTicks: nullableInteger('start_ticks'),
    startedAt: integer('started_at'),
    commandHash: text('command_hash'),
    command: JSON.parse(text('command_json')) as ManagedProcessRecord['command'],
    state: text('state') as ManagedProcessState,
    lostReason: row.lost_reason === null ? null : text('lost_reason'),
    endedAt: nullableInteger('ended_at'),
  };
}

/** Durable record of the processes the portal started, so a restart can recognise them. */
export class ManagedProcessesRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  register(input: RegisterManagedProcessInput): ManagedProcessRecord {
    this.database
      .prepare(
        `INSERT INTO managed_processes (id, execution_id, project_id, action_id, attempt, pid,
           start_ticks, started_at, command_hash, command_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.executionId,
        input.projectId,
        input.actionId,
        input.attempt ?? 1,
        input.pid,
        input.startTicks ?? null,
        input.startedAt,
        input.commandHash,
        JSON.stringify(input.command),
      );
    return this.require(input.id);
  }

  get(id: string): ManagedProcessRecord | null {
    const row = this.database.prepare('SELECT * FROM managed_processes WHERE id = ?').get(id);
    return row === undefined ? null : mapRecord(row);
  }

  /** Processes recorded as running (oldest first). */
  listRunning(): ManagedProcessRecord[] {
    return this.database
      .prepare("SELECT * FROM managed_processes WHERE state = 'running' ORDER BY started_at, rowid")
      .all()
      .map(mapRecord);
  }

  /** Most recent lost processes first. */
  listLost(limit = 20): ManagedProcessRecord[] {
    return this.database
      .prepare(
        "SELECT * FROM managed_processes WHERE state = 'lost' ORDER BY ended_at DESC, rowid DESC LIMIT ?",
      )
      .all(limit)
      .map(mapRecord);
  }

  markExited(id: string, endedAt: number = Date.now()): boolean {
    return (
      this.database
        .prepare(
          "UPDATE managed_processes SET state = 'exited', ended_at = ? WHERE id = ? AND state = 'running'",
        )
        .run(endedAt, id).changes > 0
    );
  }

  markLost(id: string, reason: string, endedAt: number = Date.now()): boolean {
    return (
      this.database
        .prepare(
          "UPDATE managed_processes SET state = 'lost', lost_reason = ?, ended_at = ? WHERE id = ? AND state = 'running'",
        )
        .run(reason, endedAt, id).changes > 0
    );
  }

  /** Removes finished/lost records older than `olderThan`; running ones are never pruned. */
  prune(olderThan: number): number {
    return Number(
      this.database
        .prepare("DELETE FROM managed_processes WHERE state != 'running' AND ended_at < ?")
        .run(olderThan).changes,
    );
  }

  private require(id: string): ManagedProcessRecord {
    const record = this.get(id);
    if (!record) throw new Error(`Managed process not found: ${id}`);
    return record;
  }
}
