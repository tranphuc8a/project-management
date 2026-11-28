import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKUP_TABLES, BackupApplyError, BackupsRepository } from '../../src/repositories/backups';
import { SecretBox } from '../../src/repositories/environments';
import { createBackupFixture, SECRET_VALUES, type BackupFixture } from './fixture';

const open: BackupFixture[] = [];
function fixture(secretBox?: SecretBox): BackupFixture {
  const created = createBackupFixture(secretBox);
  open.push(created);
  return created;
}
afterEach(() => {
  for (const item of open.splice(0)) item.database.close();
});

describe('BACKUP_TABLES', () => {
  it('lists exactly the columns of the live schema for every snapshot table', () => {
    const { database } = fixture();
    for (const spec of BACKUP_TABLES) {
      const actual = database
        .prepare(`PRAGMA table_info(${spec.name})`)
        .all()
        .map((row) => String((row as Record<string, unknown>)['name']));
      // Derived runtime state (last availability probe) is deliberately not part of snapshots.
      const derived = ['available', 'unavailable_reason', 'available_checked_at'];
      const expected = actual.filter(
        (name) => spec.name !== 'external_editors' || !derived.includes(name),
      );
      expect([...spec.columns.map((c) => c.name)].sort(), spec.name).toEqual([...expected].sort());
    }
  });

  it('never includes history, logs or runtime tables', () => {
    const names = BACKUP_TABLES.map((t) => t.name);
    for (const excluded of [
      'executions',
      'execution_attempts',
      'managed_processes',
      'workflow_runs',
      'workflow_node_runs',
      'env_profile_history',
      'env_secret_audit',
    ]) {
      expect(names).not.toContain(excluded);
    }
  });
});

describe('BackupsRepository.readTables', () => {
  it('omits secret values by default and keeps their keys and flags', () => {
    const { database, secretBox } = fixture();
    const tables = new BackupsRepository(database, secretBox).readTables();
    const json = JSON.stringify(tables);
    for (const secret of SECRET_VALUES) expect(json).not.toContain(secret);
    expect(json).not.toContain('v1:');
    const secrets = (tables['env_variables'] ?? []).filter((row) => row['is_secret'] === 1);
    expect(secrets.map((row) => row['key']).sort()).toEqual(['API_TOKEN', 'DB_PASSWORD']);
    expect(secrets.every((row) => row['value'] === null)).toBe(true);
    // Plain variables keep their values.
    expect((tables['env_variables'] ?? []).find((r) => r['key'] === 'LOG_LEVEL')?.['value']).toBe(
      'debug',
    );
  });

  it('exports cleartext only on request and writes one audit entry per secret', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const tables = repository.readTables({ secrets: 'plaintext', actor: 'tester' });
    const json = JSON.stringify(tables);
    for (const secret of SECRET_VALUES) expect(json).toContain(secret);
    const audit = database
      .prepare('SELECT key, actor, action FROM env_secret_audit ORDER BY key')
      .all();
    expect(audit).toEqual([
      { key: 'API_TOKEN', actor: 'tester', action: 'export' },
      { key: 'DB_PASSWORD', actor: 'tester', action: 'export' },
    ]);
  });

  it('exports ciphertext (never cleartext) in encrypted mode', () => {
    const { database, secretBox } = fixture();
    const tables = new BackupsRepository(database, secretBox).readTables({ secrets: 'encrypted' });
    const json = JSON.stringify(tables);
    for (const secret of SECRET_VALUES) expect(json).not.toContain(secret);
    expect(json).toContain('v1:');
  });

  it('does not return secrets when the audit cannot be written', () => {
    const { database, secretBox } = fixture();
    database.exec('DROP TABLE env_secret_audit');
    expect(() =>
      new BackupsRepository(database, secretBox).readTables({ secrets: 'plaintext' }),
    ).toThrow();
    // The failed attempt left no open transaction behind.
    expect(() => database.exec('BEGIN; ROLLBACK;')).not.toThrow();
  });
});

