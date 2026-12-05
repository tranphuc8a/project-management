import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  path: string;
  projectType: string | null;
  language: string | null;
  framework: string | null;
  workingDirectory: string;
  defaultPort: number | null;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateProjectInput {
  name: string;
  path: string;
  description?: string;
  projectType?: string | null;
  language?: string | null;
  framework?: string | null;
  workingDirectory?: string;
  defaultPort?: number | null;
  tags?: string[];
}

export type UpdateProjectInput = Partial<Omit<CreateProjectInput, 'path'>> & {
  path?: string;
};

export interface ProjectListOptions {
  search?: string;
  language?: string;
  favorite?: boolean;
  pinned?: boolean;
  includeArchived?: boolean;
  tag?: string;
  limit?: number;
  offset?: number;
  sortBy?: 'name' | 'createdAt' | 'updatedAt' | 'favorite' | 'pinned';
  sortDirection?: 'asc' | 'desc';
}

export interface ProjectModuleRecord {
  id: string;
  projectId: string;
  name: string;
  path: string;
  kind: string;
  defaultPort: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateProjectModuleInput {
  name: string;
  path: string;
  kind: string;
  defaultPort?: number | null;
}

export type UpdateProjectModuleInput = Partial<CreateProjectModuleInput>;

export interface ActionRecord {
  id: string;
  projectId: string;
  moduleId: string | null;
  category: string;
  name: string;
  description: string;
  executable: string;
  args: string[];
  useShell: boolean;
  workingDirectory: string;
  /** Stop the process tree and report `timed_out` after this many ms; null = no timeout. */
  timeoutMs: number | null;
  /** Total attempts per execution (1 = no retry). Stored in `retry_json`. */
  maxAttempts: number;
  /** TCP port the action is expected to listen on (checked before it starts); null = none. */
  port: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateActionInput {
  projectId: string;
  moduleId?: string | null;
  category: string;
  name: string;
  description?: string;
  executable: string;
  args?: string[];
  useShell?: boolean;
  workingDirectory: string;
  timeoutMs?: number | null;
  maxAttempts?: number;
  port?: number | null;
}

export type UpdateActionInput = Partial<Omit<CreateActionInput, 'projectId'>>;

/** An action created together with its project; `moduleIndex` points into the module list. */
export type NewProjectAction = Omit<CreateActionInput, 'projectId' | 'moduleId'> & {
  moduleIndex?: number | null;
};

export interface ImportedProjectRecords {
  project: ProjectRecord;
  modules: ProjectModuleRecord[];
  actions: ActionRecord[];
}

interface ProjectGroup {
  language: string;
  projects: ProjectRecord[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requiredString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new TypeError(`Invalid project database row: ${key} must be a string.`);
  }
  return value;
}

function nullableString(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new TypeError(`Invalid project database row: ${key} must be a string or null.`);
  }
  return value;
}

function numberValue(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Invalid project database row: ${key} must be a number.`);
  }
  return value;
}

function nullableNumber(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (value === null) return null;
  return numberValue(value, key);
}

function booleanValue(row: Record<string, unknown>, key: string): boolean {
  const value = row[key];
  if (value !== 0 && value !== 1) {
    throw new TypeError(`Invalid project database row: ${key} must be 0 or 1.`);
  }
  return value === 1;
}

function jsonStringArray(value: unknown, key: string): string[] {
  if (typeof value !== 'string') {
    throw new TypeError(`Invalid project database row: ${key} must contain JSON text.`);
  }
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new TypeError(`Invalid project database row: ${key} must be a JSON string array.`);
  }
  return parsed;
}

function mapProject(row: unknown): ProjectRecord {
  if (!isRecord(row)) {
    throw new TypeError('Invalid project database row.');
  }
  return {
    id: requiredString(row, 'id'),
    name: requiredString(row, 'name'),
    description: requiredString(row, 'description'),
    path: requiredString(row, 'repo_path'),
    projectType: nullableString(row, 'project_type'),
    language: nullableString(row, 'language'),
    framework: nullableString(row, 'framework'),
    workingDirectory: requiredString(row, 'working_dir'),
    defaultPort: nullableNumber(row, 'default_port'),
    tags: jsonStringArray(row.tags_json, 'tags_json'),
    favorite: booleanValue(row, 'favorite'),
    pinned: booleanValue(row, 'pinned'),
    archived: booleanValue(row, 'archived'),
    createdAt: numberValue(row.created_at, 'created_at'),
    updatedAt: numberValue(row.updated_at, 'updated_at'),
  };
}

function mapModule(row: unknown): ProjectModuleRecord {
  if (!isRecord(row)) {
    throw new TypeError('Invalid project module database row.');
  }
  return {
    id: requiredString(row, 'id'),
    projectId: requiredString(row, 'project_id'),
    name: requiredString(row, 'name'),
    path: requiredString(row, 'path'),
    kind: requiredString(row, 'kind'),
    defaultPort: nullableNumber(row, 'default_port'),
    createdAt: numberValue(row.created_at, 'created_at'),
    updatedAt: numberValue(row.updated_at, 'updated_at'),
  };
}

function mapAction(row: unknown): ActionRecord {
  if (!isRecord(row)) {
    throw new TypeError('Invalid action database row.');
  }
  return {
    id: requiredString(row, 'id'),
    projectId: requiredString(row, 'project_id'),
    moduleId: nullableString(row, 'module_id'),
    category: requiredString(row, 'category'),
    name: requiredString(row, 'name'),
    description: requiredString(row, 'description'),
    executable: requiredString(row, 'executable'),
    args: jsonStringArray(row.args_json, 'args_json'),
    useShell: booleanValue(row, 'use_shell'),
    workingDirectory: requiredString(row, 'working_dir'),
    timeoutMs: nullableNumber(row, 'timeout_ms'),
    maxAttempts: maxAttemptsFromJson(row.retry_json),
    port: nullableNumber(row, 'port'),
    createdAt: numberValue(row.created_at, 'created_at'),
    updatedAt: numberValue(row.updated_at, 'updated_at'),
  };
}

function maxAttemptsFromJson(value: unknown): number {
  if (typeof value !== 'string') return 1;
  const parsed: unknown = JSON.parse(value);
  const attempts = isRecord(parsed) ? parsed.maxAttempts : undefined;
  return typeof attempts === 'number' && Number.isInteger(attempts) && attempts >= 1 ? attempts : 1;
}

function validTimeout(value: number | null | undefined): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError('Action timeout must be a positive integer number of milliseconds.');
  }
  return value;
}

function validPort(value: number | null | undefined): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new TypeError('Action port must be an integer between 1 and 65535.');
  }
  return value;
}

function validMaxAttempts(value: number | undefined): number {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || value < 1 || value > 10) {
    throw new TypeError('Action maxAttempts must be an integer between 1 and 10.');
  }
  return value;
}

function requiredName(value: string, label: string): string {
  const name = value.trim();
  if (!name) {
    throw new TypeError(`${label} must not be empty.`);
  }
  return name;
}

export function groupProjectsByLanguage(projects: readonly ProjectRecord[]): ProjectGroup[] {
  const groups = new Map<string, ProjectRecord[]>();
  for (const project of projects) {
    const language = project.language ?? 'Other';
    const group = groups.get(language) ?? [];
    group.push(project);
    groups.set(language, group);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([language, groupedProjects]) => ({
      language,
      projects: [...groupedProjects].sort((left, right) => left.name.localeCompare(right.name)),
    }));
}

export class ProjectsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  createProject(input: CreateProjectInput): ProjectRecord {
    const name = requiredName(input.name, 'Project name');
    const path = resolve(input.path);
    const workingDirectory = resolve(input.workingDirectory ?? path);
    const tags = input.tags ?? [];
    if (tags.some((tag) => typeof tag !== 'string')) {
      throw new TypeError('Project tags must be strings.');
    }
    const now = Date.now();
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO projects (
          id, name, description, repo_path, project_type, language, framework,
          working_dir, default_port, tags_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        name,
        input.description ?? '',
        path,
        input.projectType ?? null,
        input.language ?? null,
        input.framework ?? null,
        workingDirectory,
        input.defaultPort ?? null,
        JSON.stringify(tags),
        now,
        now,
      );
    const project = this.getProject(id);
    if (!project) {
      throw new Error('Project insert completed but the new record could not be read.');
    }
    return project;
  }

  createProjectWithRelations(
    input: CreateProjectInput,
    modules: readonly CreateProjectModuleInput[],
    actions: readonly NewProjectAction[],
    /** Runs inside the transaction after every record exists; a throw rolls everything back. */
    afterCreate?: (created: ImportedProjectRecords) => void,
  ): ImportedProjectRecords {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const project = this.createProject(input);
      const createdModules = modules.map((module) => this.createModule(project.id, module));
      const createdActions = actions.map(({ moduleIndex, ...action }) => {
        const module =
          moduleIndex === undefined || moduleIndex === null
            ? undefined
            : createdModules[moduleIndex];
        if (moduleIndex !== undefined && moduleIndex !== null && !module) {
          throw new RangeError(`Action module index out of range: ${moduleIndex}`);
        }
        return this.createAction({
          ...action,
          projectId: project.id,
          ...(module ? { moduleId: module.id } : {}),
        });
      });
      const created = { project, modules: createdModules, actions: createdActions };
      afterCreate?.(created);
      this.database.exec('COMMIT');
      return created;
    } catch (error) {
      try {
        this.database.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Project import failed and its transaction could not be rolled back.',
        );
      }
      throw error;
    }
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.database.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return row === undefined ? null : mapProject(row);
  }

  hasProjectPath(path: string): boolean {
    return (
      this.database.prepare('SELECT 1 FROM projects WHERE repo_path = ?').get(resolve(path)) !==
      undefined
    );
  }

  /** The project registered for exactly this directory (compared as given, after `resolve`). */
  getProjectByPath(path: string): ProjectRecord | null {
    const row = this.database
      .prepare('SELECT * FROM projects WHERE repo_path = ?')
      .get(resolve(path));
    return row === undefined ? null : mapProject(row);
  }

  listProjectPaths(): string[] {
    return this.database
      .prepare('SELECT repo_path FROM projects ORDER BY repo_path')
      .all()
      .map((row) => {
        if (!isRecord(row) || typeof row.repo_path !== 'string') {
          throw new TypeError('Invalid project path database row.');
        }
        return row.repo_path;
      });
  }

  updateProject(id: string, updates: UpdateProjectInput): ProjectRecord {
    const current = this.requireProject(id);
    const name =
      updates.name === undefined ? current.name : requiredName(updates.name, 'Project name');
    const path = updates.path === undefined ? current.path : resolve(updates.path);
    const workingDirectory =
      updates.workingDirectory === undefined
        ? current.workingDirectory
        : resolve(updates.workingDirectory);
    const description = updates.description ?? current.description;
    const projectType =
      updates.projectType === undefined ? current.projectType : updates.projectType;
    const language = updates.language === undefined ? current.language : updates.language;
    const framework = updates.framework === undefined ? current.framework : updates.framework;
    const defaultPort =
      updates.defaultPort === undefined ? current.defaultPort : updates.defaultPort;
    const tags = updates.tags ?? current.tags;
    const now = Date.now();

    this.database
      .prepare(
        `UPDATE projects SET name = ?, description = ?, repo_path = ?, project_type = ?,
          language = ?, framework = ?, working_dir = ?, default_port = ?, tags_json = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        name,
        description,
        path,
        projectType,
        language,
        framework,
        workingDirectory,
        defaultPort,
        JSON.stringify(tags),
        now,
        id,
      );

