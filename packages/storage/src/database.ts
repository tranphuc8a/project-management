import { chmodSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export interface SqlMigration {
  name: string;
  sql: string;
}

export function loadMigrations(
  directory = fileURLToPath(new URL('./migrations/', import.meta.url)),
): SqlMigration[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\d+-.+\.sql$/.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => ({
      name: entry.name,
      sql: readFileSync(join(directory, entry.name), 'utf8'),
    }));
}

export function applyMigrations(database: DatabaseSync, migrations: readonly SqlMigration[]): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT;
  `);

  for (const migration of migrations) {
    const alreadyApplied = database
      .prepare('SELECT name FROM schema_migrations WHERE name = ?')
      .get(migration.name);
    if (alreadyApplied) {
      continue;
    }

    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(migration.sql);
      database
        .prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)')
        .run(migration.name, Date.now());
      database.exec('COMMIT');
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          `Migration ${migration.name} failed and its transaction could not be rolled back.`,
        );
      }
      throw error;
    }
  }
}

/**
 * Indexes that only speed up reads (the schema and its data are unchanged). They are created
 * idempotently on every start instead of through a numbered migration, so they cannot collide with
 * the migration numbers other work is claiming, and an older build can still open the database.
 *
 * Without them the global "newest first" lists (Executions screen, bottom panel, dashboard,
 * workflow runs) scan and sort the whole table; the history only grows, and at 50,000 executions
 * that listing blocked the server for ~68 ms per request (0.2 ms with the index).
 */
export const READ_PERFORMANCE_INDEXES: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS executions_queued ON executions(queued_at DESC)',
  'CREATE INDEX IF NOT EXISTS workflow_runs_queued ON workflow_runs(queued_at DESC)',
];

export function ensureReadPerformanceIndexes(database: DatabaseSync): void {
  for (const statement of READ_PERFORMANCE_INDEXES) database.exec(statement);
}

export function defaultDataDirectory(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    return join(appData && appData.length > 0 ? appData : homedir(), 'dev-workspace-portal');
  }

  return join(homedir(), '.local', 'share', 'dev-workspace-portal');
}

export function openDatabase(path = join(defaultDataDirectory(), 'app.db')): DatabaseSync {
  if (path !== ':memory:') {
    const directory = dirname(path);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      chmodSync(directory, 0o700);
    }
  }

  const database = new DatabaseSync(path);
  database.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') {
    database.exec('PRAGMA journal_mode = WAL;');
  }
  applyMigrations(database, loadMigrations());
  ensureReadPerformanceIndexes(database);
  return database;
}
