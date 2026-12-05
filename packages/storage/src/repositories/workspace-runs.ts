import type { DatabaseSync } from 'node:sqlite';

/**
 * Persistent history of workspace runs (`docs/design/15-workspace-dag.md`, 2.6). The run engine
 * keeps the live run in memory and saves it here in batches; this repository stores plain rows and
 * knows nothing about orchestration. No foreign keys point at members, executions or actions, so a
 * run stays readable after any of them is deleted; deleting the workspace deletes its runs.
 */

export type WorkspaceRunOperationValue = 'start' | 'stop';
export type WorkspaceRunStatusValue =
  'in_progress' | 'completed' | 'partial' | 'failed' | 'cancelled';

export interface WorkspaceRunRow {
  id: string;
  workspaceId: string;
  operation: WorkspaceRunOperationValue;
  status: WorkspaceRunStatusValue;
  /** Subset of the workspace the run was limited to; null = the whole workspace. */
  scope: unknown;
  /** Readiness / settle / timeout / concurrency / failure policy the run was started with. */
  options: unknown;
  /** Snapshot of members (policy, names, layers; never environment values) and edges. */
  graph: unknown;
  graphRevision: number;
  resumeOf: string | null;
  trigger: string;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface WorkspaceRunNodeRow {
  runId: string;
  memberId: string;
  state: string;
  attempt: number;
  maxAttempts: number;
  executionId: string | null;
  blockedBy: string[];
  reason: string | null;
  reasonCode: string | null;
  reasonParams: Record<string, string | number> | null;
  tolerated: boolean;
  overridden: boolean;
  nextRetryAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  updatedAt: number;
}

export interface WorkspaceRunAttemptRow {
  runId: string;
  memberId: string;
  attempt: number;
  executionId: string | null;
  state: string;
  exitCode: number | null;
  reasonCode: string | null;
  startedAt: number | null;
  endedAt: number | null;
}

export interface WorkspaceRunDetailRow {
  run: WorkspaceRunRow;
  nodes: WorkspaceRunNodeRow[];
  attempts: WorkspaceRunAttemptRow[];
}

export interface ListWorkspaceRunsOptions {
  operation?: WorkspaceRunOperationValue;
  status?: WorkspaceRunStatusValue;
  /** Default 50. */
  limit?: number;
  /** Only runs started strictly before this time (the cursor of the next page). */
  before?: number;
}

export interface WorkspaceRunRetention {
  /** Keep at most this many finished runs per workspace (the newest). */
  maxRuns: number;
  /** Drop finished runs that started before this time (epoch ms). */
  olderThan: number;
}

type Row = Record<string, unknown>;

function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toRun(row: Row): WorkspaceRunRow {
  return {
    id: String(row['id']),
    workspaceId: String(row['workspace_id']),
    operation: row['operation'] as WorkspaceRunOperationValue,
    status: row['status'] as WorkspaceRunStatusValue,
    scope: parseJson(row['scope_json']),
    options: parseJson(row['options_json']) ?? {},
    graph: parseJson(row['graph_json']),
    graphRevision: Number(row['graph_revision']),
    resumeOf: nullableString(row['resume_of']),
    trigger: String(row['trigger']),
    error: nullableString(row['error']),
    startedAt: Number(row['started_at']),
    finishedAt: nullableNumber(row['finished_at']),
  };
}

function toNode(row: Row): WorkspaceRunNodeRow {
  const params = parseJson(row['reason_params_json']);
  return {
    runId: String(row['run_id']),
    memberId: String(row['member_id']),
    state: String(row['state']),
    attempt: Number(row['attempt']),
    maxAttempts: Number(row['max_attempts']),
    executionId: nullableString(row['execution_id']),
    blockedBy: (parseJson(row['blocked_by_json']) as string[] | null) ?? [],
    reason: nullableString(row['reason']),
    reasonCode: nullableString(row['reason_code']),
    reasonParams: params as Record<string, string | number> | null,
    tolerated: Number(row['tolerated']) === 1,
    overridden: Number(row['overridden']) === 1,
    nextRetryAt: nullableNumber(row['next_retry_at']),
    startedAt: nullableNumber(row['started_at']),
    endedAt: nullableNumber(row['ended_at']),
    updatedAt: Number(row['updated_at']),
  };
}

function toAttempt(row: Row): WorkspaceRunAttemptRow {
  return {
    runId: String(row['run_id']),
    memberId: String(row['member_id']),
    attempt: Number(row['attempt']),
    executionId: nullableString(row['execution_id']),
    state: String(row['state']),
    exitCode: nullableNumber(row['exit_code']),
    reasonCode: nullableString(row['reason_code']),
    startedAt: nullableNumber(row['started_at']),
    endedAt: nullableNumber(row['ended_at']),
  };
}

export class WorkspaceRunsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  /**
   * Inserts or updates a run, the given nodes and attempts in ONE transaction. The engine passes
   * only what changed since the last save, so this stays cheap for a 200 node run.
   */
  save(
    run: WorkspaceRunRow,
    nodes: readonly WorkspaceRunNodeRow[],
    attempts: readonly WorkspaceRunAttemptRow[],
  ): void {
    this.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO workspace_runs
             (id, workspace_id, operation, status, scope_json, options_json, graph_json,
              graph_revision, resume_of, trigger, error, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             status = excluded.status, error = excluded.error, finished_at = excluded.finished_at`,
        )
        .run(
          run.id,
          run.workspaceId,
          run.operation,
          run.status,
          run.scope === null || run.scope === undefined ? null : JSON.stringify(run.scope),
          JSON.stringify(run.options ?? {}),
          JSON.stringify(run.graph ?? {}),
          run.graphRevision,
          run.resumeOf,
          run.trigger,
          run.error,
          run.startedAt,
          run.finishedAt,
        );
      const upsertNode = this.database.prepare(
        `INSERT INTO workspace_run_nodes
           (run_id, member_id, state, attempt, max_attempts, execution_id, blocked_by_json, reason,
            reason_code, reason_params_json, tolerated, overridden, next_retry_at, started_at,
            ended_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id, member_id) DO UPDATE SET
           state = excluded.state, attempt = excluded.attempt, max_attempts = excluded.max_attempts,
           execution_id = excluded.execution_id, blocked_by_json = excluded.blocked_by_json,
           reason = excluded.reason, reason_code = excluded.reason_code,
           reason_params_json = excluded.reason_params_json, tolerated = excluded.tolerated,
           overridden = excluded.overridden, next_retry_at = excluded.next_retry_at,
           started_at = excluded.started_at, ended_at = excluded.ended_at,
           updated_at = excluded.updated_at`,
      );
      for (const node of nodes) {
        upsertNode.run(
          node.runId,
          node.memberId,
          node.state,
          node.attempt,
          node.maxAttempts,
          node.executionId,
          JSON.stringify(node.blockedBy),
          node.reason,
          node.reasonCode,
          node.reasonParams === null ? null : JSON.stringify(node.reasonParams),
          node.tolerated ? 1 : 0,
          node.overridden ? 1 : 0,
          node.nextRetryAt,
          node.startedAt,
          node.endedAt,
          node.updatedAt,
        );
      }
      const upsertAttempt = this.database.prepare(
        `INSERT INTO workspace_run_attempts
           (run_id, member_id, attempt, execution_id, state, exit_code, reason_code, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id, member_id, attempt) DO UPDATE SET
           execution_id = excluded.execution_id, state = excluded.state,
           exit_code = excluded.exit_code, reason_code = excluded.reason_code,
           started_at = excluded.started_at, ended_at = excluded.ended_at`,
      );
      for (const attempt of attempts) {
        upsertAttempt.run(
          attempt.runId,
          attempt.memberId,
          attempt.attempt,
          attempt.executionId,
          attempt.state,
          attempt.exitCode,
          attempt.reasonCode,
          attempt.startedAt,
          attempt.endedAt,
        );
      }
    });
  }

  getRun(id: string): WorkspaceRunDetailRow | null {
    const row = this.database.prepare('SELECT * FROM workspace_runs WHERE id = ?').get(id);
    if (!row) return null;
    return {
      run: toRun(row as Row),
      nodes: this.listNodes(id),
      attempts: this.listAttempts(id),
    };
  }

  listNodes(runId: string): WorkspaceRunNodeRow[] {
    return this.database
      .prepare('SELECT * FROM workspace_run_nodes WHERE run_id = ? ORDER BY rowid')
      .all(runId)
      .map((row) => toNode(row as Row));
  }

  listAttempts(runId: string, memberId?: string): WorkspaceRunAttemptRow[] {
    const rows =
      memberId === undefined
        ? this.database
            .prepare(
              'SELECT * FROM workspace_run_attempts WHERE run_id = ? ORDER BY member_id, attempt',
            )
            .all(runId)
        : this.database
            .prepare(
              'SELECT * FROM workspace_run_attempts WHERE run_id = ? AND member_id = ? ORDER BY attempt',
            )
            .all(runId, memberId);
    return rows.map((row) => toAttempt(row as Row));
  }

  /** Run headers of a workspace, newest first. */
  listRuns(workspaceId: string, options: ListWorkspaceRunsOptions = {}): WorkspaceRunRow[] {
    const where = ['workspace_id = ?'];
    const values: Array<string | number> = [workspaceId];
    if (options.operation !== undefined) {
      where.push('operation = ?');
      values.push(options.operation);
    }
    if (options.status !== undefined) {
      where.push('status = ?');
      values.push(options.status);
    }
    if (options.before !== undefined) {
      where.push('started_at < ?');
      values.push(options.before);
    }
    values.push(Math.min(Math.max(options.limit ?? 50, 1), 200));
    return this.database
      .prepare(
        `SELECT * FROM workspace_runs WHERE ${where.join(' AND ')}
         ORDER BY started_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...values)
      .map((row) => toRun(row as Row));
  }

