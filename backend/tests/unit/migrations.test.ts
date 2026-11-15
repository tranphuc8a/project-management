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

  it("adds the Phase 4 process-identity and expected-port columns, also to an existing Phase 3 database", () => {
    const db = new DatabaseSync(":memory:");
    // Tables as Phase 3 created them, before these columns existed.
    db.exec(`CREATE TABLE actions (id INTEGER PRIMARY KEY, project_id INTEGER, name TEXT, category TEXT, command TEXT,
               created_at TEXT, updated_at TEXT)`);
    db.exec(`CREATE TABLE executions (id INTEGER PRIMARY KEY, action_id INTEGER, state TEXT, pid INTEGER)`);
    runMigrations(db);
    const columnsOf = (table: string) =>
      db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; dflt_value: string | null }>;
    const executions = columnsOf("executions");
    expect(executions.map((c) => c.name)).toEqual(expect.arrayContaining(["process_pid", "process_started_at", "orphan_check"]));
    expect(executions.find((c) => c.name === "orphan_check")?.dflt_value).toBe("0");
    expect(columnsOf("actions").find((c) => c.name === "expected_ports_json")?.dflt_value).toBe("'[]'");
    db.close();
  });

  it("is idempotent — running twice against the same database does not throw", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    expect(() => runMigrations(db)).not.toThrow();
    db.close();
  });
});
