import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export class InvalidEditorInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEditorInputError';
  }
}

export class EditorNotFoundError extends Error {
  readonly editorId: string;

  constructor(editorId: string) {
    super(`External editor not found: ${editorId}`);
    this.name = 'EditorNotFoundError';
    this.editorId = editorId;
  }
}

export class EditorNameConflictError extends Error {
  readonly editorName: string;

  constructor(name: string) {
    super(`An external editor named "${name}" already exists.`);
    this.name = 'EditorNameConflictError';
    this.editorName = name;
  }
}

// ---------------------------------------------------------------------------------------------
// Records and validation
// ---------------------------------------------------------------------------------------------

/** Placeholders an argument template may contain. */
export const EDITOR_PLACEHOLDERS = ['file', 'line'] as const;
export const DEFAULT_EDITOR_ARGS_TEMPLATE: readonly string[] = ['{file}'];

export interface ExternalEditorRecord {
  id: string;
  name: string;
  executable: string;
  /** One entry per argument; `{file}` and `{line}` are substituted. Never a shell command line. */
  argsTemplate: string[];
  /** Result of the last availability probe; null when never checked. */
  available: boolean | null;
  unavailableReason: string | null;
  availableCheckedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateExternalEditorInput {
  name: string;
  executable: string;
  argsTemplate?: readonly string[];
  now?: number;
}

export interface UpdateExternalEditorInput {
  name?: string;
  executable?: string;
  argsTemplate?: readonly string[];
  now?: number;
}

export interface EditorAvailabilityInput {
  available: boolean;
  reason?: string | null;
  checkedAt?: number;
}

export function assertEditorName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    throw new InvalidEditorInputError('An editor name must be 1-100 characters.');
  }
}

export function assertEditorExecutable(executable: unknown): asserts executable is string {
  if (
    typeof executable !== 'string' ||
    executable.trim() === '' ||
    executable.length > 1024 ||
    /[\0\r\n]/.test(executable)
  ) {
    throw new InvalidEditorInputError(
      'An editor executable must be a non-empty path or command name without line breaks.',
    );
  }
}

/**
 * An argument template is a list of arguments (no shell syntax): every `{...}` must be a known
 * placeholder and `{file}` must appear at least once so the editor receives the file to open.
 */
export function assertEditorArgsTemplate(template: unknown): asserts template is string[] {
  if (!Array.isArray(template) || template.length > 50) {
    throw new InvalidEditorInputError('Editor arguments must be a list of at most 50 entries.');
  }
  let hasFile = false;
  for (const entry of template as unknown[]) {
    if (typeof entry !== 'string' || entry.length > 1024 || entry.includes('\0')) {
      throw new InvalidEditorInputError('Every editor argument must be text without NUL.');
    }
    for (const match of entry.matchAll(/\{([^{}]*)\}/g)) {
      const placeholder = match[1] ?? '';
      if (!(EDITOR_PLACEHOLDERS as readonly string[]).includes(placeholder)) {
        throw new InvalidEditorInputError(
          `Unknown placeholder "{${placeholder}}" (allowed: ${EDITOR_PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}).`,
        );
      }
      if (placeholder === 'file') hasFile = true;
    }
  }
  if (!hasFile) {
    throw new InvalidEditorInputError('The editor arguments must contain the {file} placeholder.');
  }
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid external editor database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const field = row[key];
  if (typeof field !== 'string') throw new TypeError(`Editor row: ${key} must be text.`);
  return field;
}

function nullableText(row: Row, key: string): string | null {
  const field = row[key];
  if (field === null) return null;
  if (typeof field !== 'string') throw new TypeError(`Editor row: ${key} must be text.`);
  return field;
}

function integer(row: Row, key: string): number {
  const field = row[key];
  if (typeof field !== 'number') throw new TypeError(`Editor row: ${key} must be a number.`);
  return field;
}

function nullableInteger(row: Row, key: string): number | null {
  const field = row[key];
  if (field === null) return null;
  if (typeof field !== 'number') throw new TypeError(`Editor row: ${key} must be a number.`);
  return field;
}

