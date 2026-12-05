import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SecretBox } from './environments';

// ---------------------------------------------------------------------------------------------
// Snapshot scope
// ---------------------------------------------------------------------------------------------

export type BackupColumnKind = 'text' | 'integer' | 'real' | 'boolean' | 'json';

export interface BackupColumnSpec {
  readonly name: string;
  readonly kind: BackupColumnKind;
  readonly nullable: boolean;
  /**
   * A column added after snapshot schema version 1 shipped: a snapshot row may omit it, and the
   * import then stores `defaultValue` (what the column means for data from before it existed).
   */
  readonly optional?: boolean;
  readonly defaultValue?: string | number | null;
}

export interface BackupReferenceSpec {
  readonly column: string;
  readonly table: string;
  readonly referencedColumn: string;
  readonly nullable: boolean;
}

export interface BackupTableSpec {
  readonly name: string;
  readonly columns: readonly BackupColumnSpec[];
  readonly primaryKey: readonly string[];
  readonly references: readonly BackupReferenceSpec[];
}

/**
 * `name:kind`, `name:kind?` (nullable) or, for a column added later, `name:kind=default` /
 * `name:kind?=null` (import-optional; the default is stored, as text for `text` and `json`
 * columns, as a number for `integer`, `real` and `boolean`). `json` columns hold parsed JSON in a snapshot.
 */
function columns(...definitions: string[]): BackupColumnSpec[] {
  return definitions.map((definition) => {
    const [name, typeAndDefault] = definition.split(':') as [string, string];
    const at = typeAndDefault.indexOf('=');
    const rest = at === -1 ? typeAndDefault : typeAndDefault.slice(0, at);
    const nullable = rest.endsWith('?');
    const kind = (nullable ? rest.slice(0, -1) : rest) as BackupColumnKind;
    const base = { name, kind, nullable };
    if (at === -1) return base;
    const raw = typeAndDefault.slice(at + 1);
    const defaultValue =
      raw === 'null'
        ? null
        : kind === 'integer' || kind === 'real' || kind === 'boolean'
          ? Number(raw)
          : raw;
    return { ...base, optional: true, defaultValue };
  });
}

function ref(column: string, target: string, nullable = false): BackupReferenceSpec {
  const [table, referencedColumn] = target.split('.') as [string, string];
  return { column, table, referencedColumn, nullable };
}

/**
 * The configuration a snapshot carries, in dependency order (parents first). Everything else is
 * deliberately out of scope: execution history and attempts, execution/terminal logs and events,
 * workflow run history, managed-process registry, environment history and secret audit,
 * notifications, file backups and any other runtime or derived state. Restoring replaces exactly
 * these tables and leaves the excluded ones untouched.
 */
