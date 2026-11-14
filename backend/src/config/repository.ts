import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FsHost } from "../host/types.js";

export interface ApplicationConfiguration {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  updatedAt: string;
}

const DEFAULTS: Omit<ApplicationConfiguration, "updatedAt"> = {
  sidebarCollapsed: false,
  bottomPanelSize: 240,
};

export class ValidationError extends Error {}

/**
 * Uses Node's built-in `node:sqlite` (stable enough for this use since Node
 * 22, no native build toolchain required) rather than a native addon like
 * better-sqlite3 — avoiding a hard dependency on Visual Studio Build Tools /
 * node-gyp on Windows for a local-first tool's own config storage
 * (Constitution I: must not require heavyweight setup beyond running Node).
 */
export class ConfigRepository {
  private db: DatabaseSync;

  constructor(fsHost: FsHost, dbFileName = "app.db") {
    const configDir = fsHost.resolveConfigDir();
    fs.mkdirSync(configDir, { recursive: true });
    const dbPath = path.join(configDir, dbFileName);
    this.db = this.openAndPrepare(dbPath);
  }

  /**
   * A missing, empty, or corrupt SQLite file must never prevent the app from
   * starting (data-model.md Recovery behavior). node:sqlite only detects a
   * corrupt file once a statement actually runs against it, not on
   * construction, so both steps are covered here.
   */
  private openAndPrepare(dbPath: string): DatabaseSync {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(dbPath);
      this.ensureSchema(db);
      return db;
    } catch {
      // Release the handle on the corrupt/unreadable file before falling back —
      // otherwise it stays locked (especially on Windows) for the process lifetime.
      try {
        db?.close();
      } catch {
        // already unusable; nothing to release
      }
      const fallback = new DatabaseSync(":memory:");
      this.ensureSchema(fallback);
      return fallback;
    }
  }

  private ensureSchema(db: DatabaseSync): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_configuration (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sidebar_collapsed INTEGER NOT NULL DEFAULT 0,
        bottom_panel_size INTEGER NOT NULL DEFAULT 240 CHECK (bottom_panel_size >= 0),
        updated_at TEXT NOT NULL
      )
    `);
  }

  get(): ApplicationConfiguration {
    const row = this.db
      .prepare(
        "SELECT sidebar_collapsed as sidebarCollapsed, bottom_panel_size as bottomPanelSize, updated_at as updatedAt FROM app_configuration WHERE id = 1",
      )
      .get() as
      | { sidebarCollapsed: number; bottomPanelSize: number; updatedAt: string }
      | undefined;

    if (!row) {
      return this.createDefaultRow();
    }

    return {
      sidebarCollapsed: Boolean(row.sidebarCollapsed),
      bottomPanelSize: row.bottomPanelSize,
      updatedAt: row.updatedAt,
    };
  }

  update(
    partial: Partial<Pick<ApplicationConfiguration, "sidebarCollapsed" | "bottomPanelSize">>,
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
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `INSERT INTO app_configuration (id, sidebar_collapsed, bottom_panel_size, updated_at)
         VALUES (1, @sidebarCollapsed, @bottomPanelSize, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET
           sidebar_collapsed = excluded.sidebar_collapsed,
           bottom_panel_size = excluded.bottom_panel_size,
           updated_at = excluded.updated_at`,
      )
      .run({
        sidebarCollapsed: next.sidebarCollapsed ? 1 : 0,
        bottomPanelSize: next.bottomPanelSize,
        updatedAt: next.updatedAt,
      });

    return next;
  }

  private createDefaultRow(): ApplicationConfiguration {
    const defaults: ApplicationConfiguration = { ...DEFAULTS, updatedAt: new Date().toISOString() };
    this.db
      .prepare(
        `INSERT OR IGNORE INTO app_configuration (id, sidebar_collapsed, bottom_panel_size, updated_at)
         VALUES (1, @sidebarCollapsed, @bottomPanelSize, @updatedAt)`,
      )
      .run({
        sidebarCollapsed: defaults.sidebarCollapsed ? 1 : 0,
        bottomPanelSize: defaults.bottomPanelSize,
        updatedAt: defaults.updatedAt,
      });
    return defaults;
  }

  close(): void {
    this.db.close();
  }
}
