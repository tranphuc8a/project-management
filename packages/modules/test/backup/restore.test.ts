import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvironmentsRepository } from '@dwp/storage';
import {
  ActiveRunsError,
  BackupError,
  ConfirmationInvalidError,
  RestoreFailedError,
  SnapshotInvalidError,
} from '../../src/backup/errors';
import { computeChecksum, type ConfigSnapshot } from '../../src/backup/snapshot';
import { createBackupWorld, SECRET_VALUES, type BackupWorld } from './fixture';

const worlds: BackupWorld[] = [];
function world(overrides: Parameters<typeof createBackupWorld>[0] = {}): BackupWorld {
  const created = createBackupWorld(overrides);
  worlds.push(created);
  return created;
}
afterEach(() => {
  for (const item of worlds.splice(0)) {
    item.database.close();
    rmSync(item.directory, { recursive: true, force: true });
  }
});

/** The full configuration as data (cleartext secrets, no export timestamp) for before/after comparison. */
function configOf(w: BackupWorld): unknown {
  return w.repository.readTables({ secrets: 'plaintext' });
}

function reseal(snapshot: ConfigSnapshot): ConfigSnapshot {
  return {
    ...snapshot,
    checksum: computeChecksum({
      schemaVersion: snapshot.schemaVersion,
      secrets: snapshot.secrets,
      data: snapshot.data,
    }),
  };
}

function clone(snapshot: ConfigSnapshot): ConfigSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as ConfigSnapshot;
}

describe('exportConfig (SC-009)', () => {
  it('carries schema version, time, scope notes, checksum and the configuration tables', () => {
    const w = world();
    const snapshot = w.service.exportConfig();
    expect(snapshot).toMatchObject({
      format: 'dwp-config-snapshot',
      schemaVersion: 1,
      secrets: 'none',
      exportedAt: new Date(w.clock.now).toISOString(),
    });
    expect(snapshot.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.keys(snapshot.data)).toEqual(
      expect.arrayContaining([
        'projects',
        'project_modules',
        'actions',
        'env_profiles',
        'env_variables',
        'workspaces',
        'workflows',
        'app_profiles',
        'external_editors',
        'app_settings',
      ]),
    );
    expect(snapshot.data['projects']).toHaveLength(1);
    expect(snapshot.data['app_profiles']).toHaveLength(2);
    expect(snapshot.excludes.join(' ')).toMatch(/executions/);
    expect(Object.keys(snapshot.data)).not.toContain('executions');
    expect(Object.keys(snapshot.data)).not.toContain('env_profile_history');
  });

  it('a default export contains none of the known secret values anywhere', () => {
    const w = world();
    const text = JSON.stringify(w.service.exportConfig());
    for (const secret of SECRET_VALUES) expect(text).not.toContain(secret);
    expect(text).not.toContain('"v1:');
    // The variables themselves are still listed (key + secret flag), only the values are gone.
    expect(text).toContain('API_TOKEN');
    expect(text).toContain('LOG_LEVEL');
    // Also when asked with includeSecrets but without confirmation (it is refused, nothing leaks).
    expect(() => w.service.exportConfig({ includeSecrets: true })).toThrow(BackupError);
    const refused = (() => {
      try {
        w.service.exportConfig({ includeSecrets: true });
      } catch (error) {
        return JSON.stringify({ message: (error as Error).message });
      }
      return '';
    })();
    for (const secret of SECRET_VALUES) expect(refused).not.toContain(secret);
  });

  it('exporting secrets needs includeSecrets AND confirm, and is audited', () => {
    const w = world();
    expect(() => w.service.exportConfig({ includeSecrets: true })).toThrow(
      expect.objectContaining({ code: 'SECRET_EXPORT_NOT_CONFIRMED' }),
    );
    expect(w.database.prepare('SELECT count(*) AS n FROM env_secret_audit').get()).toEqual({
      n: 0,
    });

    const snapshot = w.service.exportConfig({ includeSecrets: true, confirm: true });
    expect(snapshot.secrets).toBe('plaintext');
    const text = JSON.stringify(snapshot);
    for (const secret of SECRET_VALUES) expect(text).toContain(secret);
    expect(
      w.database.prepare('SELECT key, actor, action FROM env_secret_audit ORDER BY key').all(),
    ).toEqual([
      { key: 'API_TOKEN', actor: 'tester', action: 'export' },
      { key: 'DB_PASSWORD', actor: 'tester', action: 'export' },
    ]);
  });
});

