import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ExternalEditorInfoDto, FileErrorCode } from '@dwp/contracts';
import { FileGuardError, type ResolvedPath } from '@dwp/host';

type MaybePromise<T> = T | Promise<T>;

/** A configured external editor. `args` are templates: `{file}` and `{line}` are the only placeholders. */
export interface EditorDefinition {
  id: string;
  name: string;
  /** Absolute path, or a bare command name looked up on PATH. Never run through a shell. */
  executable: string;
  /** Argument templates, for example `['-g', '{file}:{line}']`. Empty means `['{file}']`. */
  args: readonly string[];
  /** False when the user disabled the editor. */
  enabled?: boolean;
}

/** Port to the configured editors (backed by the `external_editors` table; faked in tests). */
export interface EditorCatalog {
  list(): MaybePromise<readonly EditorDefinition[]>;
  get(id: string): MaybePromise<EditorDefinition | null>;
}

export type EditorUnavailableReason =
  | 'not_configured'
  | 'disabled'
  | 'invalid_definition'
  | 'executable_not_found'
  | 'executable_not_runnable'
  | 'spawn_failed';

/** The requested editor is missing or cannot be run. The launcher never substitutes another one. */
export class EditorUnavailableError extends Error {
  readonly code: FileErrorCode = 'EDITOR_UNAVAILABLE';
  readonly editorId: string;
  readonly reason: EditorUnavailableReason;

  constructor(editorId: string, reason: EditorUnavailableReason, message: string) {
    super(message);
    this.name = 'EditorUnavailableError';
    this.editorId = editorId;
    this.reason = reason;
  }
}

export interface EditorSpawner {
  /** Starts `executable` with `args` detached from the portal, without a shell or inherited stdio. */
  spawn(executable: string, args: readonly string[]): Promise<{ pid: number | null }>;
}

export const nodeEditorSpawner: EditorSpawner = {
  spawn(executable, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, [...args], {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
      });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve({ pid: child.pid ?? null });
      });
    });
  },
};

export interface ExternalEditorLauncherOptions {
  catalog: EditorCatalog;
  spawner?: EditorSpawner;
  /** Test hook; defaults to the process environment's PATH. */
  pathEnv?: string;
}

export interface EditorLaunchRequest {
  editorId: string;
  /** A path that already went through the file guard. */
  file: ResolvedPath;
  line?: number | undefined;
}

export interface EditorLaunchResult {
  editorId: string;
  pid: number | null;
}

const MAX_LINE = 10_000_000;

function hasControlCharacters(value: string): boolean {
  return /[\0\r\n]/.test(value);
}

export class ExternalEditorLauncher {
  private readonly catalog: EditorCatalog;
  private readonly spawner: EditorSpawner;
  private readonly pathEnv: string | undefined;

  constructor(options: ExternalEditorLauncherOptions) {
    this.catalog = options.catalog;
    this.spawner = options.spawner ?? nodeEditorSpawner;
    this.pathEnv = options.pathEnv;
  }

  /** Every configured editor with its current availability (no silent fallback is applied). */
  async list(): Promise<ExternalEditorInfoDto[]> {
    const editors = await this.catalog.list();
    const result: ExternalEditorInfoDto[] = [];
    for (const editor of editors) {
      let unavailableReason: string | null = null;
      try {
        await this.prepare(editor);
      } catch (error) {
        if (!(error instanceof EditorUnavailableError)) throw error;
        unavailableReason = error.message;
      }
      result.push({
        id: editor.id,
        name: editor.name,
        available: unavailableReason === null,
        unavailableReason,
      });
    }
    return result;
  }

