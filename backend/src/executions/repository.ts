import type { DatabaseSync } from "node:sqlite";
import { EXECUTION_STATES } from "../config/migrations.js";

export type ExecutionState = (typeof EXECUTION_STATES)[number];
export type OutputStream = "stdout" | "stderr";

export const ACTIVE_STATES: readonly ExecutionState[] = ["pending", "queued", "starting", "running"];

export function isTerminalState(state: ExecutionState): boolean {
  return !ACTIVE_STATES.includes(state);
}

export interface Execution {
  id: number;
  actionId: number;
  parentExecutionId: number | null;
  retryOfExecutionId: number | null;
  attemptNumber: number;
  state: ExecutionState;
  /** The live process while the execution is active; null once it ends. */
  pid: number | null;
  /** This execution's own process, kept after it ends: with `processStartedAt` it identifies the process. */
  processPid: number | null;
  /** When that process was spawned (wall clock). */
  processStartedAt: string | null;
  exitCode: number | null;
  queuedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  cancelRequested: boolean;
}

/** An ended execution whose process tree may have left something running (data-model.md). */
export interface OrphanCandidate {
  executionId: number;
  processPid: number;
  processStartedAt: string;
  endedAt: string | null;
  actionId: number;
  actionName: string;
  projectId: number;
  projectName: string;
}

export interface ExecutionSummary extends Execution {
  actionName: string;
  projectId: number;
  projectName: string;
  /** The action's current setting — re-running needs the same confirmation as running (FR-021). */
  requiresConfirmation: boolean;
}

export interface OutputLine {
  seq: number;
  stream: OutputStream;
  text: string;
  createdAt: string;
}

export type ExecutionPatch = Partial<
  Pick<
    Execution,
    "state" | "pid" | "processPid" | "processStartedAt" | "exitCode" | "startedAt" | "endedAt" | "cancelRequested"
  > & { orphanCheck: boolean }
>;

export class NotFoundError extends Error {}

const PATCH_COLUMNS: Record<keyof ExecutionPatch, string> = {
  state: "state",
  pid: "pid",
  processPid: "process_pid",
  processStartedAt: "process_started_at",
  orphanCheck: "orphan_check",
  exitCode: "exit_code",
  startedAt: "started_at",
  endedAt: "ended_at",
  cancelRequested: "cancel_requested",
};

interface Row {
  id: number;
  action_id: number;
  parent_execution_id: number | null;
  retry_of_execution_id: number | null;
  attempt_number: number;
  state: ExecutionState;
  pid: number | null;
  process_pid: number | null;
  process_started_at: string | null;
  exit_code: number | null;
  queued_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  cancel_requested: number;
}

export const DEFAULT_OUTPUT_LINE_CAP = 5_000;

