import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  BACKUP_EXCLUDED_DATA,
  BackupApplyError,
  BackupsRepository,
  type SecretsMode,
} from '@dwp/storage';
import {
  ActiveRunsError,
  BackupError,
  ConfirmationInvalidError,
  RestoreFailedError,
  SnapshotInvalidError,
} from './errors';
import {
  computeChecksum,
  CURRENT_SCHEMA_VERSION,
  SNAPSHOT_FORMAT,
  validateSnapshot,
  type ConfigSnapshot,
  type ValidationReport,
} from './snapshot';

const BACKUP_NAME = /^(backup|pre-restore)-[A-Za-z0-9TZ._-]+\.json$/;
const DEFAULT_PREVIEW_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

export interface BackupServiceDeps {
  repository: BackupsRepository;
  /** Directory for backup files (`backup-*.json`, `pre-restore-*.json`); created on demand. */
  backupDirectory: string;
  /** Who is acting, recorded in the secret audit of an export with secrets. Default "local-user". */
  actor?: () => string;
  now?: () => number;
  /** How long a restore confirmation stays valid. Default 5 minutes. */
  previewTtlMs?: number;
  /** Largest snapshot accepted (bytes of JSON). Default 32 MiB. */
  maxSnapshotBytes?: number;
  /** Used only to warn about project paths missing on this machine. Default: node:fs. */
  pathExists?: (path: string) => boolean;
  /** Test hook: called after each table was filled during restore (inside the transaction). */
  afterRestoreTable?: (table: string) => void;
}

export interface ExportConfigOptions {
  /** Secrets are omitted unless this is exactly true AND `confirm` is true. */
  includeSecrets?: boolean;
  /** Explicit confirmation required to export secrets in cleartext (audited). */
  confirm?: boolean;
  actor?: string;
}

export interface BackupFileInfo {
  name: string;
  kind: 'backup' | 'pre-restore';
  sizeBytes: number;
  createdAt: number;
}

export interface RestoreImpact {
  current: Record<string, number>;
  incoming: Record<string, number>;
  secrets: { current: number; incoming: number; retained: number; lost: number };
}

export interface RestorePreview {
  /** Single-use confirmation bound to this snapshot's checksum; expires quickly. */
  token: string;
  expiresAt: number;
  checksum: string;
  report: ValidationReport;
  impact: RestoreImpact;
  consequences: string[];
  activeRuns: { executions: number; workflowRuns: number };
  requiresActiveRunsAcknowledgement: boolean;
}

export interface RestoreRequest {
  /** The `token` of `previewRestore` for the same snapshot. */
  confirm: string;
  /** Required when executions or workflow runs are active. */
  acknowledgeActiveRuns?: boolean;
}

export interface RestoreResult {
  restoredAt: number;
  counts: Record<string, number>;
  retainedSecrets: number;
  /** Absolute path of the copy of the previous configuration written before replacing it. */
  preRestoreBackup: string;
  warnings: string[];
}

interface PendingConfirmation {
  checksum: string;
  expiresAt: number;
  used: boolean;
}

function timestampForFile(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:.]/g, '');
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Configuration export, validation and restore.
 *
 * Scope: only configuration tables (see `BACKUP_TABLES`); execution history, logs, events and
 * other runtime state are neither exported nor replaced. Export omits secret values unless the
 * caller opts in and confirms. Restore is a snapshot REPLACEMENT (no merge): it needs the token
 * of a preview of the same snapshot, copies the current configuration to `pre-restore-*.json`
 * first, and replaces everything in one database transaction that rolls back on any failure.
 */
export class BackupService {
  private readonly deps: BackupServiceDeps;
  private readonly confirmations = new Map<string, PendingConfirmation>();

  constructor(deps: BackupServiceDeps) {
    this.deps = deps;
  }

  // --- export ---------------------------------------------------------------------------------

