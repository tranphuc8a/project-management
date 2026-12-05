import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { applyMigrations, loadMigrations, openDatabase } from '../src/database';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('SQLite migrations', () => {
  it('creates the application data directory and applies each migration once', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dwp-storage-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'nested', 'app.db');

    const database = openDatabase(databasePath);

    expect(database.prepare('SELECT key FROM app_settings').all()).toEqual([]);
    expect(database.prepare('SELECT name FROM schema_migrations').all()).toEqual([
      { name: '0001-initial-schema.sql' },
      { name: '0002-projects.sql' },
      { name: '0003-executions.sql' },
      { name: '0004-port-bindings.sql' },
      { name: '0005-environments.sql' },
      { name: '0006-workspaces.sql' },
      { name: '0007-workflows.sql' },
      { name: '0008-events-notifications.sql' },
      { name: '0009-profiles-editors.sql' },
      { name: '0010-terminals.sql' },
      { name: '0011-git-repos.sql' },
      { name: '0012-workspace-dag.sql' },
      { name: '0013-execution-tty.sql' },
    ]);
    database.close();

    const reopened = openDatabase(databasePath);
    expect(reopened.prepare('SELECT name FROM schema_migrations').all()).toHaveLength(
      loadMigrations().length,
    );
    reopened.close();
  });

  it('rolls back a failed migration without recording it as applied', () => {
    const database = new DatabaseSync(':memory:');

    expect(() =>
      applyMigrations(database, [
        {
          name: '0001-valid.sql',
          sql: 'CREATE TABLE valid_probe (id INTEGER PRIMARY KEY);',
        },
        {
          name: '0002-invalid.sql',
          sql: 'CREATE TABLE rolled_back_probe (id INTEGER PRIMARY KEY); INSERT INTO missing_table VALUES (1);',
        },
      ]),
    ).toThrow();

    expect(database.prepare('SELECT name FROM schema_migrations').all()).toEqual([
      { name: '0001-valid.sql' },
    ]);
    expect(() => database.prepare('SELECT * FROM rolled_back_probe').all()).toThrow();
    database.close();
  });
});
