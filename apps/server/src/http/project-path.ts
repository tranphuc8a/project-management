import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** True when `candidatePath` (relative to or absolute under `projectPath`) stays inside the project. */
export function isWithinProject(projectPath: string, candidatePath: string): boolean {
  const resolvedPath = resolve(projectPath, candidatePath);
  const relativePath = relative(projectPath, resolvedPath);
  return relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath);
}

/**
 * Resolves an existing directory (symlinks followed) that must stay inside the project.
 * Returns the path relative to the project (`.` for the root), or null when it escapes or is not
 * a directory. Missing paths reject with the underlying filesystem error (ENOENT, ...).
 */
export async function normalizeProjectDirectory(
  projectPath: string,
  directoryPath: string,
): Promise<string | null> {
  if (!isWithinProject(projectPath, directoryPath)) {
    return null;
  }
  const resolvedPath = await realpath(resolve(projectPath, directoryPath));
  if (!isWithinProject(projectPath, resolvedPath) || !(await stat(resolvedPath)).isDirectory()) {
    return null;
  }
  const normalized = relative(projectPath, resolvedPath);
  return normalized.length === 0 ? '.' : normalized;
}
