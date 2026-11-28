import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type WorkflowRunState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type WorkflowNodeRunState =
  'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled' | 'timed_out';

export class WorkflowNotFoundError extends Error {
  readonly workflowId: string;

  constructor(workflowId: string) {
    super(`Workflow not found: ${workflowId}`);
    this.name = 'WorkflowNotFoundError';
    this.workflowId = workflowId;
  }
}

export class WorkflowRunNotFoundError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Workflow run not found: ${runId}`);
    this.name = 'WorkflowRunNotFoundError';
    this.runId = runId;
  }
}

export class WorkflowNameConflictError extends Error {
  constructor(name: string) {
    super(`A workflow named "${name}" already exists.`);
    this.name = 'WorkflowNameConflictError';
  }
}

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  projectId: string | null;
  isTemplate: boolean;
  /** The validated graph (validation lives in the core package; storage keeps JSON). */
  definition: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface CreateWorkflowInput {
  id?: string;
  name: string;
  description?: string;
  projectId?: string | null;
  isTemplate?: boolean;
  definition: unknown;
  now?: number;
}

export interface UpdateWorkflowInput {
  name?: string;
  description?: string;
  projectId?: string | null;
  isTemplate?: boolean;
  definition?: unknown;
  now?: number;
}

export interface WorkflowListOptions {
  templates?: boolean;
  projectId?: string;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  projectId: string | null;
  /** Snapshot of the definition that was executed. */
  definition: unknown;
  trigger: string;
  state: WorkflowRunState;
  error: string | null;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
}

export interface CreateWorkflowRunInput {
  id?: string;
  workflow: Pick<WorkflowRecord, 'id' | 'name' | 'projectId' | 'definition'>;
  nodeIds: readonly string[];
  trigger?: string;
  now?: number;
}

export interface UpdateWorkflowRunInput {
  state?: WorkflowRunState;
  error?: string | null;
  startedAt?: number | null;
  endedAt?: number | null;
}

export interface WorkflowRunListOptions {
  workflowId?: string;
  state?: WorkflowRunState;
  limit?: number;
  offset?: number;
}

export interface WorkflowNodeRunRecord {
  runId: string;
  nodeId: string;
  state: WorkflowNodeRunState;
  attempts: number;
  exitCode: number | null;
  executionId: string | null;
  output: string;
  error: string | null;
  reason: string | null;
  startedAt: number | null;
  endedAt: number | null;
}

export type UpdateWorkflowNodeRunInput = Partial<Omit<WorkflowNodeRunRecord, 'runId' | 'nodeId'>>;

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) throw new TypeError('Expected a database row.');
  return value as Row;
}

const text = (row: Row, key: string): string => {
  const value = row[key];
  if (typeof value !== 'string') throw new TypeError(`Workflow row: ${key} must be text.`);
  return value;
};
const optionalText = (row: Row, key: string): string | null =>
  row[key] === null || row[key] === undefined ? null : text(row, key);
const integer = (row: Row, key: string): number => {
  const value = row[key];
  if (typeof value !== 'number') throw new TypeError(`Workflow row: ${key} must be a number.`);
  return value;
};
const optionalInteger = (row: Row, key: string): number | null =>
  row[key] === null || row[key] === undefined ? null : integer(row, key);
const json = (row: Row, key: string): unknown => JSON.parse(text(row, key)) as unknown;

function mapWorkflow(value: unknown): WorkflowRecord {
  const row = asRow(value);
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    description: text(row, 'description'),
    projectId: optionalText(row, 'project_id'),
    isTemplate: integer(row, 'is_template') === 1,
    definition: json(row, 'definition_json'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function mapRun(value: unknown): WorkflowRunRecord {
  const row = asRow(value);
  return {
    id: text(row, 'id'),
    workflowId: text(row, 'workflow_id'),
    workflowName: text(row, 'workflow_name'),
    projectId: optionalText(row, 'project_id'),
    definition: json(row, 'definition_json'),
    trigger: text(row, 'trigger'),
    state: text(row, 'state') as WorkflowRunState,
    error: optionalText(row, 'error'),
    queuedAt: integer(row, 'queued_at'),
    startedAt: optionalInteger(row, 'started_at'),
    endedAt: optionalInteger(row, 'ended_at'),
  };
}

function mapNodeRun(value: unknown): WorkflowNodeRunRecord {
  const row = asRow(value);
  return {
    runId: text(row, 'run_id'),
    nodeId: text(row, 'node_id'),
    state: text(row, 'state') as WorkflowNodeRunState,
    attempts: integer(row, 'attempts'),
    exitCode: optionalInteger(row, 'exit_code'),
    executionId: optionalText(row, 'execution_id'),
    output: text(row, 'output'),
    error: optionalText(row, 'error'),
    reason: optionalText(row, 'reason'),
    startedAt: optionalInteger(row, 'started_at'),
    endedAt: optionalInteger(row, 'ended_at'),
  };
}

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && /UNIQUE constraint failed/i.test(error.message);

export class WorkflowsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  // ---- definitions ----------------------------------------------------------------------

  createWorkflow(input: CreateWorkflowInput): WorkflowRecord {
    const id = input.id ?? randomUUID();
    const now = input.now ?? Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO workflows
             (id, name, description, project_id, is_template, definition_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name,
          input.description ?? '',
          input.projectId ?? null,
          input.isTemplate === true ? 1 : 0,
          JSON.stringify(input.definition),
          now,
          now,
        );
    } catch (error) {
      if (isUniqueViolation(error)) throw new WorkflowNameConflictError(input.name);
      throw error;
    }
    return this.requireWorkflow(id);
  }

  getWorkflow(id: string): WorkflowRecord | null {
    const row = this.database.prepare('SELECT * FROM workflows WHERE id = ?').get(id);
    return row === undefined ? null : mapWorkflow(row);
  }

  listWorkflows(options: WorkflowListOptions = {}): WorkflowRecord[] {
    const conditions: string[] = [];
    const parameters: (string | number)[] = [];
    if (options.templates !== undefined) {
      conditions.push('is_template = ?');
      parameters.push(options.templates ? 1 : 0);
    }
    if (options.projectId !== undefined) {
      conditions.push('project_id = ?');
      parameters.push(options.projectId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.database
      .prepare(`SELECT * FROM workflows ${where} ORDER BY name COLLATE NOCASE, id`)
      .all(...parameters)
      .map(mapWorkflow);
  }

  updateWorkflow(id: string, update: UpdateWorkflowInput): WorkflowRecord {
    const current = this.requireWorkflow(id);
    try {
      this.database
        .prepare(
          `UPDATE workflows
              SET name = ?, description = ?, project_id = ?, is_template = ?,
                  definition_json = ?, updated_at = ?
            WHERE id = ?`,
        )
        .run(
          update.name ?? current.name,
          update.description ?? current.description,
          update.projectId === undefined ? current.projectId : update.projectId,
          (update.isTemplate ?? current.isTemplate) ? 1 : 0,
          JSON.stringify(update.definition === undefined ? current.definition : update.definition),
          update.now ?? Date.now(),
          id,
        );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new WorkflowNameConflictError(update.name ?? current.name);
      }
      throw error;
    }
    return this.requireWorkflow(id);
  }

  /** Deletes the definition only; its runs stay. Returns whether a workflow was removed. */
  deleteWorkflow(id: string): boolean {
    return this.database.prepare('DELETE FROM workflows WHERE id = ?').run(id).changes > 0;
  }

  // ---- runs -----------------------------------------------------------------------------

  /** Creates a queued run with one pending node run per node. */
  createRun(input: CreateWorkflowRunInput): WorkflowRunRecord {
    const id = input.id ?? randomUUID();
    const now = input.now ?? Date.now();
    this.database.exec('BEGIN');
    try {
      this.database
        .prepare(
          `INSERT INTO workflow_runs
             (id, workflow_id, workflow_name, project_id, definition_json, trigger, state, queued_at)
           VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)`,
        )
        .run(
          id,
          input.workflow.id,
          input.workflow.name,
          input.workflow.projectId,
          JSON.stringify(input.workflow.definition),
          input.trigger ?? 'manual',
          now,
        );
      const insertNode = this.database.prepare(
        `INSERT INTO workflow_node_runs (run_id, node_id, state) VALUES (?, ?, 'pending')`,
      );
      for (const nodeId of input.nodeIds) insertNode.run(id, nodeId);
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    return this.requireRun(id);
  }

  getRun(id: string): WorkflowRunRecord | null {
    const row = this.database.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id);
    return row === undefined ? null : mapRun(row);
  }

  listRuns(options: WorkflowRunListOptions = {}): WorkflowRunRecord[] {
    const conditions: string[] = [];
    const parameters: (string | number)[] = [];
    if (options.workflowId !== undefined) {
      conditions.push('workflow_id = ?');
      parameters.push(options.workflowId);
    }
    if (options.state !== undefined) {
      conditions.push('state = ?');
      parameters.push(options.state);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.database
      .prepare(
        `SELECT * FROM workflow_runs ${where}
          ORDER BY queued_at DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...parameters, options.limit ?? 50, options.offset ?? 0)
      .map(mapRun);
  }

  updateRun(id: string, update: UpdateWorkflowRunInput): WorkflowRunRecord {
    const current = this.requireRun(id);
    this.database
      .prepare(
        `UPDATE workflow_runs SET state = ?, error = ?, started_at = ?, ended_at = ? WHERE id = ?`,
      )
      .run(
        update.state ?? current.state,
        update.error === undefined ? current.error : update.error,
        update.startedAt === undefined ? current.startedAt : update.startedAt,
        update.endedAt === undefined ? current.endedAt : update.endedAt,
        id,
      );
    return this.requireRun(id);
  }

  /** Removes one run (its node runs go with it). */
  deleteRun(id: string): boolean {
    return this.database.prepare('DELETE FROM workflow_runs WHERE id = ?').run(id).changes > 0;
  }

  // ---- node runs ------------------------------------------------------------------------

  listNodeRuns(runId: string): WorkflowNodeRunRecord[] {
    return this.database
      .prepare('SELECT * FROM workflow_node_runs WHERE run_id = ? ORDER BY rowid')
      .all(runId)
      .map(mapNodeRun);
  }

  getNodeRun(runId: string, nodeId: string): WorkflowNodeRunRecord | null {
    const row = this.database
      .prepare('SELECT * FROM workflow_node_runs WHERE run_id = ? AND node_id = ?')
      .get(runId, nodeId);
    return row === undefined ? null : mapNodeRun(row);
  }

  updateNodeRun(
    runId: string,
    nodeId: string,
    update: UpdateWorkflowNodeRunInput,
  ): WorkflowNodeRunRecord {
    const current = this.getNodeRun(runId, nodeId);
    if (!current) throw new WorkflowRunNotFoundError(`${runId}/${nodeId}`);
    const merged: WorkflowNodeRunRecord = { ...current };
    for (const [key, value] of Object.entries(update)) {
      if (value !== undefined) (merged as unknown as Record<string, unknown>)[key] = value;
    }
    this.database
      .prepare(
        `UPDATE workflow_node_runs
            SET state = ?, attempts = ?, exit_code = ?, execution_id = ?, output = ?,
                error = ?, reason = ?, started_at = ?, ended_at = ?
          WHERE run_id = ? AND node_id = ?`,
      )
      .run(
        merged.state,
        merged.attempts,
        merged.exitCode,
        merged.executionId,
        merged.output,
        merged.error,
        merged.reason,
        merged.startedAt,
        merged.endedAt,
        runId,
        nodeId,
      );
    return this.getNodeRun(runId, nodeId) as WorkflowNodeRunRecord;
  }

  // ---- recovery -------------------------------------------------------------------------

  /**
   * Closes runs a previous backend left queued or running: they are marked failed, their
   * running nodes failed and their pending nodes skipped. Returns the number of runs closed.
   */
  failInterruptedRuns(now = Date.now()): number {
    const message = 'Interrupted: the backend stopped while this run was in progress.';
    this.database.exec('BEGIN');
    try {
      this.database
        .prepare(
          `UPDATE workflow_node_runs
              SET state = 'failed', error = ?, ended_at = ?
            WHERE state = 'running'
              AND run_id IN (SELECT id FROM workflow_runs WHERE state IN ('queued', 'running'))`,
        )
        .run(message, now);
      this.database
        .prepare(
          `UPDATE workflow_node_runs
              SET state = 'skipped', reason = 'backend restarted', ended_at = ?
            WHERE state = 'pending'
              AND run_id IN (SELECT id FROM workflow_runs WHERE state IN ('queued', 'running'))`,
        )
        .run(now);
      const result = this.database
        .prepare(
          `UPDATE workflow_runs SET state = 'failed', error = ?, ended_at = ?
            WHERE state IN ('queued', 'running')`,
        )
        .run(message, now);
      this.database.exec('COMMIT');
      return Number(result.changes);
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private requireWorkflow(id: string): WorkflowRecord {
    const record = this.getWorkflow(id);
    if (!record) throw new WorkflowNotFoundError(id);
    return record;
  }

  private requireRun(id: string): WorkflowRunRecord {
    const record = this.getRun(id);
    if (!record) throw new WorkflowRunNotFoundError(id);
    return record;
  }
}