    return this.requireProject(id);
  }

  listProjects(options: ProjectListOptions = {}): ProjectRecord[] {
    const conditions: string[] = [];
    const parameters: Array<string | number> = [];

    if (!options.includeArchived) {
      conditions.push('archived = 0');
    }
    if (options.search?.trim()) {
      const pattern = `%${options.search.trim()}%`;
      conditions.push(
        `(name LIKE ? OR description LIKE ? OR repo_path LIKE ? OR tags_json LIKE ?)`,
      );
      parameters.push(pattern, pattern, pattern, pattern);
    }
    if (options.language !== undefined) {
      conditions.push('language = ? COLLATE NOCASE');
      parameters.push(options.language);
    }
    if (options.favorite !== undefined) {
      conditions.push('favorite = ?');
      parameters.push(Number(options.favorite));
    }
    if (options.pinned !== undefined) {
      conditions.push('pinned = ?');
      parameters.push(Number(options.pinned));
    }
    if (options.tag !== undefined) {
      conditions.push('EXISTS (SELECT 1 FROM json_each(tags_json) WHERE value = ?)');
      parameters.push(options.tag);
    }

    const sortColumns = {
      name: 'name COLLATE NOCASE',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      favorite: 'favorite',
      pinned: 'pinned',
    } as const;
    const sortBy = options.sortBy ?? 'name';
    const direction = options.sortDirection === 'desc' ? 'DESC' : 'ASC';
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Project list limit must be an integer between 1 and 1000.');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RangeError('Project list offset must be a non-negative integer.');
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.database
      .prepare(
        `SELECT * FROM projects ${where}
        ORDER BY ${sortColumns[sortBy]} ${direction}, name COLLATE NOCASE ASC
        LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    return rows.map(mapProject);
  }

  setFavorite(id: string, favorite: boolean): ProjectRecord {
    return this.updateFlag(id, 'favorite', favorite);
  }

  setPinned(id: string, pinned: boolean): ProjectRecord {
    return this.updateFlag(id, 'pinned', pinned);
  }

  setArchived(id: string, archived: boolean): ProjectRecord {
    return this.updateFlag(id, 'archived', archived);
  }

  deleteProject(id: string): boolean {
    return this.database.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  }

  createModule(projectId: string, input: CreateProjectModuleInput): ProjectModuleRecord {
    this.requireProject(projectId);
    const now = Date.now();
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO project_modules (
          id, project_id, name, path, kind, default_port, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        requiredName(input.name, 'Module name'),
        input.path,
        input.kind,
        input.defaultPort ?? null,
        now,
        now,
      );
    const module = this.getModule(id);
    if (!module) {
      throw new Error('Project module insert completed but the new record could not be read.');
    }
    return module;
  }

  getModule(id: string): ProjectModuleRecord | null {
    const row = this.database.prepare('SELECT * FROM project_modules WHERE id = ?').get(id);
    return row === undefined ? null : mapModule(row);
  }

  listModules(projectId: string): ProjectModuleRecord[] {
    return this.database
      .prepare('SELECT * FROM project_modules WHERE project_id = ? ORDER BY name COLLATE NOCASE')
      .all(projectId)
      .map(mapModule);
  }

  updateModule(id: string, updates: UpdateProjectModuleInput): ProjectModuleRecord {
    const current = this.requireModule(id);
    this.database
      .prepare(
        `UPDATE project_modules SET name = ?, path = ?, kind = ?, default_port = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        updates.name === undefined ? current.name : requiredName(updates.name, 'Module name'),
        updates.path ?? current.path,
        updates.kind ?? current.kind,
        updates.defaultPort === undefined ? current.defaultPort : updates.defaultPort,
        Date.now(),
        id,
      );
    return this.requireModule(id);
  }

  deleteModule(id: string): boolean {
    return this.database.prepare('DELETE FROM project_modules WHERE id = ?').run(id).changes > 0;
  }

  createAction(input: CreateActionInput): ActionRecord {
    this.requireProject(input.projectId);
    if (input.moduleId) {
      const module = this.requireModule(input.moduleId);
      if (module.projectId !== input.projectId) {
        throw new Error('An action module must belong to the same project.');
      }
    }
    const now = Date.now();
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO actions (
          id, project_id, module_id, category, name, description, executable, args_json,
          use_shell, working_dir, timeout_ms, retry_json, port, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.moduleId ?? null,
        input.category,
        requiredName(input.name, 'Action name'),
        input.description ?? '',
        requiredName(input.executable, 'Action executable'),
        JSON.stringify(input.args ?? []),
        Number(input.useShell ?? false),
        resolve(input.workingDirectory),
        validTimeout(input.timeoutMs),
        JSON.stringify({ maxAttempts: validMaxAttempts(input.maxAttempts) }),
        validPort(input.port),
        now,
        now,
      );
    const action = this.getAction(id);
    if (!action) {
      throw new Error('Action insert completed but the new record could not be read.');
    }
    return action;
  }

  getAction(id: string): ActionRecord | null {
    const row = this.database.prepare('SELECT * FROM actions WHERE id = ?').get(id);
    return row === undefined ? null : mapAction(row);
  }

  listActions(projectId: string): ActionRecord[] {
    return this.database
      .prepare(
        'SELECT * FROM actions WHERE project_id = ? ORDER BY sort_order, name COLLATE NOCASE',
      )
      .all(projectId)
      .map(mapAction);
  }

  updateAction(id: string, updates: UpdateActionInput): ActionRecord {
    const current = this.requireAction(id);
    if (updates.moduleId) {
      const module = this.requireModule(updates.moduleId);
      if (module.projectId !== current.projectId) {
        throw new Error('An action module must belong to the same project.');
      }
    }
    this.database
      .prepare(
        `UPDATE actions SET module_id = ?, category = ?, name = ?, description = ?, executable = ?,
          args_json = ?, use_shell = ?, working_dir = ?, timeout_ms = ?, retry_json = ?,
          port = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        updates.moduleId === undefined ? current.moduleId : updates.moduleId,
        updates.category ?? current.category,
        updates.name === undefined ? current.name : requiredName(updates.name, 'Action name'),
        updates.description ?? current.description,
        updates.executable === undefined
          ? current.executable
          : requiredName(updates.executable, 'Action executable'),
        JSON.stringify(updates.args ?? current.args),
        Number(updates.useShell ?? current.useShell),
        updates.workingDirectory === undefined
          ? current.workingDirectory
          : resolve(updates.workingDirectory),
        updates.timeoutMs === undefined ? current.timeoutMs : validTimeout(updates.timeoutMs),
        JSON.stringify({
          maxAttempts:
            updates.maxAttempts === undefined
              ? current.maxAttempts
              : validMaxAttempts(updates.maxAttempts),
        }),
        updates.port === undefined ? current.port : validPort(updates.port),
        Date.now(),
        id,
      );
    return this.requireAction(id);
  }

  deleteAction(id: string): boolean {
    return this.database.prepare('DELETE FROM actions WHERE id = ?').run(id).changes > 0;
  }

  private updateFlag(
    id: string,
    column: 'favorite' | 'pinned' | 'archived',
    value: boolean,
  ): ProjectRecord {
    this.database
      .prepare(`UPDATE projects SET ${column} = ?, updated_at = ? WHERE id = ?`)
      .run(Number(value), Date.now(), id);
    return this.requireProject(id);
  }

  private requireProject(id: string): ProjectRecord {
    const project = this.getProject(id);
    if (!project) {
      throw new Error(`Project not found: ${id}`);
    }
    return project;
  }

  private requireModule(id: string): ProjectModuleRecord {
    const module = this.getModule(id);
    if (!module) {
      throw new Error(`Project module not found: ${id}`);
    }
    return module;
  }

  private requireAction(id: string): ActionRecord {
    const action = this.getAction(id);
    if (!action) {
      throw new Error(`Action not found: ${id}`);
    }
    return action;
  }
}
