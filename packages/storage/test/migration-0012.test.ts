import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyMigrations, loadMigrations } from '../src/database';

const DAG = '0012-workspace-dag.sql';
const down = readFileSync(
  fileURLToPath(new URL('../src/migrations/rollback/0012-down.sql', import.meta.url)),
  'utf8',
);

function columnsOf(database: DatabaseSync, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (row) => row.name,
  );
}

function tablesOf(database: DatabaseSync): string[] {
  return (
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
      name: string;
    }>
  ).map((row) => row.name);
}

function seed(database: DatabaseSync): void {
  database.exec(`
    INSERT INTO projects (id, name, repo_path, working_dir, created_at, updated_at)
      VALUES ('p1', 'db', '/w/db', '/w/db', 1, 1), ('p2', 'api', '/w/api', '/w/api', 1, 1);
    INSERT INTO workspaces (id, name, description, created_at, updated_at)
      VALUES ('w1', 'Stack', '', 1, 1);
    INSERT INTO workspace_members
      (id, workspace_id, project_id, role, readiness, env_override_json, sort_order, created_at, updated_at)
      VALUES ('m1', 'w1', 'p1', 'service', 'running', '{}', 0, 1, 1),
             ('m2', 'w1', 'p2', 'service', 'running', '{}', 1, 1, 1);
    INSERT INTO workspace_dependencies (workspace_id, member_id, depends_on_member_id)
      VALUES ('w1', 'm2', 'm1');
  `);
}

describe('migration 0012 (workspace DAG)', () => {
  const before = loadMigrations().filter((migration) => migration.name < DAG);
  const all = loadMigrations();

  it('is additive: existing rows keep their values and get the legacy defaults', () => {
    const database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    applyMigrations(database, before);
    seed(database);
    const snapshot = {
      members: database.prepare('SELECT * FROM workspace_members ORDER BY id').all(),
      deps: database.prepare('SELECT * FROM workspace_dependencies').all(),
      workspaces: database.prepare('SELECT * FROM workspaces').all(),
    };

    applyMigrations(database, all);

    // Nothing rewritten: the old columns hold exactly what they held.
    for (const [table, rows] of [
      ['workspace_members ORDER BY id', snapshot.members],
      ['workspace_dependencies', snapshot.deps],
      ['workspaces', snapshot.workspaces],
    ] as const) {
      const after = database.prepare(`SELECT * FROM ${table}`).all() as Array<
        Record<string, unknown>
      >;
      expect(after).toHaveLength(rows.length);
      after.forEach((row, index) => {
        expect(row).toMatchObject(rows[index] as Record<string, unknown>);
      });
    }
    expect(database.prepare('SELECT condition FROM workspace_dependencies').get()).toEqual({
      condition: 'on_ready',
    });
    expect(
      database
        .prepare(
          'SELECT on_error, enabled, label, timeout_ms, retry_json, pos_x FROM workspace_members',
        )
        .get(),
    ).toEqual({
      on_error: 'fail',
      enabled: 1,
      label: null,
      timeout_ms: null,
      retry_json: null,
      pos_x: null,
    });
    expect(
      database
        .prepare('SELECT max_concurrency, failure_policy, graph_revision FROM workspaces')
        .get(),
    ).toEqual({ max_concurrency: null, failure_policy: 'continue', graph_revision: 0 });
    database.close();
  });

  it('rolls back and re-applies (up, down, up) without touching the legacy data', () => {
    const database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    applyMigrations(database, before);
    seed(database);
    applyMigrations(database, all);
    database.prepare("UPDATE workspace_dependencies SET condition = 'on_success'").run();
    database
      .prepare(
        `INSERT INTO workspace_runs (id, workspace_id, operation, status, graph_json, started_at)
         VALUES ('r1', 'w1', 'start', 'completed', '{}', 5)`,
      )
      .run();

    database.exec(`BEGIN IMMEDIATE; ${down}; COMMIT;`);

    expect(columnsOf(database, 'workspace_dependencies')).toEqual([
      'workspace_id',
      'member_id',
      'depends_on_member_id',
    ]);
    expect(columnsOf(database, 'workspaces')).not.toContain('graph_revision');
    expect(columnsOf(database, 'workspace_members')).not.toContain('pos_x');
    expect(tablesOf(database)).not.toContain('workspace_runs');
    expect(tablesOf(database)).not.toContain('workspace_run_nodes');
    expect(tablesOf(database)).not.toContain('workspace_run_attempts');
    expect(
      database.prepare('SELECT name FROM schema_migrations WHERE name = ?').get(DAG),
    ).toBeUndefined();
    expect(database.prepare('SELECT COUNT(*) AS n FROM workspace_members').get()).toEqual({ n: 2 });
    expect(
      database.prepare('SELECT member_id, depends_on_member_id FROM workspace_dependencies').all(),
    ).toEqual([{ member_id: 'm2', depends_on_member_id: 'm1' }]);

    applyMigrations(database, all);

    expect(columnsOf(database, 'workspaces')).toContain('graph_revision');
    expect(tablesOf(database)).toContain('workspace_runs');
    // The rolled-back data (the condition) is gone: back to the default, never invented.
    expect(database.prepare('SELECT condition FROM workspace_dependencies').get()).toEqual({
      condition: 'on_ready',
    });
    expect(database.prepare('SELECT COUNT(*) AS n FROM workspace_members').get()).toEqual({ n: 2 });
    database.close();
  });

  it('deletes the runs of a deleted workspace but nothing else', () => {
    const database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    applyMigrations(database, all);
    seed(database);
    database
      .prepare(
        `INSERT INTO workspace_runs (id, workspace_id, operation, status, graph_json, started_at)
         VALUES ('r1', 'w1', 'start', 'completed', '{}', 5)`,
      )
      .run();
    database
      .prepare(
        `INSERT INTO workspace_run_nodes (run_id, member_id, state, updated_at) VALUES ('r1', 'm1', 'running', 5)`,
      )
      .run();

    database.prepare("DELETE FROM workspaces WHERE id = 'w1'").run();

    expect(database.prepare('SELECT COUNT(*) AS n FROM workspace_runs').get()).toEqual({ n: 0 });
    expect(database.prepare('SELECT COUNT(*) AS n FROM workspace_run_nodes').get()).toEqual({
      n: 0,
    });
    expect(database.prepare('SELECT COUNT(*) AS n FROM projects').get()).toEqual({ n: 2 });
    database.close();
  });
});
