import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export class InvalidTerminalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTerminalInputError';
  }
}

export class TerminalProfileNotFoundError extends Error {
  readonly profileId: string;

  constructor(profileId: string) {
    super(`Terminal profile not found: ${profileId}`);
    this.name = 'TerminalProfileNotFoundError';
    this.profileId = profileId;
  }
}

export class TerminalProfileNameConflictError extends Error {
  readonly profileName: string;

  constructor(name: string) {
    super(`A terminal profile named "${name}" already exists.`);
    this.name = 'TerminalProfileNameConflictError';
    this.profileName = name;
  }
}

export class TerminalSessionNotFoundError extends Error {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(`Terminal session not found: ${sessionId}`);
    this.name = 'TerminalSessionNotFoundError';
    this.sessionId = sessionId;
  }
}

// ---------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------

export interface TerminalProfileRecord {
  id: string;
  name: string;
  executable: string;
  args: string[];
  /** Variables applied on top of the inherited environment. Never secrets. */
  env: Record<string, string>;
  cwdDefault: string | null;
  startupCommand: string | null;
  projectId: string | null;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateTerminalProfileInput {
  name: string;
  executable: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
  cwdDefault?: string | null;
  startupCommand?: string | null;
  projectId?: string | null;
  isDefault?: boolean;
  now?: number;
}

export interface UpdateTerminalProfileInput {
  name?: string;
  executable?: string;
  args?: readonly string[];
  /** Replaces the whole environment. */
  env?: Readonly<Record<string, string>>;
  cwdDefault?: string | null;
  startupCommand?: string | null;
  projectId?: string | null;
  now?: number;
}

export type TerminalSessionState = 'running' | 'exited' | 'closed' | 'lost';

export interface TerminalSessionRecord {
  id: string;
  profileId: string | null;
  projectId: string | null;
  name: string;
  cwd: string;
  state: TerminalSessionState;
  exitCode: number | null;
  exitSignal: string | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
}

export interface InsertTerminalSessionInput {
  id?: string;
  profileId: string | null;
  projectId: string | null;
  name: string;
  cwd: string;
  now?: number;
}

export interface ListTerminalSessionsOptions {
  states?: readonly TerminalSessionState[];
  projectId?: string;
}

const SESSION_STATES: readonly TerminalSessionState[] = ['running', 'exited', 'closed', 'lost'];
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid terminal database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const field = row[key];
  if (typeof field !== 'string') throw new TypeError(`Terminal row: ${key} must be text.`);
  return field;
}

function optionalText(row: Row, key: string): string | null {
  const field = row[key];
  return typeof field === 'string' ? field : null;
}

function integer(row: Row, key: string): number {
  const field = row[key];
  if (typeof field !== 'number') throw new TypeError(`Terminal row: ${key} must be a number.`);
  return field;
}

function optionalInteger(row: Row, key: string): number | null {
  const field = row[key];
  return typeof field === 'number' ? field : null;
}

