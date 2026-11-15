import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";

const EXPECTED_TABLES = [
  "app_configuration",
  "projects",
  "project_tags",
  "environment_profiles",
  "environment_variables",
  "terminal_profiles",
  "actions",
  "executions",
  "execution_output",
];

describe("runMigrations", () => {
  it("creates all expected tables", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);

    for (const expected of EXPECTED_TABLES) {
      expect(names).toContain(expected);
    }
    db.close();
  });

  it("adds default_terminal_profile_id to app_configuration", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);

    const columns = db.prepare("PRAGMA table_info(app_configuration)").all() as Array<{
      name: string;
    }>;
    expect(columns.some((c) => c.name === "default_terminal_profile_id")).toBe(true);
    db.close();
  });

  it("adds max_concurrent_executions to app_configuration with a default of 4", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    const columns = db.prepare("PRAGMA table_info(app_configuration)").all() as Array<{
      name: string;
      dflt_value: string | null;
    }>;
    const column = columns.find((c) => c.name === "max_concurrent_executions");
    expect(column?.dflt_value).toBe("4");
    db.close();
  });

  it("is idempotent — running twice against the same database does not throw", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    expect(() => runMigrations(db)).not.toThrow();
    db.close();
  });
});
