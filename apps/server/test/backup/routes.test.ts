import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BackupFileListDto,
  ConfigSnapshotDto,
  RestorePreviewDto,
  RestoreResultDto,
  ValidationReportDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 40_000, hookTimeout: 40_000 });

/** Distinct, unmistakable values: the scans below look for these exact strings. */
const SECRETS = {
  DB_PASSWORD: 'S3cr3t-Pa55w0rd-9f3a1c',
  API_TOKEN: 'tok_live_SECOND_77bb42e1',
} as const;
const SECRET_VALUES = Object.values(SECRETS);

describe('configuration backup API routes', () => {
  let fixture: ApiFixture;
  let envProfileId: string;
  let workspaceId: string;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
    const profile = await api('POST', '/api/v1/env-profiles', { name: 'prod' });
    expect(profile.statusCode, profile.body).toBe(201);
    envProfileId = profile.json().data.id as string;
    const variables = await api('PUT', `/api/v1/env-profiles/${envProfileId}/variables`, {
      variables: [
        { key: 'DB_PASSWORD', value: SECRETS.DB_PASSWORD, secret: true },
        { key: 'API_TOKEN', value: SECRETS.API_TOKEN, secret: true },
        { key: 'REGION', value: 'eu-west-1' },
      ],
    });
    expect(variables.statusCode, variables.body).toBe(200);
    const workspace = await api('POST', '/api/v1/workspaces', { name: 'Stack' });
    workspaceId = workspace.json().data.id as string;
    await api('POST', '/api/v1/profiles', { name: 'Focus', settings: { theme: 'dark' } });
    await api('POST', '/api/v1/editors/config', { name: 'Edit', executable: process.execPath });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await fixture.close();
  });

  async function exportConfig(): Promise<ConfigSnapshotDto> {
    const response = await api('GET', '/api/v1/config/export');
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as ConfigSnapshotDto;
  }

  async function preview(snapshot: unknown): Promise<RestorePreviewDto> {
    const response = await api('POST', '/api/v1/config/restore/preview', { snapshot });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as RestorePreviewDto;
  }

  /** Changes the configuration so a restore of an earlier export is observable. */
  async function driftConfiguration(): Promise<void> {
    expect((await api('DELETE', `/api/v1/workspaces/${workspaceId}`)).statusCode).toBe(204);
    await api('POST', '/api/v1/env-profiles', { name: 'added-later' });
    await api('PUT', `/api/v1/env-profiles/${envProfileId}/variables/REGION`, {
      value: 'us-east-1',
    });
  }

  function expectNoSecrets(text: string, what: string): void {
    for (const value of SECRET_VALUES) expect(text, what).not.toContain(value);
  }

  describe('export', () => {
    it('contains no known secret value by default (SC-009) and is not cacheable', async () => {
      const response = await api('GET', '/api/v1/config/export');
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expectNoSecrets(response.body, 'default export');
      expectNoSecrets(JSON.stringify(response.headers), 'default export headers');
      const snapshot = response.json().data as ConfigSnapshotDto;
      expect(snapshot).toMatchObject({
        format: 'dwp-config-snapshot',
        schemaVersion: 1,
        secrets: 'none',
      });
      expect(snapshot.excludes.length).toBeGreaterThan(0);
      expect(Object.keys(snapshot.data)).toEqual(
        expect.arrayContaining(['projects', 'actions', 'env_profiles', 'env_variables']),
      );
      // The non-secret parts are exported with their values, the secrets without.
      const variables = snapshot.data['env_variables'] ?? [];
      expect(JSON.stringify(variables)).toContain('eu-west-1');
      expect(variables.some((row) => row['key'] === 'DB_PASSWORD')).toBe(true);
    });

    it('refuses secrets without confirm and releases them only with includeSecrets and confirm', async () => {
      const unconfirmed = await api('GET', '/api/v1/config/export?includeSecrets=true');
      const details = expectApiError(
        unconfirmed,
        412,
        'CONFIRMATION_REQUIRED',
        'CONFIRMATION_REQUIRED',
      );
      expect(details.requires).toBe('confirm');
      expectNoSecrets(unconfirmed.body, 'refused export');
      expectApiError(
        await api('GET', '/api/v1/config/export?includeSecrets=true&confirm=false'),
        412,
        'CONFIRMATION_REQUIRED',
      );
      // `confirm` alone does not opt in to secrets.
      const confirmOnly = await api('GET', '/api/v1/config/export?confirm=true');
      expect(confirmOnly.json().data.secrets).toBe('none');
      expectNoSecrets(confirmOnly.body, 'confirm only');

      const before = (await api('GET', '/api/v1/env-profiles/secret-audit')).json()
        .data as unknown[];
      const confirmed = await api('GET', '/api/v1/config/export?includeSecrets=true&confirm=true');
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      expect(confirmed.headers['cache-control']).toBe('no-store');
      expect(confirmed.json().data.secrets).toBe('plaintext');
      for (const value of SECRET_VALUES) expect(confirmed.body).toContain(value);
      const after = (await api('GET', '/api/v1/env-profiles/secret-audit')).json()
        .data as unknown[];
      expect(after.length).toBeGreaterThan(before.length);
    });

    it('rejects malformed flags', async () => {
      expectApiError(
        await api('GET', '/api/v1/config/export?includeSecrets=yes'),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('validate', () => {
    it('accepts a fresh export and reports the rows per table', async () => {
      const response = await api('POST', '/api/v1/config/validate', {
        snapshot: await exportConfig(),
      });
      expect(response.statusCode, response.body).toBe(200);
      const report = response.json().data as ValidationReportDto;
      expect(report).toMatchObject({ valid: true, schemaVersion: 1, secrets: 'none', errors: [] });
      expect(report.counts['projects']).toBe(1);
      expect(report.counts['workspaces']).toBe(1);
    });

    it('reports damaged snapshots as invalid (200) without echoing any value', async () => {
      const plaintext = (
        await api('GET', '/api/v1/config/export?includeSecrets=true&confirm=true')
      ).json().data as ConfigSnapshotDto;
      const variants: Record<string, unknown> = {
        'altered checksum': { ...plaintext, checksum: 'f'.repeat(64) },
        'unknown schema version': { ...plaintext, schemaVersion: 999 },
        'tampered data': {
          ...plaintext,
          data: {
            ...plaintext.data,
            env_variables: (plaintext.data['env_variables'] ?? []).map((row) => ({
              ...row,
              profile_id: null,
            })),
          },
        },
        'not a snapshot': 'definitely not a snapshot',
        'wrong format': { ...plaintext, format: 'something-else' },
        'missing data': { format: plaintext.format, schemaVersion: 1 },
      };
      for (const [name, snapshot] of Object.entries(variants)) {
        const response = await api('POST', '/api/v1/config/validate', { snapshot });
        expect(response.statusCode, `${name}: ${response.body}`).toBe(200);
        const report = response.json().data as ValidationReportDto;
        expect(report.valid, name).toBe(false);
        expect(report.errors.length, name).toBeGreaterThan(0);
        expectNoSecrets(response.body, name);
      }
      const unknownVersion = (
        await api('POST', '/api/v1/config/validate', {
          snapshot: variants['unknown schema version'],
        })
      ).json().data as ValidationReportDto;
      expect(unknownVersion.schemaVersion).toBe(999);
    });

    it('rejects a body that is not an object with a snapshot, and one that is too large', async () => {
      expectApiError(await api('POST', '/api/v1/config/validate', {}), 400, 'VALIDATION_FAILED');
      const huge = await api('POST', '/api/v1/config/validate', {
        snapshot: 'x'.repeat(35 * 1024 * 1024),
      });
      expectApiError(huge, 413, 'VALIDATION_FAILED', 'PAYLOAD_TOO_LARGE');
    });
  });

  describe('preview and restore', () => {
    it('restores exactly the exported configuration after a preview, keeping the secrets', async () => {
      const original = await exportConfig();
      await driftConfiguration();
      expect((await exportConfig()).checksum).not.toBe(original.checksum);

      const plan = await preview(original);
      expect(plan.checksum).toBe(original.checksum);
      expect(plan.report.valid).toBe(true);
      expect(plan.token.length).toBeGreaterThan(10);
      expect(plan.expiresAt).toBeGreaterThan(Date.now());
      expect(plan.consequences.length).toBeGreaterThan(0);
      expect(plan.impact.incoming['workspaces']).toBe(1);
      expect(plan.impact.current['workspaces']).toBe(0);
      expect(plan.impact.secrets).toMatchObject({ current: 2, incoming: 2, retained: 2, lost: 0 });
      expect(plan.activeRuns).toEqual({ executions: 0, workflowRuns: 0 });
      expect(plan.requiresActiveRunsAcknowledgement).toBe(false);
      expectNoSecrets(JSON.stringify(plan), 'preview');

      const response = await api('POST', '/api/v1/config/restore', {
        snapshot: original,
        token: plan.token,
      });
      expect(response.statusCode, response.body).toBe(200);
      const result = response.json().data as RestoreResultDto;
      expect(result.counts['workspaces']).toBe(1);
      expect(result.retainedSecrets).toBe(2);
      // A file name, not a path of the server's data directory.
      expect(result.preRestoreBackup).toMatch(/^pre-restore-[A-Za-z0-9TZ._-]+\.json$/);
      expectNoSecrets(response.body, 'restore result');

      expect((await exportConfig()).checksum).toBe(original.checksum);
      const workspaces = (await api('GET', '/api/v1/workspaces')).json().data as { id: string }[];
      expect(workspaces.map((workspace) => workspace.id)).toEqual([workspaceId]);
      const revealed = await api(
        'POST',
        `/api/v1/env-profiles/${envProfileId}/secrets/DB_PASSWORD/reveal`,
        { confirm: true },
      );
      expect(revealed.json().data.value).toBe(SECRETS.DB_PASSWORD);

      // The previous configuration was copied first and can be read back.
      const backups = (await api('GET', '/api/v1/config/backups')).json().data as BackupFileListDto;
      expect(backups.backups.find((file) => file.name === result.preRestoreBackup)).toMatchObject({
        kind: 'pre-restore',
      });
      const previous = await api('GET', `/api/v1/config/backups/${result.preRestoreBackup}`);
      expect(previous.statusCode, previous.body).toBe(200);
      expect(previous.headers['cache-control']).toBe('no-store');
      expectNoSecrets(previous.body, 'pre-restore copy');
    });

    it('refuses a token that was already used, never issued, or made for another snapshot', async () => {
      const original = await exportConfig();
      const plan = await preview(original);
      expect(
        (await api('POST', '/api/v1/config/restore', { snapshot: original, token: plan.token }))
          .statusCode,
      ).toBe(200);

      const reused = expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: original, token: plan.token }),
        412,
        'CONFIRMATION_REQUIRED',
        'CONFIRMATION_INVALID',
      );
      expect(reused.reason).toBe('used');
      const forged = expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: original, token: 'forged' }),
        412,
        'CONFIRMATION_REQUIRED',
        'CONFIRMATION_INVALID',
      );
      expect(forged.reason).toBe('unknown');

      // A token belongs to the snapshot that was previewed: another snapshot cannot use it.
      await api('POST', '/api/v1/workspaces', { name: 'Second' });
      const other = await exportConfig();
      expect(other.checksum).not.toBe(original.checksum);
      const otherPlan = await preview(other);
      const mismatch = expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: original, token: otherPlan.token }),
        412,
        'CONFIRMATION_REQUIRED',
        'CONFIRMATION_INVALID',
      );
      expect(mismatch.reason).toBe('mismatch');
      expect((await api('GET', '/api/v1/workspaces')).json().data).toHaveLength(2);

      expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: original }),
        400,
        'VALIDATION_FAILED',
      );
    });

    it('refuses an expired token', async () => {
      const original = await exportConfig();
      const plan = await preview(original);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(plan.expiresAt + 1000);
      const expired = expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: original, token: plan.token }),
        412,
        'CONFIRMATION_REQUIRED',
        'CONFIRMATION_INVALID',
      );
      expect(expired.reason).toBe('expired');
    });

    it('refuses to preview or restore an unusable snapshot, with a report that holds no values', async () => {
      const plaintext = (
        await api('GET', '/api/v1/config/export?includeSecrets=true&confirm=true')
      ).json().data as ConfigSnapshotDto;
      const damaged = { ...plaintext, schemaVersion: 42 };
      const response = await api('POST', '/api/v1/config/restore/preview', { snapshot: damaged });
      const details = expectApiError(response, 422, 'VALIDATION_FAILED', 'SNAPSHOT_INVALID');
      expect((details.report as ValidationReportDto).valid).toBe(false);
      expect((details.report as ValidationReportDto).schemaVersion).toBe(42);
      expectNoSecrets(response.body, 'invalid preview');

      const restore = await api('POST', '/api/v1/config/restore', {
        snapshot: damaged,
        token: 'whatever',
      });
      expect(restore.statusCode).toBeGreaterThanOrEqual(412);
      expectNoSecrets(restore.body, 'invalid restore');
      expect((await api('GET', '/api/v1/workspaces')).json().data).toHaveLength(1);
    });

    it('rolls back when the restore fails half way and keeps the previous configuration', async () => {
      const original = await exportConfig();
      await driftConfiguration();
      const drifted = await exportConfig();
      const plan = await preview(original);

      // Make the real replacement (not the dry run of the preview) fail after the first table.
      const repository = (
        fixture.server.projectsRuntime.backup as unknown as {
          deps: {
            repository: {
              replaceTables(
                tables: unknown,
                options?: { dryRun?: boolean; afterTable?: (table: string) => void },
              ): unknown;
            };
          };
        }
      ).deps.repository;
      const replaceTables = repository.replaceTables.bind(repository);
      repository.replaceTables = (tables, options = {}) =>
        options.dryRun === true
          ? replaceTables(tables, options)
          : replaceTables(tables, {
              ...options,
              afterTable: () => {
                throw new Error('simulated failure with S3cr3t-Pa55w0rd-9f3a1c inside');
              },
            });

      const response = await api('POST', '/api/v1/config/restore', {
        snapshot: original,
        token: plan.token,
      });
      const details = expectApiError(response, 500, 'INTERNAL_ERROR', 'RESTORE_FAILED');
      expect(details.previousConfigurationIntact).toBe(true);
      expect(details.preRestoreBackup).toMatch(/^pre-restore-/);
      expectNoSecrets(response.body, 'failed restore');

      // Nothing changed: same checksum as before the attempt, the deleted workspace is still gone.
      expect((await exportConfig()).checksum).toBe(drifted.checksum);
      expect((await api('GET', '/api/v1/workspaces')).json().data).toEqual([]);
    });

    it('blocks a restore while executions are active unless it is acknowledged', async () => {
      const original = await exportConfig();
      const actionId = await fixture.createAction('server', LONG_RUNNING_SCRIPT);
      const started = await api('POST', `/api/v1/actions/${actionId}/run`);
      const executionId = started.json().data.id as string;
      await waitUntil(async () => {
        const detail = await api('GET', `/api/v1/executions/${executionId}`);
        return detail.json().data.state === 'running';
      });

      // The action created above is part of the configuration: snapshot the current state.
      const current = await exportConfig();
      expect(current.checksum).not.toBe(original.checksum);
      const plan = await preview(current);
      expect(plan.activeRuns.executions).toBe(1);
      expect(plan.requiresActiveRunsAcknowledgement).toBe(true);
      expect(plan.consequences.join(' ')).toMatch(/active|running|execution/i);

      const blocked = expectApiError(
        await api('POST', '/api/v1/config/restore', { snapshot: current, token: plan.token }),
        409,
        'CONFLICT',
        'ACTIVE_RUNS',
      );
      expect(blocked).toMatchObject({ executions: 1, workflowRuns: 0 });
      // A refused restore does not spend the token: acknowledging it works with the same one.
      const acknowledged = await api('POST', '/api/v1/config/restore', {
        snapshot: current,
        token: plan.token,
        acknowledgeActiveRuns: true,
      });
      expect(acknowledged.statusCode, acknowledged.body).toBe(200);
      await api('POST', `/api/v1/executions/${executionId}/cancel`);
    });
  });

  describe('backup files', () => {
    it('writes a secret-free backup on demand, lists it and reads it back', async () => {
      const created = await api('POST', '/api/v1/config/backups');
      expect(created.statusCode, created.body).toBe(201);
      const file = created.json().data as { name: string; kind: string; sizeBytes: number };
      expect(file).toMatchObject({ kind: 'backup' });
      expect(file.sizeBytes).toBeGreaterThan(0);
      expect(file.name).toMatch(/^backup-/);

      const list = (await api('GET', '/api/v1/config/backups')).json().data as BackupFileListDto;
      expect(list.backups.map((entry) => entry.name)).toContain(file.name);

      const read = await api('GET', `/api/v1/config/backups/${file.name}`);
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json().data).toMatchObject({ format: 'dwp-config-snapshot', secrets: 'none' });
      expectNoSecrets(read.body, 'backup read');
      const onDisk = await readFile(join(fixture.dataDirectory, 'backups', file.name), 'utf8');
      expectNoSecrets(onDisk, 'backup file on disk');
    });

    it('never leaves a plaintext secret in any file under the data directory backups', async () => {
      const original = await exportConfig();
      const plan = await preview(original);
      await api('POST', '/api/v1/config/restore', { snapshot: original, token: plan.token });
      await api('POST', '/api/v1/config/backups');
      const directory = join(fixture.dataDirectory, 'backups');
      const names = await readdir(directory);
      expect(names.length).toBeGreaterThanOrEqual(2);
      for (const name of names) {
        expectNoSecrets(await readFile(join(directory, name), 'utf8'), name);
      }
    });

    it('rejects bad names and 404s a missing backup', async () => {
      expectApiError(
        await api('GET', '/api/v1/config/backups/..%2Fapp.db'),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('GET', '/api/v1/config/backups/notes.txt'),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('GET', '/api/v1/config/backups/backup-nothing-here.json'),
        404,
        'NOT_FOUND',
        'BACKUP_NOT_FOUND',
      );
    });
  });
});
