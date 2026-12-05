import { constants } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { GitDiff } from '@dwp/contracts';

// The "new file" diff of an untracked path (docs/04 §Diff, docs/21). `git diff` ignores files Git
// does not track, so the patch is built here from the file itself: a read-only look at one
// regular file or one symbolic link, with no `git add -N` and no write to the index.

/** The path handed to {@link buildUntrackedDiff} does not stay inside the working tree. */
export class GitUntrackedPathError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`Untracked file ${JSON.stringify(path)} is not readable: ${reason}.`);
    this.name = 'GitUntrackedPathError';
    this.path = path;
  }
}

/** Bytes inspected for a NUL (the same window Git uses to call a file binary). */
const BINARY_PROBE_BYTES = 8000;

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The header path as Git writes it: plain, or C-quoted when it holds control characters. */
function headerPath(path: string): string {
  if (!/[\u0000-\u001f"\\]/.test(path)) return path;
  const escaped = path.replace(/[\u0000-\u001f"\\]/g, (char) => {
    if (char === '"') return '\\"';
    if (char === '\\') return '\\\\';
    if (char === '\n') return '\\n';
    if (char === '\t') return '\\t';
    return `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`;
  });
  return escaped;
}

function validate(root: string, path: string): string {
  // On Windows a backslash separates folders, so it could smuggle in a `..`.
  const backslash = sep === '\\' && path.includes('\\');
  if (path.length === 0 || path.includes('\0') || isAbsolute(path) || backslash) {
    throw new GitUntrackedPathError(path, 'invalid path');
  }
  const segments = path.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new GitUntrackedPathError(path, 'outside the repository');
  }
  if (segments[0]?.toLowerCase() === '.git') {
    throw new GitUntrackedPathError(path, 'inside the .git directory');
  }
  const absolute = join(root, ...segments);
  if (!isInside(root, absolute)) throw new GitUntrackedPathError(path, 'outside the repository');
  return absolute;
}

function newFileHeader(path: string, mode: string): string[] {
  const name = headerPath(path);
  return [`diff --git a/${name} b/${name}`, `new file mode ${mode}`];
}

function addedFile(path: string, additions: number | null, binary: boolean): GitDiff['files'][0] {
  return { path, kind: 'added', additions, deletions: binary ? null : 0, binary };
}

/** A diff of text `content` as a file that did not exist before: every line added. */
function textDiff(
  path: string,
  mode: string,
  content: string,
  options: { truncated: boolean; size: number },
): GitDiff {
  const header = newFileHeader(path, mode);
  const lines = content === '' ? [] : content.split('\n');
  const endsWithNewline = content.endsWith('\n');
  if (endsWithNewline) lines.pop();
  const name = headerPath(path);
  const patch: string[] = [...header];
  if (lines.length > 0) {
    patch.push(
      '--- /dev/null',
      `+++ b/${name}`,
      `@@ -0,0 +1${lines.length === 1 ? '' : `,${lines.length}`} @@`,
    );
    for (const line of lines) patch.push(`+${line}`);
    if (!endsWithNewline && !options.truncated) patch.push('\\ No newline at end of file');
  }
  return {
    files: [addedFile(path, lines.length, false)],
    patch: `${patch.join('\n')}\n`,
    truncated: options.truncated,
    staged: false,
    path,
    untracked: true,
    size: options.size,
  };
}

function binaryDiff(path: string, mode: string, size: number): GitDiff {
  const name = headerPath(path);
  return {
    files: [addedFile(path, null, true)],
    patch: `${[...newFileHeader(path, mode), `Binary files /dev/null and b/${name} differ`].join('\n')}\n`,
    truncated: false,
    staged: false,
    path,
    untracked: true,
    size,
  };
}

/** Cuts `bytes` after its last line break (or, with none, before a half-written character). */
function wholeLines(bytes: Buffer): string {
  const lastBreak = bytes.lastIndexOf(0x0a);
  if (lastBreak >= 0) return bytes.subarray(0, lastBreak + 1).toString('utf8');
  return bytes.toString('utf8').replace(/\uFFFD$/, '');
}

/**
 * The unified diff of the untracked path `path` (repo-relative, `/`-separated) as a new file.
 * Returns `null` when the path is gone or is neither a regular file nor a symbolic link.
 *
 * Read-only and bounded: a symbolic link is shown as the text it holds and never followed; a
 * regular file is read at most `maxBytes` (the patch is then cut after a whole line and marked
 * `truncated`), and a file with a NUL byte near its start is reported as binary without its
 * content. Rejects a path that leaves `root` lexically or through a symbolic link directory.
 */
export async function buildUntrackedDiff(
  root: string,
  path: string,
  maxBytes: number,
): Promise<GitDiff | null> {
  const absolute = validate(root, path);
  const slash = absolute.lastIndexOf(sep);
  let parent: string;
  try {
    parent = await realpath(absolute.slice(0, slash));
  } catch {
    return null;
  }
  if (!isInside(root, parent)) {
    throw new GitUntrackedPathError(path, 'its folder leaves the repository');
  }

  let info;
  try {
    info = await lstat(absolute);
  } catch {
    return null;
  }
  if (info.isSymbolicLink()) {
    const target = await readlink(absolute).catch(() => null);
    if (target === null) return null;
    // Git stores a link as a one-line file holding its target, without a final newline.
    return textDiff(path, '120000', target, { truncated: false, size: Buffer.byteLength(target) });
  }
  if (!info.isFile()) return null;

  const mode = (info.mode & 0o111) !== 0 ? '100755' : '100644';
  // O_NOFOLLOW: if the file was swapped for a link after the lstat, the open fails instead of
  // reading whatever the link points at.
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let handle;
  try {
    handle = await open(absolute, constants.O_RDONLY | noFollow);
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const size = stat.size;
    const limit = Math.max(1, Math.trunc(maxBytes));
    const buffer = Buffer.alloc(Math.min(size, limit));
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    const bytes = buffer.subarray(0, filled);
    if (bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return binaryDiff(path, mode, size);
    const truncated = size > filled;
    const content = truncated ? wholeLines(bytes) : bytes.toString('utf8');
    return textDiff(path, mode, content, { truncated, size });
  } finally {
    await handle.close();
  }
}
