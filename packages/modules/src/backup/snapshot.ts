import { createHash } from 'node:crypto';
import {
  assertEditorArgsTemplate,
  assertEditorExecutable,
  BACKUP_TABLES,
  type BackupTableSpec,
  type SecretsMode,
  type SnapshotRow,
  type SnapshotTables,
} from '@dwp/storage';

export const SNAPSHOT_FORMAT = 'dwp-config-snapshot';
export const CURRENT_SCHEMA_VERSION = 1;
export const SUPPORTED_SCHEMA_VERSIONS: readonly number[] = [1];

const SECRETS_MODES: readonly string[] = ['none', 'plaintext', 'encrypted'];
const MAX_ERRORS = 50;
const MAX_ROWS_PER_TABLE = 100_000;

export interface ConfigSnapshot {
  format: typeof SNAPSHOT_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  secrets: SecretsMode;
  /** What this snapshot deliberately does not contain (history, logs, events...). */
  excludes: string[];
  data: SnapshotTables;
  checksum: string;
}

export interface ValidationReport {
  valid: boolean;
  schemaVersion: number | null;
  secrets: SecretsMode | null;
  counts: Record<string, number>;
  warnings: string[];
  /** Never contain values from the snapshot: only table names, row positions and categories. */
  errors: string[];
}

// ---------------------------------------------------------------------------------------------
// Checksum
// ---------------------------------------------------------------------------------------------

/** JSON with sorted object keys, so equal content always serialises (and hashes) identically. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const parts = Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Covers everything that changes what a restore does: version, secrets mode and the data. */
export function computeChecksum(parts: {
  schemaVersion: number;
  secrets: SecretsMode;
  data: SnapshotTables;
}): string {
  const digest = createHash('sha256')
    .update(
      canonicalJson({
        schemaVersion: parts.schemaVersion,
        secrets: parts.secrets,
        data: parts.data,
      }),
    )
    .digest('hex');
  return `sha256:${digest}`;
}

// ---------------------------------------------------------------------------------------------
// Validation (pure: no database, no values in messages)
// ---------------------------------------------------------------------------------------------

export interface ValidateOptions {
  maxBytes: number;
  /** Used for the "project path not found" warning. */
  pathExists?: (path: string) => boolean;
}

export interface ValidationOutcome {
  report: ValidationReport;
  /** Present only when the structure is sound (no errors). */
  snapshot: ConfigSnapshot | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class Collector {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  private dropped = 0;

  error(message: string): void {
    if (this.errors.length < MAX_ERRORS) this.errors.push(message);
    else this.dropped += 1;
  }

  warn(message: string): void {
    if (this.warnings.length < MAX_ERRORS) this.warnings.push(message);
  }

  finish(): string[] {
    return this.dropped > 0
      ? [...this.errors, `...and ${this.dropped} more problem(s).`]
      : this.errors;
  }
}

function checkColumnType(column: BackupTableSpec['columns'][number], value: unknown): boolean {
  if (value === null) return column.nullable;
  if (value === undefined) return false;
  switch (column.kind) {
    case 'text':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'real':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return value === 0 || value === 1;
    case 'json':
      return true;
  }
}

function emptyReport(): ValidationReport {
  return { valid: false, schemaVersion: null, secrets: null, counts: {}, warnings: [], errors: [] };
}

function parseInput(
  input: unknown,
  maxBytes: number,
  out: Collector,
): Record<string, unknown> | null {
  let value = input;
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > maxBytes) {
      out.error('The snapshot is larger than the allowed size.');
      return null;
    }
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      out.error('The snapshot is not valid JSON.');
      return null;
    }
  } else if (isPlainObject(input)) {
    try {
      const size = JSON.stringify(input).length;
      if (size > maxBytes) {
        out.error('The snapshot is larger than the allowed size.');
        return null;
      }
    } catch {
      out.error('The snapshot cannot be serialised as JSON.');
      return null;
    }
  }
  if (!isPlainObject(value)) {
    out.error('The snapshot must be a JSON object.');
    return null;
  }
  return value;
}

