import fs from "node:fs";
import path from "node:path";

/**
 * Generic PATH lookups shared by both platform adapters. They do not branch on
 * platform themselves — each adapter supplies its own extensions and rules
 * (Constitution III). Read-only filesystem checks; never spawns anything.
 */

function pathDirectories(env: Record<string, string | undefined>): string[] {
  const value = env.PATH ?? env.Path ?? "";
  return value.split(path.delimiter).filter(Boolean);
}

export function isOnPath(candidateNames: string[]): boolean {
  for (const dir of pathDirectories(process.env)) {
    for (const name of candidateNames) {
      try {
        if (fs.existsSync(path.join(dir, name))) return true;
      } catch {
        // unreadable PATH entry — skip it, don't fail the whole check
      }
    }
  }
  return false;
}

export interface ExecutableLookup {
  /**
   * Windows' PATHEXT (".EXE", ".CMD", …). When non-empty, only files ending in one
   * of these run — exactly as on Windows, where an extensionless file (e.g. the
   * bash `npm` script installed next to `npm.cmd`) is never executed.
   */
  extensions: string[];
  /** Whether a candidate must also carry the execute permission (POSIX). */
  requireExecutePermission: boolean;
}

/**
 * Resolves a command the way the OS would: a path (relative to `cwd`) is
 * checked directly, a bare name is searched on the PATH from `env`. Returns the
 * resolved file, or null when nothing would run.
 */
export function findExecutable(
  command: string,
  cwd: string,
  env: Record<string, string | undefined>,
  lookup: ExecutableLookup,
): string | null {
  const extensions = lookup.extensions.map((ext) => ext.toLowerCase());
  const candidates = (base: string) => {
    if (extensions.length === 0) return [base];
    const hasRunnableExtension = extensions.includes(path.extname(base).toLowerCase());
    return hasRunnableExtension ? [base] : extensions.map((ext) => base + ext);
  };
  const isRunnable = (file: string) => {
    try {
      if (!fs.statSync(file).isFile()) return false;
      if (lookup.requireExecutePermission) fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };

  if (path.isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return candidates(path.resolve(cwd, command)).find(isRunnable) ?? null;
  }
  for (const dir of pathDirectories(env)) {
    const found = candidates(path.join(dir, command)).find(isRunnable);
    if (found) return found;
  }
  return null;
}