export class ExecutionRepository {
  private readonly nextSeq = new Map<number, number>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly outputLineCap = DEFAULT_OUTPUT_LINE_CAP,
  ) {}

  create(input: {
    actionId: number;
    parentExecutionId?: number | null;
    retryOfExecutionId?: number | null;
    attemptNumber?: number;
  }): Execution {
    const result = this.db
      .prepare(
        `INSERT INTO executions (action_id, parent_execution_id, retry_of_execution_id, attempt_number, state, queued_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        input.actionId,
        input.parentExecutionId ?? null,
        input.retryOfExecutionId ?? null,
        input.attemptNumber ?? 1,
        new Date().toISOString(),
      );
    return this.get(Number(result.lastInsertRowid));
  }

  get(id: number): Execution {
    const execution = this.find(id);
    if (!execution) throw new NotFoundError(`Execution ${id} not found`);
    return execution;
  }

  find(id: number): Execution | null {
    const row = this.db.prepare("SELECT * FROM executions WHERE id = ?").get(id) as Row | undefined;
    return row ? hydrate(row) : null;
  }

  update(id: number, patch: ExecutionPatch): Execution {
    const keys = Object.keys(patch) as Array<keyof ExecutionPatch>;
    if (keys.length > 0) {
      // Only the keys actually present become named parameters — node:sqlite
      // rejects named parameters a statement does not use.
      const assignments = keys.map((key) => `${PATCH_COLUMNS[key]} = @${key}`).join(", ");
      const params: Record<string, string | number | null> = { id };
      for (const key of keys) {
        const value = patch[key];
        params[key] = typeof value === "boolean" ? (value ? 1 : 0) : (value ?? null);
      }
      this.db.prepare(`UPDATE executions SET ${assignments} WHERE id = @id`).run(params);
    }
    return this.get(id);
  }

  listByAction(actionId: number, limit = 100): Execution[] {
    const rows = this.db
      .prepare("SELECT * FROM executions WHERE action_id = ? ORDER BY id DESC LIMIT ?")
      .all(actionId, limit) as unknown as Row[];
    return rows.map(hydrate);
  }

  listRecent(limit = 50): ExecutionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT e.*, a.name AS action_name, a.requires_confirmation AS requires_confirmation,
                p.id AS project_id, p.name AS project_name
         FROM executions e
         JOIN actions a ON a.id = e.action_id
         JOIN projects p ON p.id = a.project_id
         ORDER BY e.id DESC LIMIT ?`,
      )
      .all(limit) as unknown as Array<
      Row & { action_name: string; requires_confirmation: number; project_id: number; project_name: string }
    >;
    return rows.map((row) => ({
      ...hydrate(row),
      actionName: row.action_name,
      projectId: row.project_id,
      projectName: row.project_name,
      requiresConfirmation: Boolean(row.requires_confirmation),
    }));
  }

  findActiveForAction(actionId: number): Execution | null {
    const row = this.db
      .prepare(
        `SELECT * FROM executions WHERE action_id = ? AND state IN (${ACTIVE_STATES.map(() => "?").join(",")})
         ORDER BY id DESC LIMIT 1`,
      )
      .get(actionId, ...ACTIVE_STATES) as Row | undefined;
    return row ? hydrate(row) : null;
  }

  hasActiveForProject(projectId: number): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM executions e JOIN actions a ON a.id = e.action_id
         WHERE a.project_id = ? AND e.state IN (${ACTIVE_STATES.map(() => "?").join(",")}) LIMIT 1`,
      )
      .get(projectId, ...ACTIVE_STATES);
    return row !== undefined;
  }

  listActive(): Execution[] {
    const rows = this.db
      .prepare(`SELECT * FROM executions WHERE state IN (${ACTIVE_STATES.map(() => "?").join(",")}) ORDER BY id`)
      .all(...ACTIVE_STATES) as unknown as Row[];
    return rows.map(hydrate);
  }

  /** Ended executions not yet confirmed to have left nothing running, newest first. */
  listOrphanCandidates(): OrphanCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT e.id, e.process_pid, e.process_started_at, e.ended_at,
                a.id AS action_id, a.name AS action_name, p.id AS project_id, p.name AS project_name
         FROM executions e
         JOIN actions a ON a.id = e.action_id
         JOIN projects p ON p.id = a.project_id
         WHERE e.orphan_check = 1 AND e.process_pid IS NOT NULL AND e.process_started_at IS NOT NULL
         ORDER BY e.id DESC`,
      )
      .all() as unknown as Array<{
      id: number;
      process_pid: number;
      process_started_at: string;
      ended_at: string | null;
      action_id: number;
      action_name: string;
      project_id: number;
      project_name: string;
    }>;
    return rows.map((row) => ({
      executionId: row.id,
      processPid: row.process_pid,
      processStartedAt: row.process_started_at,
      endedAt: row.ended_at,
      actionId: row.action_id,
      actionName: row.action_name,
      projectId: row.project_id,
      projectName: row.project_name,
    }));
  }

  clearOrphanCheck(executionIds: number[]): void {
    if (executionIds.length === 0) return;
    this.db
      .prepare(`UPDATE executions SET orphan_check = 0 WHERE id IN (${executionIds.map(() => "?").join(",")})`)
      .run(...executionIds);
  }

  /**
   * Appends one whole line and trims the oldest lines past the cap. `seq` is
   * contiguous per execution, so "older than cap" is exactly `seq <= newSeq - cap`
   * — trimming never splits a line (research.md "line-capped ring buffer").
   */
  appendOutput(executionId: number, stream: OutputStream, text: string): OutputLine {
    const seq = this.allocateSeq(executionId);
    const createdAt = new Date().toISOString();
    this.db
      .prepare("INSERT INTO execution_output (execution_id, seq, stream, text, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(executionId, seq, stream, text, createdAt);
    if (seq > this.outputLineCap) {
      this.db
        .prepare("DELETE FROM execution_output WHERE execution_id = ? AND seq <= ?")
        .run(executionId, seq - this.outputLineCap);
    }
    return { seq, stream, text, createdAt };
  }

  getOutput(executionId: number): { lines: OutputLine[]; truncated: boolean } {
    const lines = this.db
      .prepare(
        "SELECT seq, stream, text, created_at AS createdAt FROM execution_output WHERE execution_id = ? ORDER BY seq",
      )
      .all(executionId) as unknown as OutputLine[];
    return { lines, truncated: lines.length > 0 && lines[0].seq > 1 };
  }

  private allocateSeq(executionId: number): number {
    let next = this.nextSeq.get(executionId);
    if (next === undefined) {
      const row = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM execution_output WHERE execution_id = ?")
        .get(executionId) as { maxSeq: number };
      next = row.maxSeq + 1;
    }
    this.nextSeq.set(executionId, next + 1);
    return next;
  }

  /** Drops the seq cache for an execution that will produce no more output. */
  forgetSeq(executionId: number): void {
    this.nextSeq.delete(executionId);
  }
}

function hydrate(row: Row): Execution {
  return {
    id: row.id,
    actionId: row.action_id,
    parentExecutionId: row.parent_execution_id,
    retryOfExecutionId: row.retry_of_execution_id,
    attemptNumber: row.attempt_number,
    state: row.state,
    pid: row.pid,
    processPid: row.process_pid,
    processStartedAt: row.process_started_at,
    exitCode: row.exit_code,
    queuedAt: row.queued_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    cancelRequested: Boolean(row.cancel_requested),
  };
}