export function validateSnapshot(input: unknown, options: ValidateOptions): ValidationOutcome {
  const out = new Collector();
  const report = emptyReport();
  const root = parseInput(input, options.maxBytes, out);
  if (root === null) {
    report.errors = out.finish();
    return { report, snapshot: null };
  }

  if (root['format'] !== SNAPSHOT_FORMAT) out.error('This is not a portal configuration snapshot.');

  const version = root['schemaVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    out.error('The snapshot has no valid schema version.');
  } else {
    report.schemaVersion = version;
    if (!SUPPORTED_SCHEMA_VERSIONS.includes(version)) {
      out.error(
        `Schema version ${version} is not supported (supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}).`,
      );
    }
  }

  const exportedAt = root['exportedAt'];
  if (typeof exportedAt !== 'string' || Number.isNaN(Date.parse(exportedAt))) {
    out.error('The snapshot has no valid export time.');
  }

  const secrets = root['secrets'];
  if (typeof secrets !== 'string' || !SECRETS_MODES.includes(secrets)) {
    out.error('The snapshot does not declare how secrets are stored.');
  } else {
    report.secrets = secrets as SecretsMode;
  }

  const data = root['data'];
  if (!isPlainObject(data)) {
    out.error('The snapshot has no data section.');
    report.errors = out.finish();
    report.warnings = out.warnings;
    return { report, snapshot: null };
  }

  const known = new Set(BACKUP_TABLES.map((spec) => spec.name));
  const unknownTables = Object.keys(data).filter((name) => !known.has(name)).length;
  if (unknownTables > 0) {
    out.warn(`${unknownTables} unknown table(s) in the snapshot will be ignored.`);
  }

  const tables: SnapshotTables = {};
  for (const spec of BACKUP_TABLES) {
    const rows = data[spec.name];
    if (!Array.isArray(rows)) {
      out.error(`Table ${spec.name} is missing or is not a list.`);
      continue;
    }
    if (rows.length > MAX_ROWS_PER_TABLE) {
      out.error(`Table ${spec.name} has more than ${MAX_ROWS_PER_TABLE} rows.`);
      continue;
    }
    report.counts[spec.name] = rows.length;
    const valid: SnapshotRow[] = [];
    rows.forEach((row: unknown, index) => {
      if (checkRow(spec, row, index, out)) valid.push(row as SnapshotRow);
    });
    tables[spec.name] = valid;
  }

  const structural = out.errors.length === 0;
  if (structural) {
    checkKeys(tables, out);
    checkReferences(tables, out);
    checkSemantics(tables, report.secrets ?? 'none', out);
    checkWarnings(tables, report.secrets ?? 'none', out, options.pathExists);
  }

  // Integrity: the declared checksum must match the content actually present.
  const claimed = root['checksum'];
  if (typeof claimed !== 'string' || claimed === '') {
    out.error('The snapshot has no checksum.');
  } else if (structural && report.schemaVersion !== null && report.secrets !== null) {
    const actual = computeChecksum({
      schemaVersion: report.schemaVersion,
      secrets: report.secrets,
      data: tables,
    });
    if (actual !== claimed)
      out.error('The checksum does not match the snapshot content (altered or corrupted).');
  }

  report.errors = out.finish();
  report.warnings = out.warnings;
  report.valid = report.errors.length === 0;
  if (!report.valid) return { report, snapshot: null };

  return {
    report,
    snapshot: {
      format: SNAPSHOT_FORMAT,
      schemaVersion: report.schemaVersion as number,
      exportedAt: exportedAt as string,
      secrets: report.secrets as SecretsMode,
      excludes: Array.isArray(root['excludes'])
        ? root['excludes'].filter((item): item is string => typeof item === 'string')
        : [],
      data: tables,
      checksum: claimed as string,
    },
  };
}

