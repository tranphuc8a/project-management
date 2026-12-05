import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyMigrations, loadMigrations } from '../src/database';
import { ExecutionsRepository } from '../src/repositories/executions';

const TTY = '0013-execution-tty.sql';
const down = readFileSync(
  fileURLToPath(new URL('../src/migrations/rollback/0013-down.sql', import.meta.url)),
  'utf8',
);

function columnsOf(database: DatabaseSync, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (row) => row.name,
  );
}

function seed(database: DatabaseSync): void {
  database
    .prepare(
      `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
       VALUES ('e1', 'p1', 'a1', 'Run', 'succeeded', ?, 1)`,
    )
    .run(JSON.stringify({ executable: 'npm', args: [], cwd: '/w', useShell: false }));
}

describe('migration 0013 (execution tty)', () => {
  const before = loadMigrations().filter((migration) => migration.name < TTY);
  const all = loadMigrations();

  it('is additive: an existing execution becomes a pipe execution (tty = false)', () => {
    const database = new DatabaseSync(':memory:');
    applyMigrations(database, before);
    seed(database);
    expect(columnsOf(database, 'executions')).not.toContain('tty');

    applyMigrations(database, all);

    const row = database.prepare('SELECT state, tty FROM executions WHERE id = ?').get('e1');
    expect(row).toEqual({ state: 'succeeded', tty: 0 });
    expect(new ExecutionsRepository(database).getExecution('e1')).toMatchObject({
      id: 'e1',
      state: 'succeeded',
      tty: false,
    });
    expect(() =>
      database.prepare('UPDATE executions SET tty = 2 WHERE id = ?').run('e1'),
    ).toThrow();
    database.close();
  });

  it('rolls back and re-applies (up, down, up) without touching the other columns', () => {
    const database = new DatabaseSync(':memory:');
    applyMigrations(database, before);
    seed(database);
    applyMigrations(database, all);
    database.prepare('UPDATE executions SET tty = 1').run();

    database.exec(`BEGIN IMMEDIATE; ${down}; COMMIT;`);

    expect(columnsOf(database, 'executions')).not.toContain('tty');
    expect(database.prepare('SELECT id, state FROM executions').all()).toEqual([
      { id: 'e1', state: 'succeeded' },
    ]);
    expect(database.prepare('SELECT name FROM schema_migrations WHERE name = ?').all(TTY)).toEqual(
      [],
    );

    applyMigrations(database, all);
    expect(columnsOf(database, 'executions')).toContain('tty');
    expect(database.prepare('SELECT tty FROM executions').get()).toEqual({ tty: 0 });
    database.close();
  });
});