function mapEditor(value: unknown): ExternalEditorRecord {
  const row = asRow(value);
  const parsed: unknown = JSON.parse(text(row, 'args_template_json'));
  const availability = nullableInteger(row, 'available');
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    executable: text(row, 'executable'),
    argsTemplate: Array.isArray(parsed)
      ? parsed.filter((a): a is string => typeof a === 'string')
      : [],
    available: availability === null ? null : availability === 1,
    unavailableReason: nullableText(row, 'unavailable_reason'),
    availableCheckedAt: nullableInteger(row, 'available_checked_at'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

// ---------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------

export class ExternalEditorsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  createEditor(input: CreateExternalEditorInput): ExternalEditorRecord {
    assertEditorName(input.name);
    assertEditorExecutable(input.executable);
    const template = [...(input.argsTemplate ?? DEFAULT_EDITOR_ARGS_TEMPLATE)];
    assertEditorArgsTemplate(template);
    const id = randomUUID();
    const now = input.now ?? Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO external_editors (id, name, executable, args_template_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, input.name.trim(), input.executable.trim(), JSON.stringify(template), now, now);
    } catch (error) {
      if (isUniqueViolation(error)) throw new EditorNameConflictError(input.name.trim());
      throw error;
    }
    return this.requireEditor(id);
  }

  getEditor(id: string): ExternalEditorRecord | null {
    const row = this.database.prepare('SELECT * FROM external_editors WHERE id = ?').get(id);
    return row === undefined ? null : mapEditor(row);
  }

  listEditors(): ExternalEditorRecord[] {
    return this.database
      .prepare('SELECT * FROM external_editors ORDER BY name COLLATE NOCASE, id')
      .all()
      .map(mapEditor);
  }

  /** Changing what gets launched clears the stale availability result. */
  updateEditor(id: string, updates: UpdateExternalEditorInput): ExternalEditorRecord {
    const current = this.requireEditor(id);
    const name = updates.name ?? current.name;
    const executable = updates.executable ?? current.executable;
    const template = [...(updates.argsTemplate ?? current.argsTemplate)];
    assertEditorName(name);
    assertEditorExecutable(executable);
    assertEditorArgsTemplate(template);
    const launchChanged = executable.trim() !== current.executable;
    try {
      this.database
        .prepare(
          `UPDATE external_editors SET name = ?, executable = ?, args_template_json = ?,
             available = CASE WHEN ? THEN NULL ELSE available END,
             unavailable_reason = CASE WHEN ? THEN NULL ELSE unavailable_reason END,
             available_checked_at = CASE WHEN ? THEN NULL ELSE available_checked_at END,
             updated_at = ? WHERE id = ?`,
        )
        .run(
          name.trim(),
          executable.trim(),
          JSON.stringify(template),
          launchChanged ? 1 : 0,
          launchChanged ? 1 : 0,
          launchChanged ? 1 : 0,
          updates.now ?? Date.now(),
          id,
        );
    } catch (error) {
      if (isUniqueViolation(error)) throw new EditorNameConflictError(name.trim());
      throw error;
    }
    return this.requireEditor(id);
  }

  deleteEditor(id: string): boolean {
    const result = this.database.prepare('DELETE FROM external_editors WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /** Stores the outcome of an availability probe (derived state, not part of backups). */
  recordAvailability(id: string, input: EditorAvailabilityInput): ExternalEditorRecord {
    this.requireEditor(id);
    this.database
      .prepare(
        'UPDATE external_editors SET available = ?, unavailable_reason = ?, available_checked_at = ? WHERE id = ?',
      )
      .run(
        input.available ? 1 : 0,
        input.available ? null : (input.reason ?? 'unavailable'),
        input.checkedAt ?? Date.now(),
        id,
      );
    return this.requireEditor(id);
  }

  private requireEditor(id: string): ExternalEditorRecord {
    const editor = this.getEditor(id);
    if (!editor) throw new EditorNotFoundError(id);
    return editor;
  }
}