describe('validateSnapshot', () => {
  it('accepts an export of the current configuration and reports counts', () => {
    const w = world();
    const report = w.service.validateSnapshot(w.service.exportConfig());
    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.schemaVersion).toBe(1);
    expect(report.counts['projects']).toBe(1);
    expect(report.counts['env_variables']).toBe(4);
  });

  it('accepts the JSON text of a snapshot', () => {
    const w = world();
    expect(w.service.validateSnapshot(JSON.stringify(w.service.exportConfig())).valid).toBe(true);
  });

  it('rejects invalid JSON, non-objects and foreign documents', () => {
    const w = world();
    expect(w.service.validateSnapshot('{not json').errors[0]).toMatch(/not valid JSON/);
    expect(w.service.validateSnapshot('[1,2]').valid).toBe(false);
    expect(w.service.validateSnapshot(42).valid).toBe(false);
    expect(w.service.validateSnapshot({ hello: 'world' }).valid).toBe(false);
  });

  it('rejects an unsupported schema version', () => {
    const w = world();
    const snapshot = clone(w.service.exportConfig());
    snapshot.schemaVersion = 99;
    const report = w.service.validateSnapshot(reseal(snapshot));
    expect(report.valid).toBe(false);
    expect(report.errors.join(' ')).toMatch(/Schema version 99 is not supported/);
  });

  it('rejects a tampered snapshot (checksum) and a missing checksum', () => {
    const w = world();
    const snapshot = clone(w.service.exportConfig());
    (snapshot.data['projects']?.[0] as Record<string, unknown>)['name'] = 'Changed';
    expect(w.service.validateSnapshot(snapshot).errors.join(' ')).toMatch(
      /checksum does not match/,
    );
    const noChecksum = { ...snapshot, checksum: '' };
    expect(w.service.validateSnapshot(noChecksum).errors.join(' ')).toMatch(/no checksum/);
  });

  it('rejects missing tables, unknown columns and wrong column types', () => {
    const w = world();
    const base = clone(w.service.exportConfig());

    const missing = clone(base);
    delete missing.data['actions'];
    expect(w.service.validateSnapshot(reseal(missing)).errors.join(' ')).toMatch(
      /Table actions is missing/,
    );

    const extra = clone(base);
    (extra.data['projects']?.[0] as Record<string, unknown>)['surprise'] = 1;
    expect(w.service.validateSnapshot(reseal(extra)).errors.join(' ')).toMatch(
      /columns this version does not know/,
    );

    const typed = clone(base);
    (typed.data['projects']?.[0] as Record<string, unknown>)['favorite'] = 'yes';
    expect(w.service.validateSnapshot(reseal(typed)).errors.join(' ')).toMatch(
      /favorite has an invalid value/,
    );
  });

  it('rejects broken references and inconsistent scopes', () => {
    const w = world();
    const base = clone(w.service.exportConfig());

    const dangling = clone(base);
    (dangling.data['actions']?.[0] as Record<string, unknown>)['project_id'] = 'ghost';
    expect(w.service.validateSnapshot(reseal(dangling)).errors.join(' ')).toMatch(
      /project_id refers to a missing projects record/,
    );

    const scope = clone(base);
    const scoped = scope.data['env_profiles']?.find((row) => row['scope'] === 'project');
    (scoped as Record<string, unknown>)['scope_id'] = 'ghost';
    expect(w.service.validateSnapshot(reseal(scope)).errors.join(' ')).toMatch(/scope owner/);

    const cycle = clone(base);
    const profiles = cycle.data['env_profiles'] ?? [];
    const dev = profiles.find((row) => row['name'] === 'dev') as Record<string, unknown>;
    profiles.push({ ...dev, id: 'loop-b', name: 'loop-b', parent_id: dev['id'] });
    dev['parent_id'] = 'loop-b';
    expect(w.service.validateSnapshot(reseal(cycle)).errors.join(' ')).toMatch(
      /inheritance contains a cycle/,
    );
  });

  it('rejects two active application profiles and unusable editor definitions', () => {
    const w = world();
    const base = clone(w.service.exportConfig());
    const twoActive = clone(base);
    for (const row of twoActive.data['app_profiles'] ?? []) row['is_active'] = 1;
    expect(w.service.validateSnapshot(reseal(twoActive)).errors.join(' ')).toMatch(
      /more than one profile is active/,
    );

    const badEditor = clone(base);
    (badEditor.data['external_editors']?.[0] as Record<string, unknown>)['args_template_json'] = [
      '--wait',
    ];
    expect(w.service.validateSnapshot(reseal(badEditor)).errors.join(' ')).toMatch(
      /invalid executable or arguments/,
    );
  });

  it('rejects an oversized snapshot', () => {
    const w = world({ maxSnapshotBytes: 500 });
    expect(w.service.validateSnapshot(w.service.exportConfig()).errors.join(' ')).toMatch(
      /larger than the allowed size/,
    );
    expect(w.service.validateSnapshot('x'.repeat(600)).errors.join(' ')).toMatch(
      /larger than the allowed size/,
    );
  });

  it('lets the database veto what structure checks cannot see (duplicate names)', () => {
    const w = world();
    const snapshot = clone(w.service.exportConfig());
    const projects = snapshot.data['projects'] ?? [];
    projects.push({ ...(projects[0] as Record<string, unknown>), id: 'dup-project' }); // same repo_path
    const report = w.service.validateSnapshot(reseal(snapshot));
    expect(report.valid).toBe(false);
    expect(report.errors.join(' ')).toMatch(/unique problem in table projects/);
  });

  it('never leaks secret values in errors or warnings', () => {
    const w = world();
    const secrets = clone(w.service.exportConfig({ includeSecrets: true, confirm: true }));
    expect(secrets.secrets).toBe('plaintext');

    // 1. Declared "no secrets" yet a secret value is present.
    const declaredNone = clone(secrets);
    declaredNone.secrets = 'none';
    // 2. A secret value in a column of the wrong type.
    const wrongType = clone(secrets);
    const secretRow = wrongType.data['env_variables']?.find(
      (row) => row['key'] === 'API_TOKEN',
    ) as Record<string, unknown>;
    secretRow['value'] = { nested: SECRET_VALUES[0] };
    // 3. Unknown extra column named like the secret + a broken reference.
    const extra = clone(secrets);
    (extra.data['env_variables']?.[0] as Record<string, unknown>)[SECRET_VALUES[1]] =
      SECRET_VALUES[1];
    (extra.data['env_variables']?.[1] as Record<string, unknown>)['profile_id'] = SECRET_VALUES[0];
    // 4. Garbage text containing a secret.
    const garbage = `{"secret":"${SECRET_VALUES[0]}", broken`;

    for (const candidate of [declaredNone, wrongType, extra, garbage]) {
      const report = w.service.validateSnapshot(candidate);
      expect(report.valid).toBe(false);
      const text = JSON.stringify(report);
      for (const secret of SECRET_VALUES) expect(text).not.toContain(secret);
    }
    const thrown = (() => {
      try {
        w.service.previewRestore(wrongType);
      } catch (error) {
        return JSON.stringify({
          message: (error as Error).message,
          report: (error as SnapshotInvalidError).report,
        });
      }
      return '';
    })();
    expect(thrown).not.toBe('');
    for (const secret of SECRET_VALUES) expect(thrown).not.toContain(secret);
  });

  it('warns about project paths missing on this machine without failing', () => {
    const w = world({ pathExists: () => false });
    const report = w.service.validateSnapshot(w.service.exportConfig());
    expect(report.valid).toBe(true);
    expect(report.warnings.join(' ')).toMatch(/1 project path\(s\) do not exist/);
  });
});

