import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export class RepoNotFoundError extends Error {
  readonly repoId: string;

  constructor(repoId: string) {
    super(`Repository not found: ${repoId}`);
    this.name = 'RepoNotFoundError';
    this.repoId = repoId;
  }
}

export class RepoPathConflictError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`A repository is already registered for ${path}`);
    this.name = 'RepoPathConflictError';
    this.path = path;
  }
}

export class InvalidRepoInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRepoInputError';
  }
}

// ---------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------

export interface RepoRecord {
  id: string;
  name: string;
  /** Absolute path after `realpath`; unique. */
  path: string;
  isGit: boolean;
  tags: string[];
  description: string;
  createdAt: number;
  updatedAt: number;
  lastCheckedAt: number | null;
}

export interface CreateRepoInput {
  name: string;
  path: string;
  isGit: boolean;
  tags?: string[];
  description?: string;
  now?: number;
}

export interface UpdateRepoInput {
  name?: string;
  tags?: string[];
  description?: string;
  now?: number;
}

export interface RepoListOptions {
  /** Matched (case-insensitively) against name, path and description. */
  query?: string;
  isGit?: boolean;
  tag?: string;
  limit?: number;
  offset?: number;
}

type Row = Record<string, unknown>;

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new TypeError(`Expected ${key} to be text.`);
  return value;
}

function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value === 'bigint') return Number(value);
  if (typeof value !== 'number') throw new TypeError(`Expected ${key} to be an integer.`);
  return value;
}

function mapRepo(value: unknown): RepoRecord {
  const row = value as Row;
  const tags: unknown = JSON.parse(text(row, 'tags_json'));
  const checked = row.last_checked_at;
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    path: text(row, 'path'),
    isGit: integer(row, 'is_git') === 1,
    tags: Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string') : [],
    description: text(row, 'description'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
    lastCheckedAt: checked === null || checked === undefined ? null : Number(checked),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed|constraint failed: UNIQUE/i.test(error.message)
  );
}

function assertName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new InvalidRepoInputError('A repository name is required.');
  }
}

function cleanTags(tags: readonly string[] | undefined): string[] {
  return [...new Set((tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0))];
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// ---------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------

/** Persistence of registered Git repositories (`git_repos`). Never touches the file system. */
export class ReposRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  createRepo(input: CreateRepoInput): RepoRecord {
    assertName(input.name);
    const id = randomUUID();
    const now = input.now ?? Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO git_repos
             (id, name, path, is_git, tags_json, description, created_at, updated_at, last_checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name.trim(),
          input.path,
          input.isGit ? 1 : 0,
          JSON.stringify(cleanTags(input.tags)),
          input.description ?? '',
          now,
          now,
          now,
        );
    } catch (error) {
      if (isUniqueViolation(error)) throw new RepoPathConflictError(input.path);
      throw error;
    }
    return this.requireRepo(id);
  }

  getRepo(id: string): RepoRecord | null {
    const row = this.database.prepare('SELECT * FROM git_repos WHERE id = ?').get(id);
    return row === undefined ? null : mapRepo(row);
  }

  getRepoByPath(path: string): RepoRecord | null {
    const row = this.database.prepare('SELECT * FROM git_repos WHERE path = ?').get(path);
    return row === undefined ? null : mapRepo(row);
  }

  private requireRepo(id: string): RepoRecord {
    const repo = this.getRepo(id);
    if (!repo) throw new RepoNotFoundError(id);
    return repo;
  }

  /** Matching repositories in name order, and how many match without paging. */
  listRepos(options: RepoListOptions = {}): { items: RepoRecord[]; total: number } {
    const conditions: string[] = [];
    const parameters: Array<string | number> = [];
    const query = options.query?.trim();
    if (query) {
      const pattern = `%${escapeLike(query)}%`;
      conditions.push(
        `(name LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')`,
      );
      parameters.push(pattern, pattern, pattern);
    }
    if (options.isGit !== undefined) {
      conditions.push('is_git = ?');
      parameters.push(options.isGit ? 1 : 0);
    }
    if (options.tag !== undefined) {
      conditions.push('EXISTS (SELECT 1 FROM json_each(tags_json) WHERE value = ?)');
      parameters.push(options.tag);
    }
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Repository list limit must be an integer between 1 and 1000.');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RangeError('Repository list offset must be a non-negative integer.');
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.database
      .prepare(
        `SELECT * FROM git_repos ${where}
         ORDER BY name COLLATE NOCASE ASC, path ASC LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const count = this.database
      .prepare(`SELECT COUNT(*) AS total FROM git_repos ${where}`)
      .get(...parameters) as Row | undefined;
    return { items: rows.map(mapRepo), total: count ? integer(count, 'total') : 0 };
  }

  updateRepo(id: string, updates: UpdateRepoInput): RepoRecord {
    const current = this.requireRepo(id);
    if (updates.name !== undefined) assertName(updates.name);
    this.database
      .prepare(
        'UPDATE git_repos SET name = ?, tags_json = ?, description = ?, updated_at = ? WHERE id = ?',
      )
      .run(
        updates.name?.trim() ?? current.name,
        JSON.stringify(updates.tags === undefined ? current.tags : cleanTags(updates.tags)),
        updates.description ?? current.description,
        updates.now ?? Date.now(),
        id,
      );
    return this.requireRepo(id);
  }

  /** Records the outcome of an `is_git` check. */
  markChecked(id: string, isGit: boolean, now = Date.now()): RepoRecord {
    this.requireRepo(id);
    this.database
      .prepare('UPDATE git_repos SET is_git = ?, last_checked_at = ?, updated_at = ? WHERE id = ?')
      .run(isGit ? 1 : 0, now, now, id);
    return this.requireRepo(id);
  }

  /** Deletes the registration only; the directory is never touched. */
  deleteRepo(id: string): boolean {
    return Number(this.database.prepare('DELETE FROM git_repos WHERE id = ?').run(id).changes) > 0;
  }
}
