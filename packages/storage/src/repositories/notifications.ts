import type { DatabaseSync } from 'node:sqlite';
import type { EventSeverity } from './events';

export interface NotificationPreferenceRecord {
  /** Null is the global default; a project row overrides it. */
  projectId: string | null;
  enabled: boolean;
  /** Events below this severity are recorded in the history but are not notifications. */
  minSeverity: EventSeverity;
  /** Opted in to desktop notifications while the portal is open. The browser must still grant it. */
  browser: boolean;
  updatedAt: number;
}

export interface NotificationPreferenceUpdate {
  enabled?: boolean;
  minSeverity?: EventSeverity;
  browser?: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCE = {
  enabled: true,
  minSeverity: 'info',
  browser: false,
} as const satisfies Required<NotificationPreferenceUpdate>;

type Row = Record<string, unknown>;

function mapPreference(value: unknown): NotificationPreferenceRecord {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid notification preference row.');
  }
  const row = value as Row;
  return {
    projectId: typeof row.project_id === 'string' ? row.project_id : null,
    enabled: row.enabled === 1,
    minSeverity: row.min_severity as EventSeverity,
    browser: row.browser === 1,
    updatedAt: Number(row.updated_at),
  };
}

/** Notification preferences: one optional global row plus per-project overrides. */
export class NotificationPreferencesRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  /** The stored row for exactly this scope (`null` = global), or null when none was saved. */
  get(projectId: string | null): NotificationPreferenceRecord | null {
    const row = this.database
      .prepare("SELECT * FROM notification_preferences WHERE COALESCE(project_id, '') = ?")
      .get(projectId ?? '');
    return row === undefined ? null : mapPreference(row);
  }

  /**
   * The preference that applies to a project: its own row, else the global row, else defaults.
   * `source` says which one answered.
   */
  resolve(projectId: string | null): {
    preference: Omit<NotificationPreferenceRecord, 'updatedAt'> & { updatedAt: number | null };
    source: 'project' | 'global' | 'default';
  } {
    const own = projectId === null ? null : this.get(projectId);
    if (own) return { preference: own, source: 'project' };
    const global = this.get(null);
    if (global) return { preference: { ...global, projectId }, source: 'global' };
    return {
      preference: { projectId, ...DEFAULT_NOTIFICATION_PREFERENCE, updatedAt: null },
      source: 'default',
    };
  }

  /** Creates or updates the row of a scope; unspecified fields keep their current/default value. */
  set(
    projectId: string | null,
    update: NotificationPreferenceUpdate,
    now = Date.now(),
  ): NotificationPreferenceRecord {
    const current = this.get(projectId);
    // a new project row starts from what currently applies to it, so a partial update is not
    // surprising (turning on the browser must not silently re-enable muted notifications)
    const base = current ?? this.resolve(projectId).preference;
    const next = {
      enabled: update.enabled ?? base.enabled,
      minSeverity: update.minSeverity ?? base.minSeverity,
      browser: update.browser ?? base.browser,
    };
    if (current) {
      this.database
        .prepare(
          `UPDATE notification_preferences SET enabled = ?, min_severity = ?, browser = ?,
             updated_at = ? WHERE COALESCE(project_id, '') = ?`,
        )
        .run(next.enabled ? 1 : 0, next.minSeverity, next.browser ? 1 : 0, now, projectId ?? '');
    } else {
      this.database
        .prepare(
          `INSERT INTO notification_preferences (project_id, enabled, min_severity, browser, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(projectId, next.enabled ? 1 : 0, next.minSeverity, next.browser ? 1 : 0, now);
    }
    const saved = this.get(projectId);
    if (!saved) throw new Error('Notification preference was not saved.');
    return saved;
  }

  /** Removes a project override (it falls back to the global preference). */
  delete(projectId: string): boolean {
    return (
      Number(
        this.database
          .prepare('DELETE FROM notification_preferences WHERE project_id = ?')
          .run(projectId).changes,
      ) > 0
    );
  }

  list(): NotificationPreferenceRecord[] {
    return this.database
      .prepare('SELECT * FROM notification_preferences ORDER BY project_id IS NOT NULL, project_id')
      .all()
      .map(mapPreference);
  }
}
