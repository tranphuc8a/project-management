import type { DatabaseSync } from "node:sqlite";

export interface ApplicationConfiguration {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  defaultTerminalProfileId: number | null;
  updatedAt: string;
}

const DEFAULTS: Omit<ApplicationConfiguration, "updatedAt"> = {
  sidebarCollapsed: false,
  bottomPanelSize: 240,
  defaultTerminalProfileId: null,
};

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
        "SELECT sidebar_collapsed as sidebarCollapsed, bottom_panel_size as bottomPanelSize, default_terminal_profile_id as defaultTerminalProfileId, updated_at as updatedAt FROM app_configuration WHERE id = 1",
      )
      .get() as
      | {
          sidebarCollapsed: number;
          bottomPanelSize: number;
          defaultTerminalProfileId: number | null;
          updatedAt: string;
        }
      | undefined;

    if (!row) {
      return this.createDefaultRow();
    }

    return {
      sidebarCollapsed: Boolean(row.sidebarCollapsed),
      bottomPanelSize: row.bottomPanelSize,
      defaultTerminalProfileId: row.defaultTerminalProfileId ?? null,
      updatedAt: row.updatedAt,
    };
  }

  update(
    partial: Partial<
      Pick<ApplicationConfiguration, "sidebarCollapsed" | "bottomPanelSize" | "defaultTerminalProfileId">
    >,
  ): ApplicationConfiguration {
    if (partial.bottomPanelSize !== undefined) {
      if (!Number.isInteger(partial.bottomPanelSize) || partial.bottomPanelSize < 0) {
        throw new ValidationError("bottomPanelSize must be a non-negative integer");
      }
    }

    const current = this.get();
    const next: ApplicationConfiguration = {
      sidebarCollapsed: partial.sidebarCollapsed ?? current.sidebarCollapsed,
      bottomPanelSize: partial.bottomPanelSize ?? current.bottomPanelSize,
      defaultTerminalProfileId:
        partial.defaultTerminalProfileId !== undefined
          ? partial.defaultTerminalProfileId
          : current.defaultTerminalProfileId,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `INSERT INTO app_configuration (id, sidebar_collapsed, bottom_panel_size, default_terminal_profile_id, updated_at)
         VALUES (1, @sidebarCollapsed, @bottomPanelSize, @defaultTerminalProfileId, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET
           sidebar_collapsed = excluded.sidebar_collapsed,
           bottom_panel_size = excluded.bottom_panel_size,
           default_terminal_profile_id = excluded.default_terminal_profile_id,
           updated_at = excluded.updated_at`,
      )
      .run({
        sidebarCollapsed: next.sidebarCollapsed ? 1 : 0,
        bottomPanelSize: next.bottomPanelSize,
        defaultTerminalProfileId: next.defaultTerminalProfileId,
        updatedAt: next.updatedAt,
      });

    return next;
  }

  private createDefaultRow(): ApplicationConfiguration {
    const defaults: ApplicationConfiguration = { ...DEFAULTS, updatedAt: new Date().toISOString() };
    this.db
      .prepare(
        `INSERT OR IGNORE INTO app_configuration (id, sidebar_collapsed, bottom_panel_size, default_terminal_profile_id, updated_at)
         VALUES (1, @sidebarCollapsed, @bottomPanelSize, @defaultTerminalProfileId, @updatedAt)`,
      )
      .run({
        sidebarCollapsed: defaults.sidebarCollapsed ? 1 : 0,
        bottomPanelSize: defaults.bottomPanelSize,
        defaultTerminalProfileId: defaults.defaultTerminalProfileId,
        updatedAt: defaults.updatedAt,
      });
    return defaults;
  }
}
