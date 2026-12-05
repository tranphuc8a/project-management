import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type EventSeverity = 'info' | 'warning' | 'error';
export type BrowserPermission = 'granted' | 'denied' | 'default' | 'unsupported';
export type DeliveredVia = 'in-app' | 'browser';

export const EVENT_SEVERITIES: readonly EventSeverity[] = ['info', 'warning', 'error'];

const SEVERITY_RANK: Record<EventSeverity, number> = { info: 0, warning: 1, error: 2 };

/** Severities at or above `minimum`, in ascending order. */
export function severitiesFrom(minimum: EventSeverity): EventSeverity[] {
  return EVENT_SEVERITIES.filter((severity) => SEVERITY_RANK[severity] >= SEVERITY_RANK[minimum]);
}

export function severityAtLeast(severity: EventSeverity, minimum: EventSeverity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[minimum];
}

export interface EventRecord {
  id: string;
  severity: EventSeverity;
  type: string;
  title: string;
  body: string;
  projectId: string | null;
  executionId: string | null;
  workspaceId: string | null;
  dedupeKey: string | null;
  /** Small structured details; never secret values. */
  data: Record<string, unknown>;
  /** True when the event passed the notification preferences and is shown as a notification. */
  notified: boolean;
  /** A desktop notification was requested (opt-in). It never means one was shown. */
  browserRequested: boolean;
  browserPermission: BrowserPermission | null;
  deliveredVia: DeliveredVia;
  createdAt: number;
  readAt: number | null;
}

export interface InsertEventInput {
  id?: string;
  severity: EventSeverity;
  type: string;
  title: string;
  body?: string;
  projectId?: string | null;
  executionId?: string | null;
  workspaceId?: string | null;
  dedupeKey?: string | null;
  data?: Record<string, unknown>;
  notified?: boolean;
  browserRequested?: boolean;
  createdAt?: number;
}

export interface InsertEventResult {
  event: EventRecord;
  /** False when an event with the same `dedupeKey` already existed (it is returned instead). */
  created: boolean;
}

export interface EventFilter {
  severity?: EventSeverity;
  /** Severity at or above this level. */
  minSeverity?: EventSeverity;
  type?: string;
  projectId?: string;
  executionId?: string;
  workspaceId?: string;
  unreadOnly?: boolean;
  /** Only events that became notifications. */
  notifiedOnly?: boolean;
}

export interface EventListOptions extends EventFilter {
  /** 1-500, default 50. */
  limit?: number;
  /** Opaque cursor from a previous page. */
  cursor?: string;
}

export interface EventPage {
  items: EventRecord[];
  /** Pass back as `cursor` for the next (older) page; null on the last page. */
  nextCursor: string | null;
}

export interface EventRetention {
  /** Delete events older than this timestamp. */
  before?: number;
  /** Keep only this many newest events. */
  keepLatest?: number;
}

export class InvalidEventCursorError extends Error {
  constructor() {
    super('The event list cursor is invalid.');
    this.name = 'InvalidEventCursorError';
  }
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid event database row.');
  }
  return value as Row;
}

function mapEvent(value: unknown): EventRecord {
  const row = asRow(value);
  const text = (key: string): string => {
    const field = row[key];
    if (typeof field !== 'string') throw new TypeError(`Event row: ${key} must be text.`);
    return field;
  };
  const nullableText = (key: string): string | null => (row[key] === null ? null : text(key));
  const integer = (key: string): number => {
    const field = row[key];
    if (typeof field !== 'number') throw new TypeError(`Event row: ${key} must be a number.`);
    return field;
  };
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text('data_json'));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // data_json is validated by the schema; an unreadable value degrades to no details
  }
  return {
    id: text('id'),
    severity: text('severity') as EventSeverity,
    type: text('type'),
    title: text('title'),
    body: text('body'),
    projectId: nullableText('project_id'),
    executionId: nullableText('execution_id'),
    workspaceId: nullableText('workspace_id'),
    dedupeKey: nullableText('dedupe_key'),
    data,
    notified: integer('notified') === 1,
    browserRequested: integer('browser_requested') === 1,
    browserPermission: nullableText('browser_permission') as BrowserPermission | null,
    deliveredVia: text('delivered_via') as DeliveredVia,
    createdAt: integer('created_at'),
    readAt: row.read_at === null ? null : integer('read_at'),
  };
}