  async launch(request: EditorLaunchRequest): Promise<EditorLaunchResult> {
    const editor = await this.catalog.get(request.editorId);
    if (!editor) {
      throw new EditorUnavailableError(
        request.editorId,
        'not_configured',
        `External editor "${request.editorId}" is not configured.`,
      );
    }
    const { executable, templates } = await this.prepare(editor);
    const args = this.buildArguments(templates, request);
    try {
      const { pid } = await this.spawner.spawn(executable, args);
      return { editorId: editor.id, pid };
    } catch (error) {
      throw new EditorUnavailableError(
        editor.id,
        'spawn_failed',
        `Could not start ${editor.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Validates the definition and returns the absolute, runnable executable. */
  private async prepare(
    editor: EditorDefinition,
  ): Promise<{ executable: string; templates: readonly string[] }> {
    const fail = (reason: EditorUnavailableReason, message: string): never => {
      throw new EditorUnavailableError(editor.id, reason, message);
    };
    if (editor.enabled === false) fail('disabled', `${editor.name} is disabled.`);
    const templates = editor.args.length === 0 ? ['{file}'] : editor.args;
    if (
      typeof editor.executable !== 'string' ||
      editor.executable.length === 0 ||
      hasControlCharacters(editor.executable) ||
      templates.some(
        (template) => typeof template !== 'string' || hasControlCharacters(template),
      ) ||
      !templates.some((template) => template.includes('{file}'))
    ) {
      fail(
        'invalid_definition',
        `${editor.name} has an invalid configuration (an executable and an argument containing {file} are required).`,
      );
    }
    const executable = await this.findExecutable(editor);
    return { executable, templates };
  }

  private async findExecutable(editor: EditorDefinition): Promise<string> {
    const missing = (): never => {
      throw new EditorUnavailableError(
        editor.id,
        'executable_not_found',
        `${editor.name} is not installed or not on PATH: ${editor.executable}`,
      );
    };
    const candidates: string[] = [];
    if (isAbsolute(editor.executable)) {
      candidates.push(editor.executable);
    } else if (/[\\/]/.test(editor.executable)) {
      throw new EditorUnavailableError(
        editor.id,
        'invalid_definition',
        `${editor.name}: the executable must be an absolute path or a bare command name.`,
      );
    } else {
      const extensions =
        process.platform === 'win32'
          ? ['', ...(process.env.PATHEXT?.split(';').filter(Boolean) ?? ['.EXE', '.CMD'])]
          : [''];
      for (const directory of (this.pathEnv ?? process.env.PATH ?? '').split(delimiter)) {
        if (!directory) continue;
        for (const extension of extensions)
          candidates.push(join(directory, editor.executable + extension));
      }
    }
    for (const candidate of candidates) {
      let info;
      try {
        info = await stat(candidate);
      } catch {
        continue;
      }
      if (!info.isFile()) continue;
      try {
        await access(candidate, fsConstants.X_OK);
      } catch {
        throw new EditorUnavailableError(
          editor.id,
          'executable_not_runnable',
          `${editor.name} cannot be run (no execute permission): ${candidate}`,
        );
      }
      return candidate;
    }
    return missing();
  }

  /**
   * Substitutes `{file}` and `{line}` only. Callers cannot add arguments, and a value inserted by a
   * placeholder never becomes an option (an argument starting with `-` is refused unless the
   * template itself starts with `-`).
   */
  private buildArguments(templates: readonly string[], request: EditorLaunchRequest): string[] {
    const line = request.line ?? 1;
    if (!Number.isInteger(line) || line < 1 || line > MAX_LINE) {
      throw new FileGuardError(
        'INVALID_PATH',
        `The line number must be between 1 and ${MAX_LINE}.`,
      );
    }
    const file = request.file.path;
    if (file.startsWith('-') || hasControlCharacters(file)) {
      throw new FileGuardError('INVALID_PATH', 'The file path cannot be passed to an editor.');
    }
    return templates.map((template) => {
      const value = template.split('{file}').join(file).split('{line}').join(String(line));
      if (value.startsWith('-') && !template.startsWith('-')) {
        throw new FileGuardError('INVALID_PATH', 'An editor argument would be read as an option.');
      }
      return value;
    });
  }
}
