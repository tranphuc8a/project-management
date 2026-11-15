import type { DatabaseSync } from "node:sqlite";

export interface ApplicationConfiguration {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  defaultTerminalProfileId: number | null;
  maxConcurrentExecutions: number;
  updatedAt: string;
}

export type ConfigurationUpdate = Partial<
  Pick<
    ApplicationConfiguration,
    "sidebarCollapsed" | "bottomPanelSize" | "defaultTerminalProfileId" | "maxConcurrentExecutions"
  >
>;

const DEFAULTS: Omit<ApplicationConfiguration, "updatedAt"> = {
  sidebarCollapsed: false,
  bottomPanelSize: 240,
  defaultTerminalProfileId: null,
  maxConcurrentExecutions: 4,
};

const MAX_CONCURRENT_EXECUTIONS_LIMIT = 32;

export class ValidationError extends Error {}

/**
 * Operates on the shared `DatabaseSync` handle opened and migrated by
 * `config/database.ts` — this repository no longer owns the connection or
 * the schema itself (Phase 2 introduced other repositories sharing the same
 * database file, see config/database.ts and config/migrations.ts).
 */
export class ConfigRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(): ApplicationConfiguration {
    const row = this.db
      .prepare(
        `SELECT sidebar_collapsed as sidebarCollapsed, bottom_panel_size as bottomPanelSize,
                default_terminal_profile_id as defaultTerminalProfileId,
                max_concurrent_executions as maxConcurrentExecutions, updated_at as updatedAt
         FROM app_configuration WHERE id = 1`,
      )
      .get() as
      | {
          sidebarCollapsed: number;
          bottomPanelSize: number;
          defaultTerminalProfileId: number | null;
          maxConcurrentExecutions: number;
          updatedAt: string;
        }
      | undefined;

    if (!row) {
      return this.write({ ...DEFAULTS, updatedAt: new Date().toISOString() });
    }

    return {
      sidebarCollapsed: Boolean(row.sidebarCollapsed),
      bottomPanelSize: row.bottomPanelSize,
      defaultTerminalProfileId: row.defaultTerminalProfileId ?? null,
      maxConcurrentExecutions: row.maxConcurrentExecutions,
      updatedAt: row.updatedAt,
    };
  }

  update(partial: ConfigurationUpdate): ApplicationConfiguration {
    if (partial.bottomPanelSize !== undefined) {
      if (!Number.isInteger(partial.bottomPanelSize) || partial.bottomPanelSize < 0) {
        throw new ValidationError("bottomPanelSize must be a non-negative integer");
      }
    }
    if (partial.maxConcurrentExecutions !== undefined) {
      const value = partial.maxConcurrentExecutions;
      if (!Number.isInteger(value) || value < 1 || value > MAX_CONCURRENT_EXECUTIONS_LIMIT) {
        throw new ValidationError(
          `maxConcurrentExecutions must be an integer between 1 and ${MAX_CONCURRENT_EXECUTIONS_LIMIT}`,
        );
      }
    }

    const current = this.get();
    return this.write({
      sidebarCollapsed: partial.sidebarCollapsed ?? current.sidebarCollapsed,
      bottomPanelSize: partial.bottomPanelSize ?? current.bottomPanelSize,
      defaultTerminalProfileId:
        partial.defaultTerminalProfileId !== undefined
          ? partial.defaultTerminalProfileId
          : current.defaultTerminalProfileId,
      maxConcurrentExecutions: partial.maxConcurrentExecutions ?? current.maxConcurrentExecutions,
      updatedAt: new Date().toISOString(),
    });
  }

  private write(next: ApplicationConfiguration): ApplicationConfiguration {
    this.db
      .prepare(
        `INSERT INTO app_configuration
           (id, sidebar_collapsed, bottom_panel_size, default_terminal_profile_id, max_concurrent_executions, updated_at)
         VALUES (1, @sidebarCollapsed, @bottomPanelSize, @defaultTerminalProfileId, @maxConcurrentExecutions, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET
           sidebar_collapsed = excluded.sidebar_collapsed,
           bottom_panel_size = excluded.bottom_panel_size,
           default_terminal_profile_id = excluded.default_terminal_profile_id,
           max_concurrent_executions = excluded.max_concurrent_executions,
           updated_at = excluded.updated_at`,
      )
      .run({
        sidebarCollapsed: next.sidebarCollapsed ? 1 : 0,
        bottomPanelSize: next.bottomPanelSize,
        defaultTerminalProfileId: next.defaultTerminalProfileId,
        maxConcurrentExecutions: next.maxConcurrentExecutions,
        updatedAt: next.updatedAt,
      });
    return next;
  }
}