  exportConfig(options: ExportConfigOptions = {}): ConfigSnapshot {
    const includeSecrets = options.includeSecrets === true;
    if (includeSecrets && options.confirm !== true) {
      throw new BackupError(
        'SECRET_EXPORT_NOT_CONFIRMED',
        'Exporting secret values requires explicit confirmation.',
      );
    }
    return this.build(includeSecrets ? 'plaintext' : 'none', options.actor ?? this.actor());
  }

  /** Writes a secret-free snapshot to the backup directory. */
  createBackup(): BackupFileInfo {
    return this.writeSnapshotFile('backup', this.build('none', this.actor()));
  }

  listBackups(): BackupFileInfo[] {
    let names: string[];
    try {
      names = readdirSync(this.deps.backupDirectory);
    } catch {
      return [];
    }
    return names
      .filter((name) => BACKUP_NAME.test(name))
      .map((name) => this.describeFile(name))
      .sort(
        (left, right) => right.createdAt - left.createdAt || right.name.localeCompare(left.name),
      );
  }

  /** The raw JSON text of a backup file, ready for `previewRestore`. */
  readBackup(name: string): string {
    if (!BACKUP_NAME.test(name) || name.includes('..')) {
      throw new BackupError('BACKUP_NOT_FOUND', 'Backup file not found.');
    }
    const path = join(this.deps.backupDirectory, name);
    try {
      if (statSync(path).size > this.maxBytes()) {
        throw new BackupError('BACKUP_NOT_FOUND', 'Backup file is larger than the allowed size.');
      }
      return readFileSync(path, 'utf8');
    } catch (error) {
      if (error instanceof BackupError) throw error;
      throw new BackupError('BACKUP_NOT_FOUND', 'Backup file not found.');
    }
  }

  // --- validation -----------------------------------------------------------------------------

  /**
   * Checks structure, schema version, references, checksum and size, then applies the snapshot
   * in a transaction that is always rolled back to confirm the database accepts it. Messages
   * never reveal secret values.
   */
  validateSnapshot(input: unknown): ValidationReport {
    return this.inspect(input).report;
  }

  // --- restore --------------------------------------------------------------------------------

  /**
   * Describes what restoring `input` would do and issues the single-use confirmation token.
   * Throws `SnapshotInvalidError` (with the report) for an unusable snapshot.
   */
  previewRestore(input: unknown): RestorePreview {
    const { report, snapshot } = this.inspect(input);
    if (!snapshot) throw new SnapshotInvalidError(report);

    const now = this.now();
    this.sweep(now);
    const token = randomBytes(24).toString('base64url');
    const expiresAt = now + (this.deps.previewTtlMs ?? DEFAULT_PREVIEW_TTL_MS);
    this.confirmations.set(token, { checksum: snapshot.checksum, expiresAt, used: false });

    const impact = this.impactOf(snapshot);
    const activeRuns = this.deps.repository.countActiveRuns();
    const hasActive = activeRuns.executions + activeRuns.workflowRuns > 0;
    return {
      token,
      expiresAt,
      checksum: snapshot.checksum,
      report,
      impact,
      consequences: this.describeConsequences(impact, snapshot.secrets, activeRuns),
      activeRuns,
      requiresActiveRunsAcknowledgement: hasActive,
    };
  }

