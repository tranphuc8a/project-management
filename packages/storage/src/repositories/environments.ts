import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------------------------------------
// Errors (messages name ids and keys, never values)
// ---------------------------------------------------------------------------------------------

export class InvalidEnvironmentInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEnvironmentInputError';
  }
}

export class EnvProfileNotFoundError extends Error {
  readonly profileId: string;

  constructor(profileId: string) {
    super(`Environment profile not found: ${profileId}`);
    this.name = 'EnvProfileNotFoundError';
    this.profileId = profileId;
  }
}

export class EnvVariableNotFoundError extends Error {
  constructor(profileId: string, key: string) {
    super(`Variable "${key}" not found in environment profile ${profileId}`);
    this.name = 'EnvVariableNotFoundError';
  }
}

export class EnvProfileNameConflictError extends Error {
  constructor(name: string) {
    super(`An environment profile named "${name}" already exists.`);
    this.name = 'EnvProfileNameConflictError';
  }
}

export class EnvProfileCycleError extends Error {
  /** Profile ids along the loop; the first id is repeated at the end. */
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    super(`Environment profile inheritance cycle: ${cycle.join(' -> ')}`);
    this.name = 'EnvProfileCycleError';
    this.cycle = Object.freeze([...cycle]);
  }
}

export class SecretDecryptionError extends Error {
  constructor() {
    super('A stored secret could not be decrypted (wrong or changed key, or corrupted data).');
    this.name = 'SecretDecryptionError';
  }
}

// ---------------------------------------------------------------------------------------------
// SecretBox: AES-256-GCM
// ---------------------------------------------------------------------------------------------

const KEY_BYTES = 32;
const IV_BYTES = 12;
const PAYLOAD_PREFIX = 'v1:';

