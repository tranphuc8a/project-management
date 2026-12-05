import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ExecutableProbeResult } from './types';

export interface ExecutableProbeOptions {
  platform?: NodeJS.Platform;
  /** PATH value to search. Default `process.env.PATH`. */
  pathEnv?: string | undefined;
  /** Windows only: extensions tried for a bare name. Default `process.env.PATHEXT`. */
  pathExt?: string | undefined;
}

async function checkFile(path: string, platform: NodeJS.Platform): Promise<ExecutableProbeResult> {
  let info;
  try {
    info = await stat(path);
  } catch {
    return { available: false, resolvedPath: null, reason: 'executable_not_found' };
  }
  if (!info.isFile()) return { available: false, resolvedPath: null, reason: 'not_a_file' };
  if (platform !== 'win32') {
    try {
      await access(path, constants.X_OK);
    } catch {
      return { available: false, resolvedPath: null, reason: 'not_executable' };
    }
  }
  return { available: true, resolvedPath: path, reason: null };
}

/**
 * Locates `executable` (absolute path, or a command name searched on PATH) without running it.
 * Unavailable results carry a reason; nothing is ever substituted.
 */
export async function probeExecutable(
  executable: string,
  options: ExecutableProbeOptions = {},
): Promise<ExecutableProbeResult> {
  const platform = options.platform ?? process.platform;
  const trimmed = executable.trim();
  if (trimmed === '' || /[\0\r\n]/.test(trimmed)) {
    return { available: false, resolvedPath: null, reason: 'executable_not_found' };
  }
  const extensions =
    platform === 'win32'
      ? [
          '',
          ...(options.pathExt ?? process.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD')
            .split(';')
            .filter((entry) => entry !== ''),
        ]
      : [''];
  const hasDirectory = isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\');
  const directories = hasDirectory
    ? ['']
    : (options.pathEnv ?? process.env['PATH'] ?? '').split(delimiter).filter((d) => d !== '');
  let firstFailure: ExecutableProbeResult | null = null;
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate =
        directory === '' ? trimmed + extension : join(directory, trimmed + extension);
      const result = await checkFile(candidate, platform);
      if (result.available) return result;
      if (result.reason !== 'executable_not_found') firstFailure ??= result;
    }
  }
  return firstFailure ?? { available: false, resolvedPath: null, reason: 'executable_not_found' };
}