function checkRow(spec: BackupTableSpec, row: unknown, index: number, out: Collector): boolean {
  if (!isPlainObject(row)) {
    out.error(`Table ${spec.name}, row ${index + 1}: not an object.`);
    return false;
  }
  let ok = true;
  const names = new Set(spec.columns.map((column) => column.name));
  if (Object.keys(row).some((key) => !names.has(key))) {
    out.error(`Table ${spec.name}, row ${index + 1}: has columns this version does not know.`);
    ok = false;
  }
  for (const column of spec.columns) {
    if (!(column.name in row)) {
      if (column.optional) continue;
      out.error(`Table ${spec.name}, row ${index + 1}: column ${column.name} is missing.`);
      ok = false;
    } else if (!checkColumnType(column, row[column.name])) {
      out.error(
        `Table ${spec.name}, row ${index + 1}: column ${column.name} has an invalid value.`,
      );
      ok = false;
    }
  }
  return ok;
}

function rowsOf(tables: SnapshotTables, name: string): SnapshotRow[] {
  return tables[name] ?? [];
}

function checkKeys(tables: SnapshotTables, out: Collector): void {
  for (const spec of BACKUP_TABLES) {
    const seen = new Set<string>();
    rowsOf(tables, spec.name).forEach((row, index) => {
      const key = JSON.stringify(spec.primaryKey.map((column) => row[column]));
      if (seen.has(key)) out.error(`Table ${spec.name}, row ${index + 1}: duplicate primary key.`);
      seen.add(key);
    });
  }
}

function checkReferences(tables: SnapshotTables, out: Collector): void {
  const keyed = new Map<string, Set<unknown>>();
  const keySet = (table: string, column: string): Set<unknown> => {
    const id = `${table}.${column}`;
    let set = keyed.get(id);
    if (!set) {
      set = new Set(rowsOf(tables, table).map((row) => row[column]));
      keyed.set(id, set);
    }
    return set;
  };
  for (const spec of BACKUP_TABLES) {
    for (const reference of spec.references) {
      const targets = keySet(reference.table, reference.referencedColumn);
      rowsOf(tables, spec.name).forEach((row, index) => {
        const value = row[reference.column];
        if (value === null) return;
        if (!targets.has(value)) {
          out.error(
            `Table ${spec.name}, row ${index + 1}: ${reference.column} refers to a missing ${reference.table} record.`,
          );
        }
      });
    }
  }
}