  /**
   * Replaces the whole configuration with `input`. Requires the token from `previewRestore` of
   * the same snapshot. Nothing changes unless every step succeeds.
   */
  restore(input: unknown, request: RestoreRequest): RestoreResult {
    if (typeof request.confirm !== 'string' || request.confirm === '') {
      throw new BackupError(
        'CONFIRMATION_REQUIRED',
        'Restore replaces the current configuration and needs the confirmation from a preview.',
      );
    }
    const now = this.now();
    const pending = this.confirmations.get(request.confirm);
    if (!pending) throw new ConfirmationInvalidError('unknown');
    if (pending.used) throw new ConfirmationInvalidError('used');
    if (now > pending.expiresAt) {
      this.confirmations.delete(request.confirm);
      throw new ConfirmationInvalidError('expired');
    }

    const { report, snapshot } = this.inspect(input);
    if (!snapshot) throw new SnapshotInvalidError(report);
    if (snapshot.checksum !== pending.checksum) throw new ConfirmationInvalidError('mismatch');

    const active = this.deps.repository.countActiveRuns();
    if (active.executions + active.workflowRuns > 0 && request.acknowledgeActiveRuns !== true) {
      throw new ActiveRunsError(active.executions, active.workflowRuns);
    }

    // Safety copy of the current state first; if it cannot be written nothing is touched.
    const previous = this.writeSnapshotFile('pre-restore', this.build('encrypted', this.actor()));
    const preRestoreBackup = join(this.deps.backupDirectory, previous.name);

    pending.used = true;
    let result: { counts: Record<string, number>; retainedSecrets: number };
    try {
      result = this.deps.repository.replaceTables(snapshot.data, {
        secrets: snapshot.secrets,
        ...(this.deps.afterRestoreTable ? { afterTable: this.deps.afterRestoreTable } : {}),
      });
    } catch (error) {
      throw new RestoreFailedError(
        preRestoreBackup,
        error instanceof BackupApplyError ? error.message.replace(/\.$/, '') : 'unexpected error',
      );
    }
    return {
      restoredAt: this.now(),
      counts: result.counts,
      retainedSecrets: result.retainedSecrets,
      preRestoreBackup,
      warnings: report.warnings,
    };
  }

  // --- internals ------------------------------------------------------------------------------

  private build(secrets: SecretsMode, actor: string): ConfigSnapshot {
    const data = this.deps.repository.readTables({ secrets, actor });
    return {
      format: SNAPSHOT_FORMAT,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date(this.now()).toISOString(),
      secrets,
      excludes: [...BACKUP_EXCLUDED_DATA],
      data,
      checksum: computeChecksum({ schemaVersion: CURRENT_SCHEMA_VERSION, secrets, data }),
    };
  }

  private inspect(input: unknown): { report: ValidationReport; snapshot: ConfigSnapshot | null } {
    const outcome = validateSnapshot(input, {
      maxBytes: this.maxBytes(),
      pathExists: this.deps.pathExists ?? existsSync,
    });
    if (!outcome.snapshot) return outcome;

    // Trial run against the live schema (constraints, unique names, decryptable secrets).
    try {
      this.deps.repository.replaceTables(outcome.snapshot.data, {
        secrets: outcome.snapshot.secrets,
        dryRun: true,
      });
    } catch (error) {
      outcome.report.errors.push(
        error instanceof BackupApplyError
          ? error.message
          : 'The snapshot could not be applied to the current database.',
      );
      outcome.report.valid = false;
      return { report: outcome.report, snapshot: null };
    }
    return outcome;
  }

  private impactOf(snapshot: ConfigSnapshot): RestoreImpact {
    const repository = this.deps.repository;
    const incoming: Record<string, number> = {};
    for (const [table, rows] of Object.entries(snapshot.data)) incoming[table] = rows.length;

    const currentKeys = repository.currentSecretKeys();
    const incomingSecrets = new Map<string, boolean>();
    for (const row of snapshot.data['env_variables'] ?? []) {
      if (row['is_secret'] === 1) {
        incomingSecrets.set(
          BackupsRepository.secretKeyOf(String(row['profile_id']), String(row['key'])),
          row['value'] !== null,
        );
      }
    }
    let retained = 0;
    let lost = 0;
    for (const key of currentKeys) {
      const incomingHasValue = incomingSecrets.get(key);
      if (incomingHasValue === undefined) lost += 1;
      else if (snapshot.secrets === 'none') retained += 1;
      else if (!incomingHasValue) lost += 1;
    }
    return {
      current: repository.countRows(),
      incoming,
      secrets: {
        current: currentKeys.size,
        incoming: incomingSecrets.size,
        retained,
        lost,
      },
    };
  }