describe('BackupsRepository.replaceTables', () => {
  it('restores a snapshot into another database and encrypts secrets with the new key', () => {
    const source = fixture();
    const snapshot = new BackupsRepository(source.database, source.secretBox).readTables({
      secrets: 'plaintext',
    });

    const targetBox = new SecretBox(randomBytes(32));
    const target = fixture(targetBox);
    const repository = new BackupsRepository(target.database, targetBox);
    repository.replaceTables(snapshot, { secrets: 'plaintext' });

    expect(repository.readTables({ secrets: 'plaintext' })).toEqual(snapshot);
    const stored = JSON.stringify(
      target.database.prepare('SELECT value FROM env_variables WHERE is_secret = 1').all(),
    );
    for (const secret of SECRET_VALUES) expect(stored).not.toContain(secret);
  });

  it('keeps existing secret values for matching variables when the snapshot has none', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const snapshot = repository.readTables(); // no secret values
    const before = repository.readTables({ secrets: 'plaintext' });

    const result = repository.replaceTables(snapshot, { secrets: 'none' });

    expect(result.retainedSecrets).toBe(2);
    expect(repository.readTables({ secrets: 'plaintext' })).toEqual(before);
  });

  it('leaves the database untouched when a step fails midway (fault injected)', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const before = repository.readTables({ secrets: 'encrypted' });
    const counts = repository.countRows();
    const empty = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, []]));

    expect(() =>
      repository.replaceTables(empty, {
        afterTable: (table) => {
          if (table === 'actions') throw new Error('boom');
        },
      }),
    ).toThrow('boom');

    expect(repository.countRows()).toEqual(counts);
    expect(repository.readTables({ secrets: 'encrypted' })).toEqual(before);
    expect(() => database.exec('BEGIN; ROLLBACK;')).not.toThrow();
  });

  it('rolls back on a constraint violation and reports it without values', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const before = repository.readTables({ secrets: 'encrypted' });
    const snapshot = repository.readTables({ secrets: 'plaintext' });
    const profiles = snapshot['env_profiles'] ?? [];
    // Same name twice in one scope (case-insensitive): only the database can tell.
    const dev = profiles.find((row) => row['name'] === 'dev') as Record<string, unknown>;
    profiles.push({ ...dev, id: 'dup', name: 'DEV' });

    let error: unknown;
    try {
      repository.replaceTables(snapshot, { secrets: 'plaintext' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BackupApplyError);
    expect(error).toMatchObject({ table: 'env_profiles', failure: 'unique' });
    expect((error as Error).message).not.toContain(SECRET_VALUES[0]);
    expect(repository.readTables({ secrets: 'encrypted' })).toEqual(before);
  });

  it('rolls back when the snapshot leaves a dangling reference (checked at commit)', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const before = repository.readTables({ secrets: 'encrypted' });
    const snapshot = repository.readTables();
    snapshot['project_modules'] = [];

    expect(() => repository.replaceTables(snapshot)).toThrow(BackupApplyError);
    expect(repository.readTables({ secrets: 'encrypted' })).toEqual(before);
  });

  it('a dry run validates but changes nothing', () => {
    const { database, secretBox } = fixture();
    const repository = new BackupsRepository(database, secretBox);
    const before = repository.readTables({ secrets: 'encrypted' });
    const empty = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, []]));

    const result = repository.replaceTables(empty, { dryRun: true });

    expect(result.counts['projects']).toBe(0);
    expect(repository.readTables({ secrets: 'encrypted' })).toEqual(before);
  });

  it('rejects encrypted secrets that this installation cannot decrypt', () => {
    const source = fixture();
    const snapshot = new BackupsRepository(source.database, source.secretBox).readTables({
      secrets: 'encrypted',
    });
    const otherBox = new SecretBox(randomBytes(32));
    const target = fixture(otherBox);
    expect(() =>
      new BackupsRepository(target.database, otherBox).replaceTables(snapshot, {
        secrets: 'encrypted',
      }),
    ).toThrow(BackupApplyError);
  });

  it('does not touch execution history', () => {
    const { database, secretBox, projectId, actionId } = fixture();
    database
      .prepare(
        `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
         VALUES ('e1', ?, ?, 'start', 'succeeded', '{}', 1)`,
      )
      .run(projectId, actionId);
    const repository = new BackupsRepository(database, secretBox);
    const empty = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, []]));

    repository.replaceTables(empty);

    expect(database.prepare('SELECT id FROM executions').all()).toEqual([{ id: 'e1' }]);
  });
});

describe('BackupsRepository.countActiveRuns', () => {
  it('counts queued/starting/running executions and workflow runs only', () => {
    const { database, secretBox, projectId, actionId } = fixture();
    const insert = database.prepare(
      `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
       VALUES (?, ?, ?, 'a', ?, '{}', 1)`,
    );
    insert.run('e1', projectId, actionId, 'running');
    insert.run('e2', projectId, actionId, 'queued');
    insert.run('e3', projectId, actionId, 'succeeded');
    database
      .prepare(
        `INSERT INTO workflow_runs (id, workflow_id, workflow_name, definition_json, state, queued_at)
         VALUES ('w1', 'wf', 'wf', '{}', 'running', 1), ('w2', 'wf', 'wf', '{}', 'failed', 1)`,
      )
      .run();
    expect(new BackupsRepository(database, secretBox).countActiveRuns()).toEqual({
      executions: 2,
      workflowRuns: 1,
    });
  });
});