  /**
   * Closes the runs a previous backend process left `in_progress` (the backend died or was
   * restarted): the run becomes `failed` with `error = 'INTERRUPTED'`; nodes that were still
   * pending/queued/retrying become `skipped`, `starting` ones `failed`, `running` ones keep their
   * state. Every touched node carries `reasonCode: 'interrupted'`. Returns the closed run ids.
   */
  interruptActiveRuns(now: number): string[] {
    return this.transaction(() => {
      const ids = this.database
        .prepare("SELECT id FROM workspace_runs WHERE status = 'in_progress'")
        .all()
        .map((row) => String((row as Row)['id']));
      for (const id of ids) {
        this.database
          .prepare(
            `UPDATE workspace_run_nodes
             SET state = CASE state
                           WHEN 'starting' THEN 'failed'
                           WHEN 'running' THEN 'running'
                           ELSE 'skipped' END,
                 reason_code = 'interrupted', reason = 'The backend restarted during this run.',
                 reason_params_json = NULL, next_retry_at = NULL,
                 ended_at = CASE WHEN state = 'running' THEN ended_at ELSE ? END, updated_at = ?
             WHERE run_id = ? AND state IN ('pending', 'queued', 'retrying', 'starting', 'running')`,
          )
          .run(now, now, id);
        this.database
          .prepare(
            `UPDATE workspace_runs SET status = 'failed', error = 'INTERRUPTED', finished_at = ?
             WHERE id = ?`,
          )
          .run(now, id);
      }
      return ids;
    });
  }

  /**
   * Deletes finished runs beyond the retention (per workspace: more than `maxRuns` newest, or
   * older than `olderThan`). A run in progress is never deleted. Returns the number removed.
   */
  prune(workspaceId: string, retention: WorkspaceRunRetention): number {
    return this.database
      .prepare(
        `DELETE FROM workspace_runs
         WHERE workspace_id = ? AND status <> 'in_progress'
           AND (started_at < ? OR id NOT IN (
                  SELECT id FROM workspace_runs
                  WHERE workspace_id = ? AND status <> 'in_progress'
                  ORDER BY started_at DESC, rowid DESC LIMIT ?))`,
      )
      .run(workspaceId, retention.olderThan, workspaceId, retention.maxRuns).changes as number;
  }

  private transaction<T>(work: () => T): T {
    if (this.database.isTransaction) return work();
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.database.exec('ROLLBACK');
      } catch {
        // keep the original failure
      }
      throw error;
    }
  }
}