describe('previewRestore / restore', () => {
  /** Changes the live configuration so a restore has something to undo. */
  function drift(w: BackupWorld): void {
    w.database.prepare('DELETE FROM projects').run();
    w.database.prepare('DELETE FROM workflows').run();
    w.database.prepare("DELETE FROM app_profiles WHERE name = 'Work'").run();
    w.database.prepare("UPDATE app_settings SET value_json = '{}'").run();
    new EnvironmentsRepository(w.database, w.secretBox).createProfile({ name: 'extra' });
  }

  it('describes the consequences and issues a short-lived single-use token', () => {
    const w = world();
    const preview = w.service.previewRestore(w.service.exportConfig());
    expect(preview.token.length).toBeGreaterThan(20);
    expect(preview.expiresAt).toBe(w.clock.now + 5 * 60_000);
    expect(preview.impact.current['projects']).toBe(1);
    expect(preview.impact.incoming['projects']).toBe(1);
    expect(preview.impact.secrets).toEqual({ current: 2, incoming: 2, retained: 2, lost: 0 });
    const text = preview.consequences.join('\n');
    expect(text).toMatch(/replaced/);
    expect(text).toMatch(/never merged/);
    expect(text).toMatch(/not touched/);
    expect(text).toMatch(/no secret values/);
    expect(preview.requiresActiveRunsAcknowledgement).toBe(false);
  });

  it('restores a valid snapshot and brings back exactly the exported configuration (SC-009)', () => {
    const w = world();
    const before = configOf(w);
    const snapshot = w.service.exportConfig({ includeSecrets: true, confirm: true });
    drift(w);
    expect(configOf(w)).not.toEqual(before);

    const preview = w.service.previewRestore(snapshot);
    expect(preview.impact.current['projects']).toBe(0);
    expect(preview.impact.incoming['projects']).toBe(1);
    const result = w.service.restore(snapshot, { confirm: preview.token });

    expect(configOf(w)).toEqual(before);
    expect(result.counts['projects']).toBe(1);
    expect(result.preRestoreBackup).toContain(join(w.directory, 'backups', 'pre-restore-'));
  });

  it('restores a secret-free snapshot, keeping stored secret values of matching variables', () => {
    const w = world();
    const before = configOf(w);
    const snapshot = w.service.exportConfig(); // default export: no secrets
    drift(w);

    const preview = w.service.previewRestore(snapshot);
    expect(preview.impact.secrets).toMatchObject({ retained: 2, lost: 0 });
    const result = w.service.restore(snapshot, { confirm: preview.token });

    expect(result.retainedSecrets).toBe(2);
    expect(configOf(w)).toEqual(before);
  });

  it('restores into a different installation (new database, new secret key)', () => {
    const source = world();
    const snapshot = source.service.exportConfig({ includeSecrets: true, confirm: true });
    const before = configOf(source);

    const target = world();
    target.database.prepare('DELETE FROM projects').run();
    const preview = target.service.previewRestore(snapshot);
    target.service.restore(snapshot, { confirm: preview.token });

    expect(configOf(target)).toEqual(before);
  });

  it('never merges: records that are not in the snapshot disappear', () => {
    const w = world();
    const snapshot = w.service.exportConfig();
    new EnvironmentsRepository(w.database, w.secretBox).createProfile({ name: 'only-live' });
    const preview = w.service.previewRestore(snapshot);
    w.service.restore(snapshot, { confirm: preview.token });
    expect(
      w.database.prepare("SELECT name FROM env_profiles WHERE name = 'only-live'").all(),
    ).toEqual([]);
  });

  it('restores a snapshot exported before the workspace DAG columns existed, with legacy defaults', () => {
    const w = world();
    const snapshot = clone(w.service.exportConfig());
    const added: Record<string, string[]> = {
      workspaces: ['max_concurrency', 'failure_policy', 'graph_revision'],
      workspace_members: [
        'label',
        'timeout_ms',
        'retry_json',
        'on_error',
        'enabled',
        'pos_x',
        'pos_y',
      ],
      workspace_dependencies: ['condition'],
    };
    for (const [table, names] of Object.entries(added)) {
      for (const row of snapshot.data[table] ?? []) {
        for (const name of names) delete (row as Record<string, unknown>)[name];
      }
    }
    const before = configOf(w);
    const old = reseal(snapshot);

    expect(w.service.validateSnapshot(old).valid).toBe(true);
    const preview = w.service.previewRestore(old);
    w.service.restore(old, { confirm: preview.token });

    const restored = w.repository.readTables({ secrets: 'plaintext' });
    expect(restored['workspaces']?.[0]).toMatchObject({
      max_concurrency: null,
      failure_policy: 'continue',
      graph_revision: 0,
    });
    expect(restored['workspace_members']?.[0]).toMatchObject({
      label: null,
      on_error: 'fail',
      enabled: 1,
      pos_x: null,
    });
    expect(restored['workspace_dependencies']?.[0]).toMatchObject({ condition: 'on_ready' });
    expect(restored['projects']).toEqual((before as Record<string, unknown>)['projects']);
  });

  it('leaves execution history and project files alone', () => {
    const w = world();
    mkdirSync(w.projectDirectory, { recursive: true });
    writeFileSync(join(w.projectDirectory, 'keep.txt'), 'precious');
    w.database
      .prepare(
        `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
         VALUES ('e1', ?, ?, 'start', 'succeeded', '{}', 1)`,
      )
      .run(w.projectId, w.actionId);
    const snapshot = w.service.exportConfig();
    const preview = w.service.previewRestore(snapshot);
    w.service.restore(snapshot, { confirm: preview.token });
    expect(w.database.prepare('SELECT id FROM executions').all()).toEqual([{ id: 'e1' }]);
    expect(readFileSync(join(w.projectDirectory, 'keep.txt'), 'utf8')).toBe('precious');
  });

  describe('confirmation', () => {
    it('requires a token', () => {
      const w = world();
      const snapshot = w.service.exportConfig();
      expect(() => w.service.restore(snapshot, { confirm: '' })).toThrow(
        expect.objectContaining({ code: 'CONFIRMATION_REQUIRED' }),
      );
      expect(() => w.service.restore(snapshot, { confirm: 'made-up' })).toThrow(
        ConfirmationInvalidError,
      );
    });

    it('rejects an expired token', () => {
      const w = world({ previewTtlMs: 1000 });
      const snapshot = w.service.exportConfig();
      const preview = w.service.previewRestore(snapshot);
      w.clock.now += 1001;
      expect(() => w.service.restore(snapshot, { confirm: preview.token })).toThrow(
        expect.objectContaining({ reason: 'expired' }),
      );
    });

    it('rejects a reused token and changes nothing the second time', () => {
      const w = world();
      const snapshot = w.service.exportConfig();
      const preview = w.service.previewRestore(snapshot);
      w.service.restore(snapshot, { confirm: preview.token });
      drift(w);
      const after = configOf(w);
      expect(() => w.service.restore(snapshot, { confirm: preview.token })).toThrow(
        expect.objectContaining({ reason: 'used' }),
      );
      expect(configOf(w)).toEqual(after);
    });

    it('rejects a token issued for a different snapshot', () => {
      const w = world();
      const previewed = w.service.exportConfig();
      const other = clone(previewed);
      (other.data['projects']?.[0] as Record<string, unknown>)['name'] = 'Another';
      const preview = w.service.previewRestore(previewed);
      const before = configOf(w);
      expect(() => w.service.restore(reseal(other), { confirm: preview.token })).toThrow(
        expect.objectContaining({ reason: 'mismatch' }),
      );
      expect(configOf(w)).toEqual(before);
    });

    it('does not issue a token for an invalid snapshot', () => {
      const w = world();
      expect(() => w.service.previewRestore({ nope: true })).toThrow(SnapshotInvalidError);
    });
  });

  describe('failure keeps the previous state', () => {
    it('rolls back everything when a step fails midway (fault injected after "actions")', () => {
      const w = world({
        afterRestoreTable: (table) => {
          if (table === 'actions') throw new Error('disk on fire');
        },
      });
      const before = configOf(w);
      const counts = w.repository.countRows();
      const snapshot = clone(w.service.exportConfig());
      // A snapshot that differs from the live state, so a half-applied restore would be visible.
      (snapshot.data['projects']?.[0] as Record<string, unknown>)['name'] = 'Different';
      const sealed = reseal(snapshot);
      const preview = w.service.previewRestore(sealed);

      let failure: unknown;
      try {
        w.service.restore(sealed, { confirm: preview.token });
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(RestoreFailedError);
      expect((failure as Error).message).toMatch(/previous configuration was kept unchanged/);
      expect((failure as Error).message).not.toContain('disk on fire');
      expect(w.repository.countRows()).toEqual(counts);
      expect(configOf(w)).toEqual(before);
      expect(() => w.database.exec('BEGIN; ROLLBACK;')).not.toThrow();
      // The safety copy exists and the failed attempt consumed the token.
      expect(w.service.listBackups().map((file) => file.kind)).toEqual(['pre-restore']);
      expect(() => w.service.restore(sealed, { confirm: preview.token })).toThrow(
        ConfirmationInvalidError,
      );
    });

    it('does not touch anything when the safety copy cannot be written', () => {
      const w = world();
      // The backup "directory" is a regular file: creating it fails.
      const blocker = join(w.directory, 'blocker');
      writeFileSync(blocker, 'x');
      const failing = world({ backupDirectory: join(blocker, 'sub') });
      const snapshot = failing.service.exportConfig();
      failing.database.prepare('DELETE FROM projects').run();
      const before = configOf(failing);
      const preview = failing.service.previewRestore(snapshot);

      expect(() => failing.service.restore(snapshot, { confirm: preview.token })).toThrow(
        expect.objectContaining({ code: 'BACKUP_WRITE_FAILED' }),
      );
      expect(configOf(failing)).toEqual(before);
    });

    it('writes the previous configuration to a pre-restore file that can undo the restore', () => {
      const w = world();
      const original = configOf(w);
      const snapshot = clone(w.service.exportConfig());
      (snapshot.data['projects']?.[0] as Record<string, unknown>)['name'] = 'Renamed';
      const sealed = reseal(snapshot);
      const preview = w.service.previewRestore(sealed);
      const result = w.service.restore(sealed, { confirm: preview.token });
      expect((w.database.prepare('SELECT name FROM projects').get() as { name: string }).name).toBe(
        'Renamed',
      );

      // The copy never holds cleartext secrets...
      const text = readFileSync(result.preRestoreBackup, 'utf8');
      for (const secret of SECRET_VALUES) expect(text).not.toContain(secret);
      // ...yet restoring it brings the old configuration back, secrets included.
      const back = w.service.previewRestore(text);
      w.service.restore(text, { confirm: back.token });
      expect(configOf(w)).toEqual(original);
    });
  });

  describe('active executions', () => {
    function startExecution(w: BackupWorld): void {
      w.database
        .prepare(
          `INSERT INTO executions (id, project_id, action_id, action_name, state, command_json, queued_at)
           VALUES ('running-1', ?, ?, 'start', 'running', '{}', 1)`,
        )
        .run(w.projectId, w.actionId);
    }

    it('warns in the preview and refuses to restore without explicit acknowledgement', () => {
      const w = world();
      startExecution(w);
      const snapshot = w.service.exportConfig();
      const preview = w.service.previewRestore(snapshot);
      expect(preview.requiresActiveRunsAcknowledgement).toBe(true);
      expect(preview.activeRuns).toEqual({ executions: 1, workflowRuns: 0 });
      expect(preview.consequences.join(' ')).toMatch(/1 execution and 0 workflow runs are active/);

      const before = configOf(w);
      expect(() => w.service.restore(snapshot, { confirm: preview.token })).toThrow(
        ActiveRunsError,
      );
      expect(configOf(w)).toEqual(before);
      // The refusal did not burn the confirmation.
      const result = w.service.restore(snapshot, {
        confirm: preview.token,
        acknowledgeActiveRuns: true,
      });
      expect(result.counts['projects']).toBe(1);
      // The running execution record was not stopped or removed.
      expect(
        w.database.prepare("SELECT state FROM executions WHERE id = 'running-1'").get(),
      ).toEqual({
        state: 'running',
      });
    });

    it('also counts active workflow runs', () => {
      const w = world();
      w.database
        .prepare(
          `INSERT INTO workflow_runs (id, workflow_id, workflow_name, definition_json, state, queued_at)
           VALUES ('r1', 'wf', 'wf', '{}', 'running', 1)`,
        )
        .run();
      const snapshot = w.service.exportConfig();
      const preview = w.service.previewRestore(snapshot);
      expect(preview.activeRuns.workflowRuns).toBe(1);
      expect(() => w.service.restore(snapshot, { confirm: preview.token })).toThrow(
        ActiveRunsError,
      );
    });
  });
});

describe('backup files', () => {
  it('creates secret-free backups, lists them newest first and reads them back for restore', () => {
    const w = world();
    const first = w.service.createBackup();
    w.clock.now += 5000;
    const second = w.service.createBackup();
    expect(first.kind).toBe('backup');
    expect(first.name).toMatch(/^backup-\d{8}T\d{9}Z\.json$/);
    expect(w.service.listBackups().map((file) => file.name)).toEqual(
      [second.name, first.name].sort().reverse(),
    );

    const text = w.service.readBackup(first.name);
    for (const secret of SECRET_VALUES) expect(text).not.toContain(secret);
    expect(w.service.validateSnapshot(text).valid).toBe(true);
  });

  it('never creates two files with the same name and rejects unsafe names', () => {
    const w = world();
    const one = w.service.createBackup();
    const two = w.service.createBackup(); // same clock tick
    expect(two.name).not.toBe(one.name);
    for (const name of [
      '../secret.key',
      'backup-../x.json',
      '/etc/passwd',
      'other.json',
      'backup-x.txt',
    ]) {
      expect(() => w.service.readBackup(name)).toThrow(
        expect.objectContaining({ code: 'BACKUP_NOT_FOUND' }),
      );
    }
    expect(w.service.listBackups()).toHaveLength(2);
  });
});