function parseArgs(json: string): string[] {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed)
    ? parsed.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function parseEnv(json: string): Record<string, string> {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function mapProfile(value: unknown): TerminalProfileRecord {
  const row = asRow(value);
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    executable: text(row, 'executable'),
    args: parseArgs(text(row, 'args_json')),
    env: parseEnv(text(row, 'env_json')),
    cwdDefault: optionalText(row, 'cwd_default'),
    startupCommand: optionalText(row, 'startup_command'),
    projectId: optionalText(row, 'project_id'),
    isDefault: integer(row, 'is_default') === 1,
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function mapSession(value: unknown): TerminalSessionRecord {
  const row = asRow(value);
  const state = text(row, 'state');
  if (!SESSION_STATES.includes(state as TerminalSessionState)) {
    throw new TypeError(`Terminal row: unknown state ${state}.`);
  }
  return {
    id: text(row, 'id'),
    profileId: optionalText(row, 'profile_id'),
    projectId: optionalText(row, 'project_id'),
    name: text(row, 'name'),
    cwd: text(row, 'cwd'),
    state: state as TerminalSessionState,
    exitCode: optionalInteger(row, 'exit_code'),
    exitSignal: optionalText(row, 'exit_signal'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
    closedAt: optionalInteger(row, 'closed_at'),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function assertName(name: unknown, what: string): asserts name is string {
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    throw new InvalidTerminalInputError(`A ${what} name must be 1-100 characters.`);
  }
}

function assertPlainText(value: unknown, what: string, max: number, allowLineBreaks = false): void {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.length > max ||
    value.includes('\0') ||
    (!allowLineBreaks && /[\r\n]/.test(value))
  ) {
    throw new InvalidTerminalInputError(`The ${what} is invalid.`);
  }
}

function serializeArgs(args: readonly string[]): string {
  if (
    !Array.isArray(args) ||
    args.length > 100 ||
    args.some((arg) => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0'))
  ) {
    throw new InvalidTerminalInputError('Arguments must be up to 100 texts without NUL.');
  }
  return JSON.stringify(args);
}

function serializeEnv(env: Readonly<Record<string, string>>): string {
  if (typeof env !== 'object' || env === null || Array.isArray(env)) {
    throw new InvalidTerminalInputError('The environment must be an object.');
  }
  const entries = Object.entries(env);
  if (entries.length > 200) {
    throw new InvalidTerminalInputError('A terminal profile can set at most 200 variables.');
  }
  for (const [key, value] of entries) {
    if (!ENV_NAME.test(key) || key.length > 200) {
      throw new InvalidTerminalInputError(`Invalid environment variable name: ${key.slice(0, 50)}`);
    }
    if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) {
      throw new InvalidTerminalInputError(`Invalid value for environment variable ${key}.`);
    }
  }
  return JSON.stringify(env);
}

function optionalString(
  value: string | null | undefined,
  what: string,
  max: number,
): string | null {
  if (value === undefined || value === null) return null;
  assertPlainText(value, what, max);
  return value;
}

// ---------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------

/**
 * Terminal profiles (how to start a shell) and the metadata of terminal sessions. The sessions
 * themselves, with their pseudo-terminals, live only in the backend's memory: these rows exist
 * so a restart can report the sessions it could not recover (`markRunningAsLost`).
 */
export class TerminalsRepository {
  private readonly database: DatabaseSync;
  private savepoint = 0;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  // --- profiles ---------------------------------------------------------------------------------

  createProfile(input: CreateTerminalProfileInput): TerminalProfileRecord {
    assertName(input.name, 'profile');
    assertPlainText(input.executable, 'executable', 1024);
    const args = serializeArgs(input.args ?? []);
    const env = serializeEnv(input.env ?? {});
    const cwdDefault = optionalString(input.cwdDefault, 'default working directory', 4096);
    const startupCommand = optionalString(input.startupCommand, 'startup command', 4096);
    const id = randomUUID();
    const now = input.now ?? Date.now();
    return this.transaction(() => {
      if (input.isDefault === true)
        this.database.exec('UPDATE terminal_profiles SET is_default = 0');
      try {
        this.database
          .prepare(
            `INSERT INTO terminal_profiles
               (id, name, executable, args_json, env_json, cwd_default, startup_command,
                project_id, is_default, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.name.trim(),
            input.executable.trim(),
            args,
            env,
            cwdDefault,
            startupCommand,
            input.projectId ?? null,
            input.isDefault === true ? 1 : 0,
            now,
            now,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new TerminalProfileNameConflictError(input.name.trim());
        throw error;
      }
      return this.requireProfile(id);
    });
  }

  getProfile(id: string): TerminalProfileRecord | null {
    const row = this.database.prepare('SELECT * FROM terminal_profiles WHERE id = ?').get(id);
    return row === undefined ? null : mapProfile(row);
  }

  getProfileByName(name: string): TerminalProfileRecord | null {
    const row = this.database
      .prepare('SELECT * FROM terminal_profiles WHERE name = ? COLLATE NOCASE')
      .get(name.trim());
    return row === undefined ? null : mapProfile(row);
  }

  listProfiles(): TerminalProfileRecord[] {
    return this.database
      .prepare('SELECT * FROM terminal_profiles ORDER BY name COLLATE NOCASE, id')
      .all()
      .map(mapProfile);
  }

  getDefaultProfile(): TerminalProfileRecord | null {
    const row = this.database.prepare('SELECT * FROM terminal_profiles WHERE is_default = 1').get();
    return row === undefined ? null : mapProfile(row);
  }

  updateProfile(id: string, updates: UpdateTerminalProfileInput): TerminalProfileRecord {
    return this.transaction(() => {
      const current = this.requireProfile(id);
      const name = updates.name ?? current.name;
      assertName(name, 'profile');
      const executable = updates.executable ?? current.executable;
      assertPlainText(executable, 'executable', 1024);
      const args = serializeArgs(updates.args ?? current.args);
      const env = serializeEnv(updates.env ?? current.env);
      const cwdDefault = optionalString(
        updates.cwdDefault === undefined ? current.cwdDefault : updates.cwdDefault,
        'default working directory',
        4096,
      );
      const startupCommand = optionalString(
        updates.startupCommand === undefined ? current.startupCommand : updates.startupCommand,
        'startup command',
        4096,
      );
      const projectId = updates.projectId === undefined ? current.projectId : updates.projectId;
      try {
        this.database
          .prepare(
            `UPDATE terminal_profiles
                SET name = ?, executable = ?, args_json = ?, env_json = ?, cwd_default = ?,
                    startup_command = ?, project_id = ?, updated_at = ?
              WHERE id = ?`,
          )
          .run(
            name.trim(),
            executable.trim(),
            args,
            env,
            cwdDefault,
            startupCommand,
            projectId,
            updates.now ?? Date.now(),
            id,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new TerminalProfileNameConflictError(name.trim());
        throw error;
      }
      return this.requireProfile(id);
    });
  }

  /** Sessions started from the profile keep their metadata (`profile_id` becomes NULL). */
  deleteProfile(id: string): boolean {
    const result = this.database.prepare('DELETE FROM terminal_profiles WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /** Makes `id` the only default profile. */
  setDefaultProfile(id: string): TerminalProfileRecord {
    return this.transaction(() => {
      this.requireProfile(id);
      this.database
        .prepare('UPDATE terminal_profiles SET is_default = 0 WHERE is_default = 1 AND id <> ?')
        .run(id);
      this.database.prepare('UPDATE terminal_profiles SET is_default = 1 WHERE id = ?').run(id);
      return this.requireProfile(id);
    });
  }

  // --- session metadata -------------------------------------------------------------------------

  insertSession(input: InsertTerminalSessionInput): TerminalSessionRecord {
    assertName(input.name, 'session');
    assertPlainText(input.cwd, 'working directory', 4096);
    const id = input.id ?? randomUUID();
    const now = input.now ?? Date.now();
    this.database
      .prepare(
        `INSERT INTO terminal_sessions
           (id, profile_id, project_id, name, cwd, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`,
      )
      .run(id, input.profileId, input.projectId, input.name.trim(), input.cwd, now, now);
    return this.requireSession(id);
  }

  getSession(id: string): TerminalSessionRecord | null {
    const row = this.database.prepare('SELECT * FROM terminal_sessions WHERE id = ?').get(id);
    return row === undefined ? null : mapSession(row);
  }

  listSessions(options: ListTerminalSessionsOptions = {}): TerminalSessionRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (options.states !== undefined) {
      if (options.states.length === 0) return [];
      clauses.push(`state IN (${options.states.map(() => '?').join(', ')})`);
      params.push(...options.states);
    }
    if (options.projectId !== undefined) {
      clauses.push('project_id = ?');
      params.push(options.projectId);
    }
    const where = clauses.length === 0 ? '' : `WHERE ${clauses.join(' AND ')}`;
    return this.database
      .prepare(`SELECT * FROM terminal_sessions ${where} ORDER BY created_at, id`)
      .all(...params)
      .map(mapSession);
  }

  renameSession(id: string, name: string, now = Date.now()): TerminalSessionRecord {
    assertName(name, 'session');
    const result = this.database
      .prepare('UPDATE terminal_sessions SET name = ?, updated_at = ? WHERE id = ?')
      .run(name.trim(), now, id);
    if (Number(result.changes) === 0) throw new TerminalSessionNotFoundError(id);
    return this.requireSession(id);
  }

  /** Records the end of a session (the shell exited by itself or the user closed it). */
  finishSession(
    id: string,
    state: 'exited' | 'closed',
    result: { exitCode?: number | null; exitSignal?: string | null; now?: number } = {},
  ): TerminalSessionRecord {
    const now = result.now ?? Date.now();
    const changed = this.database
      .prepare(
        `UPDATE terminal_sessions
            SET state = ?, exit_code = COALESCE(?, exit_code), exit_signal = COALESCE(?, exit_signal),
                closed_at = COALESCE(closed_at, ?), updated_at = ?
          WHERE id = ? AND state = 'running'`,
      )
      .run(state, result.exitCode ?? null, result.exitSignal ?? null, now, now, id);
    if (Number(changed.changes) === 0) this.requireSession(id);
    return this.requireSession(id);
  }

  /**
   * Marks every session still `running` as `lost`: a backend that starts has no live terminal,
   * so whatever a previous backend left running cannot be recovered. Returns the sessions marked.
   */
  markRunningAsLost(now = Date.now()): TerminalSessionRecord[] {
    return this.transaction(() => {
      const running = this.listSessions({ states: ['running'] });
      this.database
        .prepare(
          `UPDATE terminal_sessions SET state = 'lost', closed_at = ?, updated_at = ?
            WHERE state = 'running'`,
        )
        .run(now, now);
      return running.map((session) => this.requireSession(session.id));
    });
  }

  deleteSession(id: string): boolean {
    const result = this.database.prepare('DELETE FROM terminal_sessions WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /** Keeps the newest `keep` finished sessions and deletes older ones. Returns how many were deleted. */
  pruneFinishedSessions(keep: number): number {
    const result = this.database
      .prepare(
        `DELETE FROM terminal_sessions
          WHERE state <> 'running'
            AND id NOT IN (
              SELECT id FROM terminal_sessions WHERE state <> 'running'
               ORDER BY COALESCE(closed_at, updated_at) DESC, id DESC LIMIT ?)`,
      )
      .run(Math.max(0, Math.floor(keep)));
    return Number(result.changes);
  }

  private requireProfile(id: string): TerminalProfileRecord {
    const profile = this.getProfile(id);
    if (!profile) throw new TerminalProfileNotFoundError(id);
    return profile;
  }

  private requireSession(id: string): TerminalSessionRecord {
    const session = this.getSession(id);
    if (!session) throw new TerminalSessionNotFoundError(id);
    return session;
  }

  private transaction<T>(work: () => T): T {
    const name = `terminal_sp_${(this.savepoint += 1)}`;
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