/**
 * Authenticated encryption for secret values. Payload format: `v1:<iv>:<tag>:<ciphertext>`
 * (base64). An optional context string (profile id + key) is bound as additional authenticated
 * data so a ciphertext cannot be moved to another variable.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(key: Uint8Array) {
    if (key.byteLength !== KEY_BYTES) {
      throw new InvalidEnvironmentInputError(`The secret key must be exactly ${KEY_BYTES} bytes.`);
    }
    this.key = Buffer.from(key);
  }

  /**
   * Loads the 32-byte key stored in `path`, creating it (random, mode 0600) on first use.
   * An existing file of the wrong size is an error: regenerating it would orphan every secret.
   */
  static fromKeyFile(path: string): SecretBox {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try {
      const fd = openSync(path, 'wx', 0o600);
      try {
        writeSync(fd, randomBytes(KEY_BYTES));
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if (process.platform !== 'win32') chmodSync(path, 0o600);
    return new SecretBox(readFileSync(path));
  }

  static isEncrypted(payload: string): boolean {
    return payload.startsWith(PAYLOAD_PREFIX);
  }

  encrypt(plaintext: string, context = ''): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PAYLOAD_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${body.toString('base64')}`;
  }

  decrypt(payload: string, context = ''): string {
    try {
      if (!payload.startsWith(PAYLOAD_PREFIX)) throw new Error('format');
      const [iv, tag, body] = payload.slice(PAYLOAD_PREFIX.length).split(':');
      if (iv === undefined || tag === undefined || body === undefined) throw new Error('format');
      const ivBytes = Buffer.from(iv, 'base64');
      const tagBytes = Buffer.from(tag, 'base64');
      if (ivBytes.length !== IV_BYTES || tagBytes.length !== 16) throw new Error('format');
      const decipher = createDecipheriv('aes-256-gcm', this.key, ivBytes);
      decipher.setAAD(Buffer.from(context, 'utf8'));
      decipher.setAuthTag(tagBytes);
      return Buffer.concat([
        decipher.update(Buffer.from(body, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new SecretDecryptionError();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------

export type EnvProfileScope = 'global' | 'project' | 'workspace' | 'action';
export type EnvScopedKind = Exclude<EnvProfileScope, 'global'>;

export interface EnvProfileRecord {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  scope: EnvProfileScope;
  scopeId: string | null;
  description: string;
  envFiles: string[];
  createdAt: number;
  updatedAt: number;
}

/** Ordinary read model: a secret's value is never included (`value` is null for secrets). */
export interface EnvVariableRecord {
  profileId: string;
  key: string;
  value: string | null;
  secret: boolean;
  required: boolean;
  hasValue: boolean;
  updatedAt: number;
}

/** Plaintext variable; only for resolution at spawn time. Never serialize it. */
export interface UnmaskedEnvVariable {
  key: string;
  value: string | null;
  secret: boolean;
  required: boolean;
}

export interface CreateEnvProfileInput {
  name: string;
  kind?: string;
  parentId?: string | null;
  description?: string;
  envFiles?: string[];
}

export interface UpdateEnvProfileInput {
  name?: string;
  kind?: string;
  parentId?: string | null;
  description?: string;
  envFiles?: string[];
}

export interface EnvVariableInput {
  key: string;
  /** Omit to keep the stored value (only toggling flags); null clears it. */
  value?: string | null;
  secret?: boolean;
  required?: boolean;
}

export interface EnvHistoryEntry {
  id: string;
  profileId: string;
  reason: string;
  changedAt: number;
  snapshot: unknown;
}

export type SecretAuditAction = 'reveal' | 'export';

export interface SecretAuditEntry {
  id: string;
  profileId: string;
  key: string;
  action: SecretAuditAction;
  actor: string;
  occurredAt: number;
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid environment database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const field = row[key];
  if (typeof field !== 'string') throw new TypeError(`Environment row: ${key} must be text.`);
  return field;
}

function nullableText(row: Row, key: string): string | null {
  const field = row[key];
  if (field === null) return null;
  if (typeof field !== 'string') throw new TypeError(`Environment row: ${key} must be text.`);
  return field;
}

function integer(row: Row, key: string): number {
  const field = row[key];
  if (typeof field !== 'number') throw new TypeError(`Environment row: ${key} must be a number.`);
  return field;
}

function mapProfile(value: unknown): EnvProfileRecord {
  const row = asRow(value);
  const files: unknown = JSON.parse(text(row, 'env_files_json'));
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    kind: text(row, 'kind'),
    parentId: nullableText(row, 'parent_id'),
    scope: text(row, 'scope') as EnvProfileScope,
    scopeId: nullableText(row, 'scope_id'),
    description: text(row, 'description'),
    envFiles: Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string') : [],
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function assertKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.trim() === '' || key.includes('=') || key.includes('\0')) {
    throw new InvalidEnvironmentInputError(
      'A variable key must be non-empty and contain no "=" or NUL.',
    );
  }
}

function assertValue(key: string, value: string | null): void {
  if (value !== null && (typeof value !== 'string' || value.includes('\0'))) {
    throw new InvalidEnvironmentInputError(`The value of "${key}" must be text without NUL.`);
  }
}

function assertName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new InvalidEnvironmentInputError('A profile name must not be empty.');
  }
}

function validEnvFiles(files: readonly string[] | undefined): string[] {
  if (files === undefined) return [];
  for (const file of files) {
    if (typeof file !== 'string' || file.trim() === '' || file.includes('\0')) {
      throw new InvalidEnvironmentInputError('Env file paths must be non-empty text.');
    }
  }
  return [...files];
}

const SCOPED_NAME = 'overrides';

export class EnvironmentsRepository {
  private readonly database: DatabaseSync;
  private readonly secretBox: SecretBox;
  private savepoint = 0;

  constructor(database: DatabaseSync, secretBox: SecretBox) {
    this.database = database;
    this.secretBox = secretBox;
  }

  // --- profiles -------------------------------------------------------------------------------

  createProfile(input: CreateEnvProfileInput): EnvProfileRecord {
    return this.insertProfile(input, 'global', null);
  }

  getProfile(id: string): EnvProfileRecord | null {
    const row = this.database.prepare('SELECT * FROM env_profiles WHERE id = ?').get(id);
    return row === undefined ? null : mapProfile(row);
  }

  /** Global (named) profiles by default; pass a scope to list scoped ones. */
  listProfiles(scope: EnvProfileScope = 'global'): EnvProfileRecord[] {
    return this.database
      .prepare('SELECT * FROM env_profiles WHERE scope = ? ORDER BY name COLLATE NOCASE, id')
      .all(scope)
      .map(mapProfile);
  }

  updateProfile(id: string, updates: UpdateEnvProfileInput): EnvProfileRecord {
    return this.transaction(() => {
      const current = this.requireProfile(id);
      const name = updates.name ?? current.name;
      assertName(name);
      const parentId = updates.parentId === undefined ? current.parentId : updates.parentId;
      this.assertParent(current, parentId);
      try {
        this.database
          .prepare(
            `UPDATE env_profiles SET name = ?, kind = ?, parent_id = ?, description = ?,
               env_files_json = ?, updated_at = ? WHERE id = ?`,
          )
          .run(
            name.trim(),
            updates.kind ?? current.kind,
            parentId,
            updates.description ?? current.description,
            JSON.stringify(
              updates.envFiles === undefined ? current.envFiles : validEnvFiles(updates.envFiles),
            ),
            Date.now(),
            id,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new EnvProfileNameConflictError(name);
        throw error;
      }
      this.recordHistory(id, 'profile.updated');
      return this.requireProfile(id);
    });
  }

  deleteProfile(id: string): boolean {
    return this.transaction(() => {
      if (!this.getProfile(id)) return false;
      this.recordHistory(id, 'profile.deleted');
      this.database.prepare('DELETE FROM env_profiles WHERE id = ?').run(id);
      return true;
    });
  }

  /** Parent first, ending with the profile itself. Throws `EnvProfileCycleError` on a loop. */
  getChain(profileId: string): EnvProfileRecord[] {
    const chain: EnvProfileRecord[] = [];
    const seen = new Map<string, number>();
    let current: string | null = profileId;
    while (current !== null) {
      const at = seen.get(current);
      if (at !== undefined) {
        throw new EnvProfileCycleError([...chain.slice(at).map((p) => p.id), current]);
      }
      const profile: EnvProfileRecord | null = this.getProfile(current);
      if (!profile) {
        if (chain.length === 0) throw new EnvProfileNotFoundError(profileId);
        break;
      }
      seen.set(current, chain.length);
      chain.push(profile);
      current = profile.parentId;
    }
    return chain.reverse();
  }

  // --- scoped profiles (project / workspace / action overrides) -------------------------------

  findScopedProfile(scope: EnvScopedKind, scopeId: string): EnvProfileRecord | null {
    const row = this.database
      .prepare('SELECT * FROM env_profiles WHERE scope = ? AND scope_id = ?')
      .get(scope, scopeId);
    return row === undefined ? null : mapProfile(row);
  }

  ensureScopedProfile(scope: EnvScopedKind, scopeId: string): EnvProfileRecord {
    if (scopeId.trim() === '') throw new InvalidEnvironmentInputError('scopeId must not be empty.');
    return this.transaction(
      () =>
        this.findScopedProfile(scope, scopeId) ??
        this.insertProfile({ name: SCOPED_NAME, kind: 'override' }, scope, scopeId),
    );
  }

  // --- variables ------------------------------------------------------------------------------

  /** Ordinary view: secret values are replaced by `null`. Ordered by key. */
  listVariables(profileId: string): EnvVariableRecord[] {
    this.requireProfile(profileId);
    return this.database
      .prepare('SELECT * FROM env_variables WHERE profile_id = ? ORDER BY key')
      .all(profileId)
      .map((value) => {
        const row = asRow(value);
        const secret = integer(row, 'is_secret') === 1;
        const stored = nullableText(row, 'value');
        return {
          profileId,
          key: text(row, 'key'),
          value: secret ? null : stored,
          secret,
          required: integer(row, 'is_required') === 1,
          hasValue: stored !== null,
          updatedAt: integer(row, 'updated_at'),
        };
      });
  }

  /** Plaintext variables for spawn-time resolution. The caller must not log or persist them. */
  readVariablesUnmasked(profileId: string): UnmaskedEnvVariable[] {
    this.requireProfile(profileId);
    return this.database
      .prepare('SELECT * FROM env_variables WHERE profile_id = ? ORDER BY key')
      .all(profileId)
      .map((value) => {
        const row = asRow(value);
        const key = text(row, 'key');
        const secret = integer(row, 'is_secret') === 1;
        const stored = nullableText(row, 'value');
        return {
          key,
          value:
            secret && stored !== null
              ? this.secretBox.decrypt(stored, `${profileId}:${key}`)
              : stored,
          secret,
          required: integer(row, 'is_required') === 1,
        };
      });
  }

  setVariable(profileId: string, input: EnvVariableInput): EnvVariableRecord {
    return this.transaction(() => {
      this.requireProfile(profileId);
      this.writeVariable(profileId, input);
      this.recordHistory(profileId, `variable.set:${input.key}`);
      return this.requireVariable(profileId, input.key);
    });
  }

  /** Atomically replaces every variable of the profile (used by import). */
  replaceVariables(profileId: string, inputs: readonly EnvVariableInput[]): EnvVariableRecord[] {
    return this.transaction(() => {
      this.requireProfile(profileId);
      const seen = new Set<string>();
      for (const input of inputs) {
        assertKey(input.key);
        if (seen.has(input.key)) {
          throw new InvalidEnvironmentInputError(`Duplicate variable key "${input.key}".`);
        }
        seen.add(input.key);
      }
      const keep = new Set(inputs.map((input) => input.key));
      for (const existing of this.listVariables(profileId)) {
        if (!keep.has(existing.key)) {
          this.database
            .prepare('DELETE FROM env_variables WHERE profile_id = ? AND key = ?')
            .run(profileId, existing.key);
        }
      }
      for (const input of inputs) this.writeVariable(profileId, input);
      this.recordHistory(profileId, 'variables.replaced');
      return this.listVariables(profileId);
    });
  }

  removeVariable(profileId: string, key: string): boolean {
    return this.transaction(() => {
      this.requireProfile(profileId);
      const result = this.database
        .prepare('DELETE FROM env_variables WHERE profile_id = ? AND key = ?')
        .run(profileId, key);
      if (Number(result.changes) === 0) return false;
      this.recordHistory(profileId, `variable.removed:${key}`);
      return true;
    });
  }

  /** The only way to read a secret's plaintext. Auditing is the caller's job (the service). */
  revealSecret(profileId: string, key: string): string {
    const row = this.database
      .prepare('SELECT value, is_secret FROM env_variables WHERE profile_id = ? AND key = ?')
      .get(profileId, key);
    if (row === undefined) {
      this.requireProfile(profileId);
      throw new EnvVariableNotFoundError(profileId, key);
    }
    const record = asRow(row);
    if (integer(record, 'is_secret') !== 1) {
      throw new InvalidEnvironmentInputError(`Variable "${key}" is not a secret.`);
    }
    const stored = nullableText(record, 'value');
    if (stored === null) throw new EnvVariableNotFoundError(profileId, key);
    return this.secretBox.decrypt(stored, `${profileId}:${key}`);
  }

  // --- action selection -----------------------------------------------------------------------

  selectProfileForAction(actionId: string, profileId: string | null): void {
    this.transaction(() => {
      if (profileId === null) {
        this.database.prepare('DELETE FROM env_action_profiles WHERE action_id = ?').run(actionId);
        return;
      }
      const profile = this.requireProfile(profileId);
      if (profile.scope !== 'global') {
        throw new InvalidEnvironmentInputError('An action can only select a global profile.');
      }
      this.database
        .prepare(
          `INSERT INTO env_action_profiles (action_id, profile_id) VALUES (?, ?)
           ON CONFLICT(action_id) DO UPDATE SET profile_id = excluded.profile_id`,
        )
        .run(actionId, profileId);
    });
  }

  getSelectedProfileId(actionId: string): string | null {
    const row = this.database
      .prepare('SELECT profile_id FROM env_action_profiles WHERE action_id = ?')
      .get(actionId);
    return row === undefined ? null : text(asRow(row), 'profile_id');
  }

  // --- history and audit ----------------------------------------------------------------------

  listHistory(profileId: string, limit = 100): EnvHistoryEntry[] {
    return this.database
      .prepare(
        `SELECT * FROM env_profile_history WHERE profile_id = ?
         ORDER BY changed_at DESC, rowid DESC LIMIT ?`,
      )
      .all(profileId, limit)
      .map((value) => {
        const row = asRow(value);
        return {
          id: text(row, 'id'),
          profileId: text(row, 'profile_id'),
          reason: text(row, 'reason'),
          changedAt: integer(row, 'changed_at'),
          snapshot: JSON.parse(text(row, 'snapshot_json')) as unknown,
        };
      });
  }

  recordSecretAudit(entry: {
    profileId: string;
    key: string;
    action: SecretAuditAction;
    actor: string;
  }): SecretAuditEntry {
    const record: SecretAuditEntry = { id: randomUUID(), occurredAt: Date.now(), ...entry };
    this.database
      .prepare(
        `INSERT INTO env_secret_audit (id, profile_id, key, action, actor, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(record.id, record.profileId, record.key, record.action, record.actor, record.occurredAt);
    return record;
  }

  listSecretAudit(profileId?: string, limit = 200): SecretAuditEntry[] {
    const rows =
      profileId === undefined
        ? this.database
            .prepare('SELECT * FROM env_secret_audit ORDER BY occurred_at DESC, rowid DESC LIMIT ?')
            .all(limit)
        : this.database
            .prepare(
              `SELECT * FROM env_secret_audit WHERE profile_id = ?
               ORDER BY occurred_at DESC, rowid DESC LIMIT ?`,
            )
            .all(profileId, limit);
    return rows.map((value) => {
      const row = asRow(value);
      return {
        id: text(row, 'id'),
        profileId: text(row, 'profile_id'),
        key: text(row, 'key'),
        action: text(row, 'action') as SecretAuditAction,
        actor: text(row, 'actor'),
        occurredAt: integer(row, 'occurred_at'),
      };
    });
  }

  // --- internals ------------------------------------------------------------------------------

  private insertProfile(
    input: CreateEnvProfileInput,
    scope: EnvProfileScope,
    scopeId: string | null,
  ): EnvProfileRecord {
    assertName(input.name);
    const envFiles = validEnvFiles(input.envFiles);
    return this.transaction(() => {
      const parentId = input.parentId ?? null;
      if (parentId !== null) this.assertParent(null, parentId);
      const id = randomUUID();
      const now = Date.now();
      try {
        this.database
          .prepare(
            `INSERT INTO env_profiles (id, name, kind, parent_id, scope, scope_id, description,
               env_files_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.name.trim(),
            input.kind ?? 'custom',
            parentId,
            scope,
            scopeId,
            input.description ?? '',
            JSON.stringify(envFiles),
            now,
            now,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new EnvProfileNameConflictError(input.name);
        throw error;
      }
      this.recordHistory(id, 'profile.created');
      return this.requireProfile(id);
    });
  }

  /** A parent must exist, be global, and must not close an inheritance loop. */
  private assertParent(current: EnvProfileRecord | null, parentId: string | null): void {
    if (parentId === null) return;
    const parent = this.requireProfile(parentId);
    if (parent.scope !== 'global') {
      throw new InvalidEnvironmentInputError('A parent profile must be a global profile.');
    }
    if (current === null) return;
    const path = [current.id];
    let walk: string | null = parentId;
    while (walk !== null) {
      path.push(walk);
      if (walk === current.id) throw new EnvProfileCycleError(path);
      if (path.length > 10_000) throw new EnvProfileCycleError(path.slice(0, 20));
      walk = this.getProfile(walk)?.parentId ?? null;
    }
  }

  private writeVariable(profileId: string, input: EnvVariableInput): void {
    assertKey(input.key);
    const existingRow = this.database
      .prepare('SELECT * FROM env_variables WHERE profile_id = ? AND key = ?')
      .get(profileId, input.key);
    const existing = existingRow === undefined ? null : asRow(existingRow);
    const context = `${profileId}:${input.key}`;
    const wasSecret = existing !== null && integer(existing, 'is_secret') === 1;
    const secret = input.secret ?? wasSecret;
    if (wasSecret && !secret && input.value === undefined) {
      // Turning a secret into a plain variable would persist its old value in clear text
      // (visible in lists, previews, history and exports) without confirmation or audit.
      throw new InvalidEnvironmentInputError(
        `Variable ${input.key} is a secret; provide a new value to make it a plain variable.`,
      );
    }
    const required =
      input.required ?? (existing !== null && integer(existing, 'is_required') === 1);

    let plaintext: string | null;
    if (input.value !== undefined) {
      plaintext = input.value;
    } else if (existing === null) {
      plaintext = null;
    } else {
      const stored = nullableText(existing, 'value');
      plaintext = wasSecret && stored !== null ? this.secretBox.decrypt(stored, context) : stored;
    }
    assertValue(input.key, plaintext);
    const stored =
      plaintext !== null && secret ? this.secretBox.encrypt(plaintext, context) : plaintext;
    const now = Date.now();
    this.database
      .prepare(
        `INSERT INTO env_variables (id, profile_id, key, value, is_secret, is_required, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, key) DO UPDATE SET value = excluded.value,
           is_secret = excluded.is_secret, is_required = excluded.is_required,
           updated_at = excluded.updated_at`,
      )
      .run(randomUUID(), profileId, input.key, stored, secret ? 1 : 0, required ? 1 : 0, now, now);
    this.database
      .prepare('UPDATE env_profiles SET updated_at = ? WHERE id = ?')
      .run(now, profileId);
  }

  private requireProfile(id: string): EnvProfileRecord {
    const profile = this.getProfile(id);
    if (!profile) throw new EnvProfileNotFoundError(id);
    return profile;
  }

  private requireVariable(profileId: string, key: string): EnvVariableRecord {
    const found = this.listVariables(profileId).find((variable) => variable.key === key);
    if (!found) throw new EnvVariableNotFoundError(profileId, key);
    return found;
  }

  /** Masked snapshot of a profile for history: secret values are replaced by null. */
  private recordHistory(profileId: string, reason: string): void {
    const profile = this.getProfile(profileId);
    if (!profile) return;
    const variables = this.listVariables(profileId).map((variable) => ({
      key: variable.key,
      value: variable.value,
      secret: variable.secret,
      required: variable.required,
      hasValue: variable.hasValue,
    }));
    this.database
      .prepare(
        `INSERT INTO env_profile_history (id, profile_id, snapshot_json, reason, changed_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(randomUUID(), profileId, JSON.stringify({ profile, variables }), reason, Date.now());
  }

  private transaction<T>(work: () => T): T {
    const name = `env_sp_${(this.savepoint += 1)}`;
    this.database.exec(`SAVEPOINT ${name}`);
    try {
      const result = work();
      this.database.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      this.database.exec(`ROLLBACK TO ${name}`);
      this.database.exec(`RELEASE ${name}`);
      throw error;
    }
  }
}