function checkSemantics(tables: SnapshotTables, secrets: SecretsMode, out: Collector): void {
  // env_variables: key rules, unique (profile, key) and the secrets declaration.
  const variableKeys = new Set<string>();
  rowsOf(tables, 'env_variables').forEach((row, index) => {
    const key = row['key'] as string;
    if (key.trim() === '' || key.includes('=') || key.includes('\0')) {
      out.error(`Table env_variables, row ${index + 1}: invalid variable key.`);
    }
    const identity = JSON.stringify([row['profile_id'], key]);
    if (variableKeys.has(identity)) {
      out.error(`Table env_variables, row ${index + 1}: duplicate variable in a profile.`);
    }
    variableKeys.add(identity);
    if (row['is_secret'] === 1 && row['value'] !== null && secrets === 'none') {
      out.error(
        `Table env_variables, row ${index + 1}: a secret has a value although the snapshot declares none.`,
      );
    }
    if (row['is_secret'] === 1 && row['value'] !== null && typeof row['value'] !== 'string') {
      out.error(`Table env_variables, row ${index + 1}: invalid secret value.`);
    }
  });

  // env_profiles: scope consistency, scope owner exists, no inheritance cycle.
  const owners: Record<string, Set<unknown>> = {
    project: new Set(rowsOf(tables, 'projects').map((row) => row['id'])),
    action: new Set(rowsOf(tables, 'actions').map((row) => row['id'])),
    workspace: new Set(rowsOf(tables, 'workspaces').map((row) => row['id'])),
  };
  const parents = new Map<unknown, unknown>();
  rowsOf(tables, 'env_profiles').forEach((row, index) => {
    const scope = row['scope'];
    const scopeId = row['scope_id'];
    if (scope !== 'global' && scope !== 'project' && scope !== 'workspace' && scope !== 'action') {
      out.error(`Table env_profiles, row ${index + 1}: unknown scope.`);
    } else if (
      scope === 'global' ? scopeId !== null : scopeId === null || !owners[scope]?.has(scopeId)
    ) {
      out.error(`Table env_profiles, row ${index + 1}: scope owner is inconsistent or missing.`);
    }
    if (row['parent_id'] === row['id']) {
      out.error(`Table env_profiles, row ${index + 1}: a profile cannot inherit from itself.`);
    }
    parents.set(row['id'], row['parent_id']);
  });
  let cycle = false;
  for (const start of parents.keys()) {
    const seen = new Set<unknown>();
    let current: unknown = start;
    while (!cycle && current !== null && current !== undefined && parents.has(current)) {
      if (seen.has(current)) cycle = true;
      seen.add(current);
      current = parents.get(current);
    }
    if (cycle) break;
  }
  if (cycle) out.error('Table env_profiles: profile inheritance contains a cycle.');

  // workspaces: a dependency edge joins two members of its own workspace.
  const memberWorkspace = new Map<unknown, unknown>(
    rowsOf(tables, 'workspace_members').map((row) => [row['id'], row['workspace_id']]),
  );
  rowsOf(tables, 'workspace_dependencies').forEach((row, index) => {
    if (
      memberWorkspace.get(row['member_id']) !== row['workspace_id'] ||
      memberWorkspace.get(row['depends_on_member_id']) !== row['workspace_id']
    ) {
      out.error(
        `Table workspace_dependencies, row ${index + 1}: members belong to another workspace.`,
      );
    }
    if (row['member_id'] === row['depends_on_member_id']) {
      out.error(
        `Table workspace_dependencies, row ${index + 1}: a member cannot depend on itself.`,
      );
    }
  });

  // app profiles: at most one active, settings are an object.
  let active = 0;
  rowsOf(tables, 'app_profiles').forEach((row, index) => {
    if (row['is_active'] === 1) active += 1;
    if (!isPlainObject(row['settings_json'])) {
      out.error(`Table app_profiles, row ${index + 1}: settings must be an object.`);
    }
  });
  if (active > 1) out.error('Table app_profiles: more than one profile is active.');

  // external editors: same rules as when they are configured.
  rowsOf(tables, 'external_editors').forEach((row, index) => {
    try {
      assertEditorExecutable(row['executable']);
      assertEditorArgsTemplate(row['args_template_json']);
    } catch {
      out.error(`Table external_editors, row ${index + 1}: invalid executable or arguments.`);
    }
  });
}

function checkWarnings(
  tables: SnapshotTables,
  secrets: SecretsMode,
  out: Collector,
  pathExists: ((path: string) => boolean) | undefined,
): void {
  const secretRows = rowsOf(tables, 'env_variables').filter((row) => row['is_secret'] === 1);
  if (secrets === 'none' && secretRows.length > 0) {
    out.warn(
      `${secretRows.length} secret variable(s) have no value in this snapshot: values already stored for the same variable are kept, the others must be entered again.`,
    );
  }
  if (secrets === 'encrypted') {
    out.warn(
      "Secrets in this snapshot are encrypted with this installation's key and cannot be restored elsewhere.",
    );
  }

  const actionIds = new Set(rowsOf(tables, 'actions').map((row) => row['id']));
  let danglingWorkflows = 0;
  for (const row of rowsOf(tables, 'workflows')) {
    const definition = row['definition_json'];
    const nodes =
      isPlainObject(definition) && Array.isArray(definition['nodes']) ? definition['nodes'] : [];
    if (
      nodes.some(
        (node: unknown) =>
          isPlainObject(node) &&
          typeof node['actionId'] === 'string' &&
          !actionIds.has(node['actionId']),
      )
    ) {
      danglingWorkflows += 1;
    }
  }
  if (danglingWorkflows > 0) {
    out.warn(`${danglingWorkflows} workflow(s) refer to actions that are not in the snapshot.`);
  }

  if (pathExists) {
    const missing = rowsOf(tables, 'projects').filter(
      (row) => !pathExists(row['repo_path'] as string),
    ).length;
    if (missing > 0) {
      out.warn(
        `${missing} project path(s) do not exist on this machine (project files are never touched).`,
      );
    }
  }
}