export const BACKUP_TABLES: readonly BackupTableSpec[] = [
  {
    name: 'app_settings',
    columns: columns('key:text', 'value_json:json', 'updated_at:integer'),
    primaryKey: ['key'],
    references: [],
  },
  {
    name: 'projects',
    columns: columns(
      'id:text',
      'name:text',
      'description:text',
      'repo_path:text',
      'project_type:text?',
      'language:text?',
      'framework:text?',
      'working_dir:text',
      'default_port:integer?',
      'tags_json:json',
      'favorite:boolean',
      'pinned:boolean',
      'archived:boolean',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [],
  },
  {
    name: 'project_modules',
    columns: columns(
      'id:text',
      'project_id:text',
      'name:text',
      'path:text',
      'kind:text',
      'default_port:integer?',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [ref('project_id', 'projects.id')],
  },
  {
    name: 'actions',
    columns: columns(
      'id:text',
      'project_id:text',
      'module_id:text?',
      'category:text',
      'name:text',
      'description:text',
      'executable:text',
      'args_json:json',
      'use_shell:boolean',
      'working_dir:text',
      'env_overrides_json:json',
      'port:integer?',
      'timeout_ms:integer?',
      'exec_mode:text',
      'pre_action_ids_json:json',
      'post_action_ids_json:json',
      'success_conditions_json:json',
      'failure_conditions_json:json',
      'retry_json:json',
      'output_dest:text',
      'confirm:boolean',
      'sort_order:integer',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [ref('project_id', 'projects.id'), ref('module_id', 'project_modules.id', true)],
  },
  {
    name: 'port_bindings',
    columns: columns(
      'id:text',
      'project_id:text',
      'action_id:text?',
      'port:integer',
      'label:text',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [ref('project_id', 'projects.id'), ref('action_id', 'actions.id', true)],
  },
  {
    name: 'env_profiles',
    columns: columns(
      'id:text',
      'name:text',
      'kind:text',
      'parent_id:text?',
      'scope:text',
      'scope_id:text?',
      'description:text',
      'env_files_json:json',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [ref('parent_id', 'env_profiles.id', true)],
  },
  {
    name: 'env_variables',
    columns: columns(
      'id:text',
      'profile_id:text',
      'key:text',
      'value:text?',
      'is_secret:boolean',
      'is_required:boolean',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [ref('profile_id', 'env_profiles.id')],
  },
  {
    name: 'env_action_profiles',
    columns: columns('action_id:text', 'profile_id:text'),
    primaryKey: ['action_id'],
    references: [ref('action_id', 'actions.id'), ref('profile_id', 'env_profiles.id')],
  },
  {
    name: 'workspaces',
    columns: columns(
      'id:text',
      'name:text',
      'description:text',
      'shared_env_profile_id:text?',
      'created_at:integer',
      'updated_at:integer',
      'max_concurrency:integer?=null',
      'failure_policy:text=continue',
      'graph_revision:integer=0',
    ),
    primaryKey: ['id'],
    references: [ref('shared_env_profile_id', 'env_profiles.id', true)],
  },
  {
    name: 'workspace_members',
    columns: columns(
      'id:text',
      'workspace_id:text',
      'project_id:text',
      'action_id:text?',
      'role:text',
      'readiness:text',
      'env_override_json:json',
      'sort_order:integer',
      'created_at:integer',
      'updated_at:integer',
      'label:text?=null',
      'timeout_ms:integer?=null',
      'retry_json:json?=null',
      'on_error:text=fail',
      'enabled:boolean=1',
      'pos_x:real?=null',
      'pos_y:real?=null',
    ),
    primaryKey: ['id'],
    references: [
      ref('workspace_id', 'workspaces.id'),
      ref('project_id', 'projects.id'),
      ref('action_id', 'actions.id', true),
    ],
  },
  {
    name: 'workspace_dependencies',
    columns: columns(
      'workspace_id:text',
      'member_id:text',
      'depends_on_member_id:text',
      'condition:text=on_ready',
    ),
    primaryKey: ['workspace_id', 'member_id', 'depends_on_member_id'],
    references: [
      ref('workspace_id', 'workspaces.id'),
      ref('member_id', 'workspace_members.id'),
      ref('depends_on_member_id', 'workspace_members.id'),
    ],
  },
  {
    name: 'workflows',
    columns: columns(
      'id:text',
      'name:text',
      'description:text',
      'project_id:text?',
      'is_template:boolean',
      'definition_json:json',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [],
  },
  {
    name: 'app_profiles',
    columns: columns(
      'id:text',
      'name:text',
      'settings_json:json',
      'is_active:boolean',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [],
  },
  {
    name: 'external_editors',
    columns: columns(
      'id:text',
      'name:text',
      'executable:text',
      'args_template_json:json',
      'created_at:integer',
      'updated_at:integer',
    ),
    primaryKey: ['id'],
    references: [],
  },
];

/** Informational: what a snapshot never contains (listed in its metadata). */
export const BACKUP_EXCLUDED_DATA: readonly string[] = [
  'executions and attempts',
  'execution and terminal output logs',
  'events and notifications',
  'workflow run history',
  'managed process registry',
  'environment profile history and secret audit',
  'file backups and editor availability results',
];

// ---------------------------------------------------------------------------------------------
// Types and errors
// ---------------------------------------------------------------------------------------------

/**
 * How secret environment values appear in a snapshot:
 * - `none`: omitted (key and secret flag only). The default.
 * - `plaintext`: cleartext, portable between machines; exporting this is audited.
 * - `encrypted`: the stored ciphertext as is, usable only with the same secret key file. Used by
 *   the automatic pre-restore copy so it never holds cleartext secrets.
 */
export type SecretsMode = 'none' | 'plaintext' | 'encrypted';

export type SnapshotRow = Record<string, unknown>;
export type SnapshotTables = Record<string, SnapshotRow[]>;

export type BackupApplyFailure =
  'unique' | 'check' | 'not-null' | 'foreign-key' | 'type' | 'secret' | 'other';

/** Applying a snapshot to the database failed. Carries the table and a category, never values. */
export class BackupApplyError extends Error {
  readonly table: string;
  readonly failure: BackupApplyFailure;

  constructor(table: string, failure: BackupApplyFailure) {
    super(`The snapshot could not be applied (${failure} problem in table ${table}).`);
    this.name = 'BackupApplyError';
    this.table = table;
    this.failure = failure;
  }
}

export interface ReadTablesOptions {
  secrets?: SecretsMode;
  /** Recorded in the secret audit when secrets are exported in cleartext. */
  actor?: string;
}

export interface ReplaceTablesOptions {
  /** How secret values in `tables` are encoded. Default `none`. */
  secrets?: SecretsMode;
  /** Apply everything, check it, then roll back: validates a snapshot against the live schema. */
  dryRun?: boolean;
  /** Called after each table was filled, inside the transaction (fault injection in tests). */
  afterTable?: (table: string) => void;
}

export interface ReplaceTablesResult {
  counts: Record<string, number>;
  /** Secret values kept from the current database because the snapshot carried none. */
  retainedSecrets: number;
}

export interface ActiveRunCounts {
  executions: number;
  workflowRuns: number;
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid backup database row.');
  }
  return value as Row;
}

function secretKey(profileId: unknown, key: unknown): string {
  return `${String(profileId)}\u0000${String(key)}`;
}

function categorize(error: unknown): BackupApplyFailure {
  const message = error instanceof Error ? error.message : '';
  if (/^UNIQUE constraint/i.test(message)) return 'unique';
  if (/^CHECK constraint/i.test(message)) return 'check';
  if (/^NOT NULL constraint/i.test(message)) return 'not-null';
  if (/^FOREIGN KEY constraint/i.test(message)) return 'foreign-key';
  if (/datatype mismatch|cannot bind|Unsupported/i.test(message)) return 'type';
  return 'other';
}

const ACTIVE_EXECUTION_STATES = "('pending', 'queued', 'starting', 'running')";
const ACTIVE_WORKFLOW_STATES = "('queued', 'running')";

// ---------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------

/**
 * Reads and atomically replaces the configuration tables of a snapshot. Replacement is one
 * transaction with deferred foreign keys: any failure (constraint, decryption, fault) rolls the
 * database back to exactly the state before the call.
 */
export class BackupsRepository {
  private readonly database: DatabaseSync;
  private readonly secretBox: SecretBox;

  constructor(database: DatabaseSync, secretBox: SecretBox) {
    this.database = database;
    this.secretBox = secretBox;
  }

  /** Every table of `BACKUP_TABLES`, rows ordered by primary key (stable output). */
  readTables(options: ReadTablesOptions = {}): SnapshotTables {
    const secrets = options.secrets ?? 'none';
    if (secrets === 'plaintext') {
      this.database.exec('BEGIN IMMEDIATE');
      try {
        // Audit first: if it cannot be written, no secret is returned.
        this.auditSecretExport(options.actor ?? 'local-user');
        const tables = this.readAll(secrets);
        this.database.exec('COMMIT');
        return tables;
      } catch (error) {
        this.rollbackQuietly();
        throw error;
      }
    }
    return this.readAll(secrets);
  }

  /** Row counts per snapshot table in the live database. */
  countRows(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const spec of BACKUP_TABLES) {
      const row = asRow(this.database.prepare(`SELECT count(*) AS n FROM ${spec.name}`).get());
      counts[spec.name] = Number(row['n']);
    }
    return counts;
  }

  countActiveRuns(): ActiveRunCounts {
    const executions = asRow(
      this.database
        .prepare(`SELECT count(*) AS n FROM executions WHERE state IN ${ACTIVE_EXECUTION_STATES}`)
        .get(),
    );
    const workflowRuns = asRow(
      this.database
        .prepare(`SELECT count(*) AS n FROM workflow_runs WHERE state IN ${ACTIVE_WORKFLOW_STATES}`)
        .get(),
    );
    return { executions: Number(executions['n']), workflowRuns: Number(workflowRuns['n']) };
  }

  /** Identity (`profileId`, `key`) of every stored secret value; never the value itself. */
  currentSecretKeys(): Set<string> {
    return new Set(this.currentSecretCiphertexts().keys());
  }

  static secretKeyOf(profileId: string, key: string): string {
    return secretKey(profileId, key);
  }

  replaceTables(tables: SnapshotTables, options: ReplaceTablesOptions = {}): ReplaceTablesResult {
    const mode = options.secrets ?? 'none';
    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.database.exec('PRAGMA defer_foreign_keys = ON');
      const retainable =
        mode === 'none' ? this.currentSecretCiphertexts() : new Map<string, string>();

      for (const spec of [...BACKUP_TABLES].reverse()) {
        this.database.exec(`DELETE FROM ${spec.name}`);
      }

      const counts: Record<string, number> = {};
      let retainedSecrets = 0;
      for (const spec of BACKUP_TABLES) {
        const rows = tables[spec.name] ?? [];
        counts[spec.name] = rows.length;
        const placeholders = spec.columns.map(() => '?').join(', ');
        const insert = this.database.prepare(
          `INSERT INTO ${spec.name} (${spec.columns.map((c) => c.name).join(', ')}) VALUES (${placeholders})`,
        );
        for (const row of rows) {
          let values: Array<string | number | null>;
          try {
            values = spec.columns.map((column) => this.toStored(spec, column, row, mode));
            if (spec.name === 'env_variables' && mode === 'none') {
              const index = spec.columns.findIndex((c) => c.name === 'value');
              if (values[index] === null && Number(row['is_secret']) === 1) {
                const kept = retainable.get(secretKey(row['profile_id'], row['key']));
                if (kept !== undefined) {
                  values[index] = kept;
                  retainedSecrets += 1;
                }
              }
            }
            insert.run(...values);
          } catch (error) {
            if (error instanceof BackupApplyError) throw error;
            throw new BackupApplyError(spec.name, categorize(error));
          }
        }
        options.afterTable?.(spec.name);
      }

      const violations = this.database.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new BackupApplyError(
          String(asRow(violations[0])['table'] ?? 'unknown'),
          'foreign-key',
        );
      }
      if (options.dryRun === true) {
        this.database.exec('ROLLBACK');
      } else {
        this.database.exec('COMMIT');
      }
      return { counts, retainedSecrets };
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // --- internals ------------------------------------------------------------------------------

  private readAll(secrets: SecretsMode): SnapshotTables {
    const tables: SnapshotTables = {};
    for (const spec of BACKUP_TABLES) {
      const order = spec.primaryKey.join(', ');
      const rows = this.database
        .prepare(
          `SELECT ${spec.columns.map((c) => c.name).join(', ')} FROM ${spec.name} ORDER BY ${order}`,
        )
        .all()
        .map((value) => {
          const row = asRow(value);
          const out: SnapshotRow = {};
          for (const column of spec.columns)
            out[column.name] = this.fromStored(spec, column, row, secrets);
          return out;
        });
      tables[spec.name] = rows;
    }
    return tables;
  }

  private fromStored(
    spec: BackupTableSpec,
    column: BackupColumnSpec,
    row: Row,
    secrets: SecretsMode,
  ): unknown {
    const stored = row[column.name];
    if (stored === null || stored === undefined) return null;
    if (
      spec.name === 'env_variables' &&
      column.name === 'value' &&
      Number(row['is_secret']) === 1
    ) {
      if (secrets === 'none') return null;
      if (secrets === 'encrypted') return stored;
      return this.secretBox.decrypt(
        String(stored),
        `${String(row['profile_id'])}:${String(row['key'])}`,
      );
    }
    if (column.kind === 'json') return JSON.parse(String(stored)) as unknown;
    if (column.kind === 'boolean') return Number(stored) === 1 ? 1 : 0;
    return stored;
  }

  private toStored(
    spec: BackupTableSpec,
    column: BackupColumnSpec,
    row: SnapshotRow,
    secrets: SecretsMode,
  ): string | number | null {
    const value = row[column.name];
    if (value === undefined && column.optional) return column.defaultValue ?? null;
    if (value === null || value === undefined) return null;
    if (
      spec.name === 'env_variables' &&
      column.name === 'value' &&
      Number(row['is_secret']) === 1
    ) {
      if (typeof value !== 'string') throw new BackupApplyError(spec.name, 'type');
      if (secrets === 'none') throw new BackupApplyError(spec.name, 'secret');
      const context = `${String(row['profile_id'])}:${String(row['key'])}`;
      if (secrets === 'encrypted') {
        try {
          this.secretBox.decrypt(value, context);
        } catch {
          throw new BackupApplyError(spec.name, 'secret');
        }
        return value;
      }
      return this.secretBox.encrypt(value, context);
    }
    if (column.kind === 'json') return JSON.stringify(value);
    if (column.kind === 'boolean') return Number(value) === 1 ? 1 : 0;
    if (typeof value === 'string' || typeof value === 'number') return value;
    throw new BackupApplyError(spec.name, 'type');
  }

  private currentSecretCiphertexts(): Map<string, string> {
    const map = new Map<string, string>();
    for (const value of this.database
      .prepare(
        'SELECT profile_id, key, value FROM env_variables WHERE is_secret = 1 AND value IS NOT NULL',
      )
      .all()) {
      const row = asRow(value);
      map.set(secretKey(row['profile_id'], row['key']), String(row['value']));
    }
    return map;
  }

  private auditSecretExport(actor: string): void {
    const insert = this.database.prepare(
      `INSERT INTO env_secret_audit (id, profile_id, key, action, actor, occurred_at)
       VALUES (?, ?, ?, 'export', ?, ?)`,
    );
    const now = Date.now();
    for (const value of this.database
      .prepare(
        'SELECT profile_id, key FROM env_variables WHERE is_secret = 1 AND value IS NOT NULL',
      )
      .all()) {
      const row = asRow(value);
      insert.run(randomUUID(), String(row['profile_id']), String(row['key']), actor, now);
    }
  }

  private rollbackQuietly(): void {
    try {
      this.database.exec('ROLLBACK');
    } catch {
      // No transaction left to roll back (the failure happened before BEGIN completed).
    }
  }
}
