import { constants as fsConstants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

export type ToolUnavailableReason =
  'not_configured' | 'executable_not_found' | 'executable_not_runnable' | 'not_a_file';

export interface ExecutableProbeResult {
  available: boolean;
  /** Absolute path the executable resolved to; null when unavailable. */
  resolvedPath: string | null;
  reason: ToolUnavailableReason | null;
}

/** Decides whether an executable (absolute path or bare command name) can be run. */
export type ExecutableProbe = (executable: string) => Promise<ExecutableProbeResult>;

export interface ExecutableProbeOptions {
  /** PATH to search for bare command names. Default: the process environment's PATH. */
  pathEnv?: string;
  platform?: NodeJS.Platform;
  /** Windows executable extensions. Default: PATHEXT or `.COM;.EXE;.BAT;.CMD`. */
  pathExt?: string;
}

const UNAVAILABLE: ExecutableProbeResult = {
  available: false,
  resolvedPath: null,
  reason: 'executable_not_found',
};

/**
 * Real-filesystem probe: a path (absolute or containing a separator) is checked as is, a bare
 * name is searched on PATH. A directory, or a file without execute permission, is reported as
 * such. Nothing is ever substituted for a missing tool.
 */
export function createExecutableProbe(options: ExecutableProbeOptions = {}): ExecutableProbe {
  const platform = options.platform ?? process.platform;
  const windows = platform === 'win32';

  const candidatesFor = (executable: string): string[] => {
    const hasSeparator = executable.includes('/') || (windows && executable.includes('\\'));
    const extensions = windows
      ? (options.pathExt ?? process.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter((ext) => ext !== '')
      : [];
    const withExtensions = (base: string): string[] =>
      windows && !/\.[A-Za-z0-9]+$/.test(base)
        ? [base, ...extensions.map((ext) => base + ext)]
        : [base];
    if (isAbsolute(executable) || hasSeparator) return withExtensions(resolve(executable));
    const directories = (options.pathEnv ?? process.env['PATH'] ?? '')
      .split(delimiter)
      .filter((directory) => directory !== '');
    return directories.flatMap((directory) => withExtensions(join(directory, executable)));
  };

  return async (executable) => {
    let found: ExecutableProbeResult | null = null;
    for (const candidate of candidatesFor(executable)) {
      let info;
      try {
        info = await stat(candidate);
      } catch {
        continue;
      }
      if (!info.isFile()) {
        found ??= { available: false, resolvedPath: null, reason: 'not_a_file' };
        continue;
      }
      try {
        await access(candidate, windows ? fsConstants.F_OK : fsConstants.X_OK);
        return { available: true, resolvedPath: candidate, reason: null };
      } catch {
        found ??= { available: false, resolvedPath: null, reason: 'executable_not_runnable' };
      }
    }
    return found ?? UNAVAILABLE;
  };
}

/** Substitutes `{file}` and `{line}` in an argument template. A missing line becomes `1`. */
export function renderEditorArgs(
  template: readonly string[],
  values: { file: string; line?: number | undefined },
): string[] {
  const line = String(values.line !== undefined && values.line >= 1 ? Math.floor(values.line) : 1);
  return template.map((argument) =>
    argument.replace(/\{(file|line)\}/g, (_match, name: string) =>
      name === 'file' ? values.file : line,
    ),
  );
}