  private describeConsequences(
    impact: RestoreImpact,
    secrets: SecretsMode,
    active: { executions: number; workflowRuns: number },
  ): string[] {
    const count = (table: string): number => impact.current[table] ?? 0;
    const incoming = (table: string): number => impact.incoming[table] ?? 0;
    const lines = [
      `All current configuration will be replaced: ${plural(count('projects'), 'project')}, ` +
        `${plural(count('actions'), 'action')}, ${plural(count('env_profiles'), 'environment profile')}, ` +
        `${plural(count('workspaces'), 'workspace')}, ${plural(count('workflows'), 'workflow')}, ` +
        `${plural(count('app_profiles'), 'application profile')} and ${plural(count('external_editors'), 'editor')} ` +
        `now present are removed.`,
      `The snapshot puts in their place: ${plural(incoming('projects'), 'project')}, ` +
        `${plural(incoming('actions'), 'action')}, ${plural(incoming('env_profiles'), 'environment profile')}, ` +
        `${plural(incoming('workspaces'), 'workspace')}, ${plural(incoming('workflows'), 'workflow')}.`,
      'Configurations are replaced, never merged.',
      'Execution history, logs and events are kept; project files on disk are not touched and running processes are not stopped.',
      `A copy of the current configuration is saved to ${this.deps.backupDirectory} before anything is replaced.`,
    ];
    if (secrets === 'none' && impact.secrets.incoming + impact.secrets.current > 0) {
      lines.push(
        `Secrets: this snapshot carries no secret values. ${plural(impact.secrets.retained, 'stored value')} ` +
          `for matching variables are kept; ${plural(impact.secrets.lost, 'stored value')} will be lost.`,
      );
    } else if (impact.secrets.lost > 0) {
      lines.push(`${plural(impact.secrets.lost, 'stored secret value')} will be lost.`);
    }
    if (active.executions + active.workflowRuns > 0) {
      lines.push(
        `${plural(active.executions, 'execution')} and ${plural(active.workflowRuns, 'workflow run')} are active; ` +
          'restoring while they run needs explicit acknowledgement and may leave them without configuration.',
      );
    }
    return lines;
  }

  private writeSnapshotFile(
    kind: 'backup' | 'pre-restore',
    snapshot: ConfigSnapshot,
  ): BackupFileInfo {
    const directory = this.deps.backupDirectory;
    const stamp = timestampForFile(this.now());
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      let name = `${kind}-${stamp}.json`;
      for (let suffix = 1; existsSync(join(directory, name)); suffix += 1) {
        name = `${kind}-${stamp}-${suffix}.json`;
      }
      const target = join(directory, name);
      const temporary = `${target}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify(snapshot, null, 2), { mode: 0o600, flag: 'wx' });
        renameSync(temporary, target);
      } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
      }
      return this.describeFile(name);
    } catch {
      throw new BackupError(
        'BACKUP_WRITE_FAILED',
        'The backup file could not be written (check free disk space and folder permissions); nothing was changed.',
      );
    }
  }

  private describeFile(name: string): BackupFileInfo {
    const stats = statSync(join(this.deps.backupDirectory, name));
    return {
      name,
      kind: name.startsWith('pre-restore-') ? 'pre-restore' : 'backup',
      sizeBytes: stats.size,
      createdAt: Math.round(stats.mtimeMs),
    };
  }

  private sweep(now: number): void {
    for (const [token, entry] of this.confirmations) {
      if (now > entry.expiresAt + 60_000) this.confirmations.delete(token);
    }
  }

  private maxBytes(): number {
    return this.deps.maxSnapshotBytes ?? DEFAULT_MAX_SNAPSHOT_BYTES;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private actor(): string {
    return this.deps.actor ? this.deps.actor() : 'local-user';
  }
}