function encodeCursor(createdAt: number, rowid: number): string {
  return Buffer.from(`${createdAt}:${rowid}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: number; rowid: number } {
  const match = /^(\d+):(\d+)$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!match) throw new InvalidEventCursorError();
  return { createdAt: Number(match[1]), rowid: Number(match[2]) };
}

function whereClause(filter: EventFilter): { sql: string; parameters: (string | number)[] } {
  const conditions: string[] = [];
  const parameters: (string | number)[] = [];
  if (filter.severity !== undefined) {
    conditions.push('severity = ?');
    parameters.push(filter.severity);
  }
  if (filter.minSeverity !== undefined) {
    const allowed = severitiesFrom(filter.minSeverity);
    conditions.push(`severity IN (${allowed.map(() => '?').join(', ')})`);
    parameters.push(...allowed);
  }
  if (filter.type !== undefined) {
    conditions.push('type = ?');
    parameters.push(filter.type);
  }
  if (filter.projectId !== undefined) {
    conditions.push('project_id = ?');
    parameters.push(filter.projectId);
  }
  if (filter.executionId !== undefined) {
    conditions.push('execution_id = ?');
    parameters.push(filter.executionId);
  }
  if (filter.workspaceId !== undefined) {
    conditions.push('workspace_id = ?');
    parameters.push(filter.workspaceId);
  }
  if (filter.unreadOnly) conditions.push('read_at IS NULL');
  if (filter.notifiedOnly) conditions.push('notified = 1');
  return { sql: conditions.join(' AND '), parameters };
}

/** Event history. Rows are never tied to projects/executions by foreign key. */
export class EventsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  /**
   * Inserts an event. With a `dedupeKey` that already exists nothing is written and the existing
   * event comes back with `created: false`.
   */
  insert(input: InsertEventInput): InsertEventResult {
    if (input.dedupeKey !== undefined && input.dedupeKey !== null) {
      const existing = this.getByDedupeKey(input.dedupeKey);
      if (existing) return { event: existing, created: false };
    }
    const id = input.id ?? randomUUID();
    try {
      this.database
        .prepare(
          `INSERT INTO events (id, severity, type, title, body, project_id, execution_id,
             workspace_id, dedupe_key, data_json, notified, browser_requested, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.severity,
          input.type,
          input.title,
          input.body ?? '',
          input.projectId ?? null,
          input.executionId ?? null,
          input.workspaceId ?? null,
          input.dedupeKey ?? null,
          JSON.stringify(input.data ?? {}),
          input.notified ? 1 : 0,
          input.notified && input.browserRequested ? 1 : 0,
          input.createdAt ?? Date.now(),
        );
    } catch (error) {
      // lost a race with another insert of the same key
      if (
        input.dedupeKey !== undefined &&
        input.dedupeKey !== null &&
        error instanceof Error &&
        /UNIQUE constraint failed/i.test(error.message)
      ) {
        const existing = this.getByDedupeKey(input.dedupeKey);
        if (existing) return { event: existing, created: false };
      }
      throw error;
    }
    return { event: this.require(id), created: true };
  }

  get(id: string): EventRecord | null {
    const row = this.database.prepare('SELECT * FROM events WHERE id = ?').get(id);
    return row === undefined ? null : mapEvent(row);
  }

  getByDedupeKey(key: string): EventRecord | null {
    const row = this.database.prepare('SELECT * FROM events WHERE dedupe_key = ?').get(key);
    return row === undefined ? null : mapEvent(row);
  }

  /** Newest first, keyset-paginated (stable while new events arrive). */
  list(options: EventListOptions = {}): EventPage {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 500);
    const { sql, parameters } = whereClause(options);
    const conditions = sql === '' ? [] : [sql];
    if (options.cursor !== undefined) {
      const { createdAt, rowid } = decodeCursor(options.cursor);
      conditions.push('(created_at < ? OR (created_at = ? AND rowid < ?))');
      parameters.push(createdAt, createdAt, rowid);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.database
      .prepare(
        `SELECT rowid AS rid, * FROM events ${where}
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...parameters, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last !== undefined
        ? encodeCursor(Number(asRow(last).created_at), Number(asRow(last).rid))
        : null;
    return { items: page.map(mapEvent), nextCursor };
  }

  count(filter: EventFilter = {}): number {
    const { sql, parameters } = whereClause(filter);
    const row = this.database
      .prepare(`SELECT COUNT(*) AS total FROM events ${sql === '' ? '' : `WHERE ${sql}`}`)
      .get(...parameters);
    return Number(asRow(row).total);
  }

  /** Unread notifications (events that became notifications and were not read yet). */
  countUnread(filter: Omit<EventFilter, 'unreadOnly' | 'notifiedOnly'> = {}): number {
    return this.count({ ...filter, unreadOnly: true, notifiedOnly: true });
  }

  /** Marks the given events read; returns how many were unread before. */
  markRead(ids: readonly string[], now = Date.now()): number {
    if (ids.length === 0) return 0;
    let changed = 0;
    const statement = this.database.prepare(
      'UPDATE events SET read_at = ? WHERE id = ? AND read_at IS NULL',
    );
    for (const id of ids) changed += Number(statement.run(now, id).changes);
    return changed;
  }

  /** Marks every unread event matching the filter read. */
  markAllRead(filter: Omit<EventFilter, 'unreadOnly'> = {}, now = Date.now()): number {
    const { sql, parameters } = whereClause({ ...filter, unreadOnly: true });
    return Number(
      this.database.prepare(`UPDATE events SET read_at = ? WHERE ${sql}`).run(now, ...parameters)
        .changes,
    );
  }

  /** Records what the client reported about a desktop notification. */
  setDelivery(
    id: string,
    delivery: { permission: BrowserPermission; deliveredVia: DeliveredVia },
  ): EventRecord | null {
    this.database
      .prepare('UPDATE events SET browser_permission = ?, delivered_via = ? WHERE id = ?')
      .run(delivery.permission, delivery.deliveredVia, id);
    return this.get(id);
  }

  /** Deletes events past the retention limits; returns how many were removed. */
  prune(retention: EventRetention): number {
    let removed = 0;
    if (retention.before !== undefined) {
      removed += Number(
        this.database.prepare('DELETE FROM events WHERE created_at < ?').run(retention.before)
          .changes,
      );
    }
    if (retention.keepLatest !== undefined) {
      const keep = Math.max(Math.trunc(retention.keepLatest), 0);
      removed += Number(
        this.database
          .prepare(
            `DELETE FROM events WHERE rowid IN (
               SELECT rowid FROM events ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
             )`,
          )
          .run(keep).changes,
      );
    }
    return removed;
  }

  private require(id: string): EventRecord {
    const event = this.get(id);
    if (!event) throw new Error(`Event not found: ${id}`);
    return event;
  }
}
