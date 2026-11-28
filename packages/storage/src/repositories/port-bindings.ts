import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface PortBindingRecord {
  id: string;
  projectId: string;
  /** Null for a project-wide binding. */
  actionId: string | null;
  port: number;
  label: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreatePortBindingInput {
  projectId: string;
  actionId?: string | null;
  port: number;
  label?: string;
}

export interface UpdatePortBindingInput {
  port?: number;
  label?: string;
}

export class PortBindingConflictError extends Error {
  constructor(port: number) {
    super(`This project already has a binding for port ${port} on the same target.`);
    this.name = 'PortBindingConflictError';
  }
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid port binding database row.');
  }
  return value as Row;
}

function mapBinding(value: unknown): PortBindingRecord {
  const row = asRow(value);
  const text = (key: string): string => {
    const field = row[key];
    if (typeof field !== 'string') throw new TypeError(`Port binding row: ${key} must be text.`);
    return field;
  };
  const integer = (key: string): number => {
    const field = row[key];
    if (typeof field !== 'number')
      throw new TypeError(`Port binding row: ${key} must be a number.`);
    return field;
  };
  return {
    id: text('id'),
    projectId: text('project_id'),
    actionId: row.action_id === null ? null : text('action_id'),
    port: integer('port'),
    label: text('label'),
    createdAt: integer('created_at'),
    updatedAt: integer('updated_at'),
  };
}

function assertPort(port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new RangeError('A port must be an integer between 1 and 65535.');
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

export class PortBindingsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  create(input: CreatePortBindingInput): PortBindingRecord {
    assertPort(input.port);
    const now = Date.now();
    const id = randomUUID();
    try {
      this.database
        .prepare(
          `INSERT INTO port_bindings (id, project_id, action_id, port, label, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, input.projectId, input.actionId ?? null, input.port, input.label ?? '', now, now);
    } catch (error) {
      if (isUniqueViolation(error)) throw new PortBindingConflictError(input.port);
      throw error;
    }
    return this.require(id);
  }

  get(id: string): PortBindingRecord | null {
    const row = this.database.prepare('SELECT * FROM port_bindings WHERE id = ?').get(id);
    return row === undefined ? null : mapBinding(row);
  }

  list(filter: { projectId?: string; actionId?: string; port?: number } = {}): PortBindingRecord[] {
    const conditions: string[] = [];
    const parameters: (string | number)[] = [];
    if (filter.projectId !== undefined) {
      conditions.push('project_id = ?');
      parameters.push(filter.projectId);
    }
    if (filter.actionId !== undefined) {
      conditions.push('action_id = ?');
      parameters.push(filter.actionId);
    }
    if (filter.port !== undefined) {
      conditions.push('port = ?');
      parameters.push(filter.port);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.database
      .prepare(`SELECT * FROM port_bindings ${where} ORDER BY port, created_at, id`)
      .all(...parameters)
      .map(mapBinding);
  }

  update(id: string, update: UpdatePortBindingInput): PortBindingRecord {
    const current = this.require(id);
    const port = update.port ?? current.port;
    assertPort(port);
    try {
      this.database
        .prepare('UPDATE port_bindings SET port = ?, label = ?, updated_at = ? WHERE id = ?')
        .run(port, update.label ?? current.label, Date.now(), id);
    } catch (error) {
      if (isUniqueViolation(error)) throw new PortBindingConflictError(port);
      throw error;
    }
    return this.require(id);
  }

  delete(id: string): boolean {
    return this.database.prepare('DELETE FROM port_bindings WHERE id = ?').run(id).changes > 0;
  }

  /**
   * The port configured on the action itself (`actions.port`). The projects repository does not
   * expose it, so it is read here, read-only, for conflict preflight.
   */
  getActionPort(actionId: string): number | null {
    const row = this.database.prepare('SELECT port FROM actions WHERE id = ?').get(actionId);
    if (row === undefined) return null;
    const port = asRow(row).port;
    return typeof port === 'number' ? port : null;
  }

  private require(id: string): PortBindingRecord {
    const binding = this.get(id);
    if (!binding) throw new Error(`Port binding not found: ${id}`);
    return binding;
  }
}
