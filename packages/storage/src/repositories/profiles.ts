import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export class InvalidProfileInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidProfileInputError';
  }
}

export class AppProfileNotFoundError extends Error {
  readonly profileId: string;

  constructor(profileId: string) {
    super(`Application profile not found: ${profileId}`);
    this.name = 'AppProfileNotFoundError';
    this.profileId = profileId;
  }
}

export class AppProfileNameConflictError extends Error {
  readonly profileName: string;

  constructor(name: string) {
    super(`An application profile named "${name}" already exists.`);
    this.name = 'AppProfileNameConflictError';
    this.profileName = name;
  }
}

// ---------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------

export type AppProfileSettings = Record<string, unknown>;

export interface AppProfileRecord {
  id: string;
  name: string;
  settings: AppProfileSettings;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAppProfileInput {
  name: string;
  settings?: AppProfileSettings;
  now?: number;
}

export interface UpdateAppProfileInput {
  name?: string;
  /** Replaces the whole settings object. */
  settings?: AppProfileSettings;
  now?: number;
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid application profile database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const field = row[key];
  if (typeof field !== 'string') throw new TypeError(`Profile row: ${key} must be text.`);
  return field;
}

function integer(row: Row, key: string): number {
  const field = row[key];
  if (typeof field !== 'number') throw new TypeError(`Profile row: ${key} must be a number.`);
  return field;
}

function mapProfile(value: unknown): AppProfileRecord {
  const row = asRow(value);
  const parsed: unknown = JSON.parse(text(row, 'settings_json'));
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    settings: isPlainObject(parsed) ? parsed : {},
    isActive: integer(row, 'is_active') === 1,
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function assertName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    throw new InvalidProfileInputError('A profile name must be 1-100 characters.');
  }
}

function serializeSettings(settings: unknown): string {
  if (!isPlainObject(settings)) {
    throw new InvalidProfileInputError('Profile settings must be an object.');
  }
  const json = JSON.stringify(settings);
  if (json.length > 64 * 1024) {
    throw new InvalidProfileInputError('Profile settings are larger than 64 KiB.');
  }
  return json;
}

// ---------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------

/**
 * Application (UI) profiles. Exactly one profile can be active; `activateProfile` switches in a
 * single transaction so the "at most one active" invariant (also enforced by a partial unique
 * index) never has a window where two rows are active or the previous one is lost on failure.
 */
export class ProfilesRepository {
  private readonly database: DatabaseSync;
  private savepoint = 0;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  createProfile(input: CreateAppProfileInput): AppProfileRecord {
    assertName(input.name);
    const settings = serializeSettings(input.settings ?? {});
    const id = randomUUID();
    const now = input.now ?? Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO app_profiles (id, name, settings_json, is_active, created_at, updated_at)
           VALUES (?, ?, ?, 0, ?, ?)`,
        )
        .run(id, input.name.trim(), settings, now, now);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppProfileNameConflictError(input.name.trim());
      throw error;
    }
    return this.requireProfile(id);
  }

  getProfile(id: string): AppProfileRecord | null {
    const row = this.database.prepare('SELECT * FROM app_profiles WHERE id = ?').get(id);
    return row === undefined ? null : mapProfile(row);
  }

  listProfiles(): AppProfileRecord[] {
    return this.database
      .prepare('SELECT * FROM app_profiles ORDER BY name COLLATE NOCASE, id')
      .all()
      .map(mapProfile);
  }

  getActiveProfile(): AppProfileRecord | null {
    const row = this.database.prepare('SELECT * FROM app_profiles WHERE is_active = 1').get();
    return row === undefined ? null : mapProfile(row);
  }

  updateProfile(id: string, updates: UpdateAppProfileInput): AppProfileRecord {
    return this.transaction(() => {
      const current = this.requireProfile(id);
      const name = updates.name ?? current.name;
      assertName(name);
      const settings = serializeSettings(updates.settings ?? current.settings);
      try {
        this.database
          .prepare(
            'UPDATE app_profiles SET name = ?, settings_json = ?, updated_at = ? WHERE id = ?',
          )
          .run(name.trim(), settings, updates.now ?? Date.now(), id);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppProfileNameConflictError(name.trim());
        throw error;
      }
      return this.requireProfile(id);
    });
  }

  /** Deleting the active profile leaves no profile active (the defaults apply). */
  deleteProfile(id: string): boolean {
    const result = this.database.prepare('DELETE FROM app_profiles WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /** Makes `id` the only active profile. An unknown id changes nothing. */
  activateProfile(id: string): AppProfileRecord {
    return this.transaction(() => {
      this.requireProfile(id);
      this.database
        .prepare('UPDATE app_profiles SET is_active = 0 WHERE is_active = 1 AND id <> ?')
        .run(id);
      this.database.prepare('UPDATE app_profiles SET is_active = 1 WHERE id = ?').run(id);
      return this.requireProfile(id);
    });
  }

  private requireProfile(id: string): AppProfileRecord {
    const profile = this.getProfile(id);
    if (!profile) throw new AppProfileNotFoundError(id);
    return profile;
  }

  private transaction<T>(work: () => T): T {
    const name = `profile_sp_${(this.savepoint += 1)}`;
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
