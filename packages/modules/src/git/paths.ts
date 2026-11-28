import { lstat, readlink, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { GitPathNotAllowedError, GitServiceError } from './errors';

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Validates client-supplied paths against a repository root and returns them as repo-relative
 * POSIX pathspecs (`.` for the root). Rejects NUL bytes, `..` escapes, `.git` internals and
 * symlinks that leave the repository. Names that begin with `-` are fine here: callers always
 * pass pathspecs after `--`.
 */
export async function resolveRepoPaths(root: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) {
    throw new GitServiceError('INVALID_ARGUMENT', 'At least one path is required.');
  }
  const result = new Set<string>();
  for (const raw of paths) {
    if (typeof raw !== 'string' || raw.length === 0 || raw.includes('\0')) {
      throw new GitPathNotAllowedError(String(raw), 'empty or contains a NUL byte');
    }
    const absolute = resolve(root, raw);
    if (!isInside(root, absolute)) {
      throw new GitPathNotAllowedError(raw, 'outside the repository');
    }
    const segments = relative(root, absolute).split(sep).filter(Boolean);
    if (segments[0]?.toLowerCase() === '.git') {
      throw new GitPathNotAllowedError(raw, 'inside the .git directory');
    }
    await assertNoEscapingSymlink(root, raw, segments);
    result.add(segments.length === 0 ? '.' : segments.join('/'));
  }
  return [...result].sort();
}

async function assertNoEscapingSymlink(
  root: string,
  raw: string,
  segments: readonly string[],
): Promise<void> {
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    let isLink: boolean;
    try {
      isLink = (await lstat(current)).isSymbolicLink();
    } catch {
      return; // Does not exist (yet): nothing below it can be a symlink.
    }
    if (!isLink) continue;
    let target: string;
    try {
      target = await realpath(current);
    } catch {
      // Dangling link: judge by where it points.
      target = resolve(dirname(current), await readlink(current));
    }
    if (!isInside(root, target)) {
      throw new GitPathNotAllowedError(raw, 'symbolic link leaves the repository');
    }
  }
}

/** Whether `file` (repo-relative) is selected by any of the pathspecs from {@link resolveRepoPaths}. */
export function matchesPathspecs(file: string, specs: readonly string[]): boolean {
  return specs.some((spec) => spec === '.' || file === spec || file.startsWith(`${spec}/`));
}
