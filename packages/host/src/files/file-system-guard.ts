import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  lstat,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileSystemDriver } from '../host';
import { BackupStore, contentEtag, type BackupEntry, type BackupReason } from './backups';
import { FileConflictError, FileGuardError } from './errors';

export * from './backups';
export * from './errors';

const O_NOFOLLOW = (fsConstants.O_NOFOLLOW as number | undefined) ?? 0;
const O_NONBLOCK = (fsConstants.O_NONBLOCK as number | undefined) ?? 0;
const MAX_PATH_LENGTH = 4096;
const MAX_MATCHES_PER_FILE = 20;
const PREVIEW_LENGTH = 200;
const DEFAULT_IGNORED_DIRECTORIES: ReadonlySet<string> = new Set(['.git', 'node_modules']);

export interface FileGuardLimits {
  /** Largest file `read` returns and largest existing file a write may replace. */
  maxReadBytes: number;
  /** Largest content `write` accepts. */
  maxWriteBytes: number;
  maxListEntries: number;
  maxBackupsPerFile: number;
  maxBackupBytesPerFile: number;
}

export const DEFAULT_FILE_GUARD_LIMITS: FileGuardLimits = {
  maxReadBytes: 2 * 1024 * 1024,
  maxWriteBytes: 2 * 1024 * 1024,
  maxListEntries: 2000,
  maxBackupsPerFile: 20,
  maxBackupBytesPerFile: 50 * 1024 * 1024,
};

export interface FileSystemGuardOptions {
  /** Default allowed roots (project paths); every call may narrow or replace them with `roots`. */
  allowedRoots?: readonly string[] | (() => readonly string[]);
  /** Recoverable copies live in `<backupDirectory>/<hash of path>/<timestamp>`. Never accessible through the guard. */
  backupDirectory: string;
  /** Locations the guard refuses even inside an allowed root (for example the application data directory). */
  deniedRoots?: readonly string[];
  limits?: Partial<FileGuardLimits>;
  now?: () => number;
}

export interface ResolveOptions {
  /** Replaces the default allowed roots for this call. */
  roots?: readonly string[];
  /** Directory a relative path is resolved against; a relative path without `base` is invalid. */
  base?: string;
  /** Default true. When false a missing target is accepted if its nearest existing ancestor is allowed. */
  mustExist?: boolean;
}

export interface ResolvedPath {
  /** Absolute real path (symlinks resolved) that operations act on. */
  path: string;
  /** Normalised absolute path as requested, before resolving symlinks. */
  requested: string;
  /** Real path of the allowed root that contains `path`. */
  root: string;
  /** `path` relative to `root`, `/` separated; empty for the root itself. Policy checks use this. */
  relativePath: string;
  kind: 'file' | 'directory' | 'missing';
}

export interface GuardOptions extends ResolveOptions {
  /** Return true for a root-relative path that must never be written. */
  protect?: (relativePath: string) => boolean;
}

export interface GuardEntry {
  name: string;
  relativePath: string;
  kind: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
  mtimeMs: number;
  linkTarget: string | null;
  linkEscapes: boolean;
}

export interface GuardListing {
  relativePath: string;
  entries: GuardEntry[];
  truncated: boolean;
}

export interface GuardReadResult {
  path: string;
  relativePath: string;
  content: string;
  size: number;
  mtimeMs: number;
  etag: string;
  mode: number;
}

export interface GuardWriteOptions extends GuardOptions {
  /** Etag the edit started from; `null` creates a file and fails when one already exists. */
  expectedEtag: string | null;
  /** Optional extra check on the modification time of the version that was read. */
  expectedMtimeMs?: number;
  reason?: BackupReason;
}

export interface GuardWriteResult {
  path: string;
  relativePath: string;
  etag: string;
  mtimeMs: number;
  size: number;
  changed: boolean;
  backup: BackupEntry | null;
}

export interface GuardSearchOptions extends ResolveOptions {
  query: string;
  mode: 'name' | 'content';
  caseSensitive?: boolean;
  maxDepth?: number;
  maxResults?: number;
  maxFileBytes?: number;
  timeoutMs?: number;
  /** Also descend into `.git` and `node_modules`. */
  includeIgnored?: boolean;
}

export interface GuardSearchMatch {
  relativePath: string;
  kind: 'name' | 'content';
  line: number | null;
  column: number | null;
  preview: string | null;
}

export interface GuardSearchResult {
  matches: GuardSearchMatch[];
  truncated: boolean;
  truncatedReason: 'results' | 'timeout' | null;
  scannedFiles: number;
}

interface Root {
  raw: string;
  real: string;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function mapFsError(error: unknown, path: string): FileGuardError {
  if (error instanceof FileGuardError) return error;
  switch (errnoCode(error)) {
    case 'ENOENT':
      return new FileGuardError('FILE_NOT_FOUND', `Not found: ${path}`);
    case 'ENOTDIR':
      return new FileGuardError('NOT_A_DIRECTORY', `Not a directory: ${path}`);
    case 'ELOOP':
      return new FileGuardError('PATH_NOT_ALLOWED', `Refusing to follow a symbolic link: ${path}`);
    case 'EACCES':
    case 'EPERM':
      return new FileGuardError('PATH_NOT_ALLOWED', `Permission denied: ${path}`);
    default:
      return new FileGuardError('PATH_NOT_ALLOWED', `Cannot access ${path}: ${String(error)}`);
  }
}

function validateInput(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new FileGuardError('INVALID_PATH', 'A path is required.');
  }
  if (input.length > MAX_PATH_LENGTH) {
    throw new FileGuardError('INVALID_PATH', 'The path is too long.');
  }
  if (input.includes('\0')) {
    throw new FileGuardError('INVALID_PATH', 'The path contains a NUL character.');
  }
  if (input.split(/[\\/]/).includes('..')) {
    throw new FileGuardError('INVALID_PATH', 'Parent directory segments ("..") are not allowed.');
  }
  return input;
}

/** `realpath` of the deepest existing ancestor plus the (symlink-free) missing tail. */
async function realpathLoose(path: string): Promise<{ real: string; exists: boolean }> {
  try {
    return { real: await realpath(path), exists: true };
  } catch (error) {
    if (errnoCode(error) !== 'ENOENT' && errnoCode(error) !== 'ENOTDIR') {
      throw mapFsError(error, path);
    }
  }
  // Something exists here but cannot be resolved: a dangling symbolic link. Never accept it.
  const present = await lstat(path).then(
    () => true,
    () => false,
  );
  if (present) {
    throw new FileGuardError('PATH_NOT_ALLOWED', `Refusing a dangling symbolic link: ${path}`);
  }
  const parent = dirname(path);
  if (parent === path) throw new FileGuardError('FILE_NOT_FOUND', `Not found: ${path}`);
  const { real } = await realpathLoose(parent);
  return { real: join(real, basename(path)), exists: false };
}

export class FileSystemGuard {
  private readonly allowedRoots: () => readonly string[];
  private readonly deniedRoots: readonly string[];
  private readonly backupDirectory: string;
  private readonly limits: FileGuardLimits;
  private readonly backups: BackupStore;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(options: FileSystemGuardOptions) {
    const roots = options.allowedRoots ?? [];
    this.allowedRoots = typeof roots === 'function' ? roots : () => roots;
    this.backupDirectory = resolve(options.backupDirectory);
    this.deniedRoots = [
      this.backupDirectory,
      ...(options.deniedRoots ?? []).map((p) => resolve(p)),
    ];
    this.limits = { ...DEFAULT_FILE_GUARD_LIMITS, ...options.limits };
    this.backups = new BackupStore(
      this.backupDirectory,
      { maxCount: this.limits.maxBackupsPerFile, maxBytes: this.limits.maxBackupBytesPerFile },
      options.now ?? Date.now,
    );
  }

  // ---------------------------------------------------------------- resolution

  /**
   * Validates `input` and returns its real path. Rejects NUL, `..`, paths outside every allowed
   * root (also through symlinks, whether the link is the last or an intermediate element), paths in
   * denied locations and special files (devices, FIFOs, sockets).
   */
  async resolve(input: string, options: ResolveOptions = {}): Promise<ResolvedPath> {
    validateInput(input);
    let requested: string;
    if (isAbsolute(input)) {
      requested = resolve(input);
    } else if (options.base !== undefined) {
      requested = resolve(options.base, input);
    } else {
      throw new FileGuardError('INVALID_PATH', `An absolute path is required: ${input}`);
    }

    const roots = await this.realRoots(options.roots);
    const lexical = roots.filter(
      (root) => isInside(root.raw, requested) || isInside(root.real, requested),
    );
    if (lexical.length === 0) {
      throw new FileGuardError(
        'PATH_NOT_ALLOWED',
        `Path is outside the allowed locations: ${input}`,
      );
    }
    const { real, exists } = await realpathLoose(requested);
    const root = lexical.find((candidate) => isInside(candidate.real, real));
    if (!root) {
      throw new FileGuardError(
        'PATH_NOT_ALLOWED',
        `Path resolves outside the allowed locations (symbolic link?): ${input}`,
      );
    }
    for (const denied of await this.realDenied()) {
      if (isInside(denied, real)) {
        throw new FileGuardError('PATH_NOT_ALLOWED', `Path is in a protected location: ${input}`);
      }
    }

    let kind: ResolvedPath['kind'] = 'missing';
    if (exists) {
      const info = await lstat(real).catch((error: unknown) => {
        throw mapFsError(error, input);
      });
      if (info.isDirectory()) kind = 'directory';
      else if (info.isFile()) kind = 'file';
      else {
        throw new FileGuardError(
          'NOT_A_REGULAR_FILE',
          `Not a regular file or directory (device, pipe or socket): ${input}`,
        );
      }
    } else if (options.mustExist !== false) {
      throw new FileGuardError('FILE_NOT_FOUND', `Not found: ${input}`);
    }
    return {
      path: real,
      requested,
      root: root.real,
      relativePath: toPosix(relative(root.real, real)),
      kind,
    };
  }

  private async realRoots(override?: readonly string[]): Promise<Root[]> {
    const roots: Root[] = [];
    for (const candidate of override ?? this.allowedRoots()) {
      if (typeof candidate !== 'string' || !isAbsolute(candidate)) continue;
      try {
        roots.push({ raw: resolve(candidate), real: await realpath(candidate) });
      } catch {
        // A root that no longer exists grants nothing.
      }
    }
    if (roots.length === 0) {
      throw new FileGuardError('PATH_NOT_ALLOWED', 'There is no allowed location to access.');
    }
    return roots;
  }

  private async realDenied(): Promise<string[]> {
    const result: string[] = [];
    for (const denied of this.deniedRoots) {
      result.push(denied);
      try {
        result.push(await realpath(denied));
      } catch {
        // Not created yet.
      }
    }
    return result;
  }

  /** Adapter for the host's `FileSystemDriver` port. */
  asDriver(): FileSystemDriver {
    return {
      resolveAllowedPath: async (candidatePath, allowedRoots) =>
        (await this.resolve(candidatePath, { roots: allowedRoots })).path,
    };
  }

  // ------------------------------------------------------------------- opening

  /**
   * Opens a regular file by its real path without following a final symlink and confirms that the
   * object that was opened is the one that was checked (guards against swaps between check and use).
   */
  private async openVerified(
    path: string,
    root: string,
    flags: number,
    recheckLocation = true,
  ): Promise<{ handle: FileHandle; dev: number; ino: number }> {
    let before;
    try {
      before = await lstat(path);
    } catch (error) {
      throw mapFsError(error, path);
    }
    if (before.isSymbolicLink()) {
      throw new FileGuardError('PATH_NOT_ALLOWED', `Refusing to follow a symbolic link: ${path}`);
    }
    if (!before.isFile()) {
      throw new FileGuardError('NOT_A_REGULAR_FILE', `Not a regular file: ${path}`);
    }
    let handle: FileHandle;
    try {
      handle = await open(path, flags | O_NOFOLLOW | O_NONBLOCK);
    } catch (error) {
      throw mapFsError(error, path);
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        throw new FileGuardError('NOT_A_REGULAR_FILE', `Not a regular file: ${path}`);
      }
      if (process.platform !== 'win32' && (info.dev !== before.dev || info.ino !== before.ino)) {
        throw new FileGuardError('PATH_NOT_ALLOWED', `The file changed while opening: ${path}`);
      }
      if (recheckLocation) {
        const again = await realpath(path).catch(() => '');
        if (again !== path || !isInside(root, again)) {
          throw new FileGuardError('PATH_NOT_ALLOWED', `The path changed while opening: ${path}`);
        }
      }
      return { handle, dev: info.dev, ino: info.ino };
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  private async readBytes(
    resolved: ResolvedPath,
    maxBytes: number,
  ): Promise<{ bytes: Buffer; mtimeMs: number; mode: number; ino: number; size: number }> {
    const { handle, ino } = await this.openVerified(
      resolved.path,
      resolved.root,
      fsConstants.O_RDONLY,
    );
    try {
      const info = await handle.stat();
      if (info.size > maxBytes) {
        throw new FileGuardError(
          'FILE_TOO_LARGE',
          `File is too large (${info.size} bytes, limit ${maxBytes}): ${resolved.relativePath}`,
        );
      }
      const bytes = await handle.readFile();
      if (bytes.byteLength > maxBytes) {
        throw new FileGuardError('FILE_TOO_LARGE', `File is too large: ${resolved.relativePath}`);
      }
      return {
        bytes,
        mtimeMs: info.mtimeMs,
        mode: info.mode & 0o7777,
        ino,
        size: bytes.byteLength,
      };
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  private decodeText(bytes: Buffer, relativePath: string): string {
    if (bytes.includes(0)) {
      throw new FileGuardError('FILE_BINARY', `Binary file (contains NUL bytes): ${relativePath}`);
    }
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new FileGuardError('FILE_BINARY', `Not valid UTF-8 text: ${relativePath}`);
    }
  }

  // -------------------------------------------------------------------- browse

  async list(
    path: string,
    options: ResolveOptions & { maxEntries?: number } = {},
  ): Promise<GuardListing> {
    const resolved = await this.resolve(path, options);
    if (resolved.kind !== 'directory') {
      throw new FileGuardError(
        'NOT_A_DIRECTORY',
        `Not a directory: ${resolved.relativePath || path}`,
      );
    }
    const limit = options.maxEntries ?? this.limits.maxListEntries;
    let names: string[];
    try {
      names = (await readdir(resolved.path)).sort((a, b) => a.localeCompare(b));
    } catch (error) {
      throw mapFsError(error, path);
    }
    const denied = await this.realDenied();
    const entries: GuardEntry[] = [];
    let truncated = false;
    for (const name of names) {
      const full = join(resolved.path, name);
      if (denied.some((location) => isInside(location, full))) continue;
      if (entries.length >= limit) {
        truncated = true;
        break;
      }
      let info;
      try {
        info = await lstat(full);
      } catch {
        continue; // Removed while listing.
      }
      let kind: GuardEntry['kind'] = 'other';
      let linkTarget: string | null = null;
      let linkEscapes = false;
      if (info.isSymbolicLink()) {
        kind = 'symlink';
        linkTarget = await readlink(full).catch(() => null);
        const target = await realpath(full).catch(() => null);
        linkEscapes = target === null || !isInside(resolved.root, target);
      } else if (info.isDirectory()) kind = 'directory';
      else if (info.isFile()) kind = 'file';
      entries.push({
        name,
        relativePath: toPosix(relative(resolved.root, full)),
        kind,
        size: kind === 'file' ? info.size : 0,
        mtimeMs: info.mtimeMs,
        linkTarget,
        linkEscapes,
      });
    }
    entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory'));
    return { relativePath: resolved.relativePath, entries, truncated };
  }

  // -------------------------------------------------------------------- search

  /**
   * Breadth-first search below a directory. Never follows symlinks, skips `.git` and
   * `node_modules` unless asked, and stops at the depth, result, file-size and time limits.
   */
  async search(path: string, options: GuardSearchOptions): Promise<GuardSearchResult> {
    const resolved = await this.resolve(path, options);
    if (resolved.kind !== 'directory') {
      throw new FileGuardError(
        'NOT_A_DIRECTORY',
        `Not a directory: ${resolved.relativePath || path}`,
      );
    }
    if (options.query.length === 0)
      throw new FileGuardError('INVALID_PATH', 'A query is required.');
    const maxDepth = options.maxDepth ?? 8;
    const maxResults = options.maxResults ?? 100;
    const maxFileBytes = options.maxFileBytes ?? 1024 * 1024;
    const deadline = Date.now() + (options.timeoutMs ?? 5000);
    const caseSensitive = options.caseSensitive ?? false;
    const needle = caseSensitive ? options.query : options.query.toLowerCase();
    const denied = await this.realDenied();
    const result: GuardSearchResult = {
      matches: [],
      truncated: false,
      truncatedReason: null,
      scannedFiles: 0,
    };
    const stop = (reason: 'results' | 'timeout'): GuardSearchResult => {
      result.truncated = true;
      result.truncatedReason = reason;
      return result;
    };

    const queue: { directory: string; depth: number }[] = [{ directory: resolved.path, depth: 0 }];
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      if (Date.now() >= deadline) return stop('timeout');
      let dirents;
      try {
        dirents = (await readdir(next.directory, { withFileTypes: true })).sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      } catch {
        continue; // Unreadable or removed: skip.
      }
      for (const dirent of dirents) {
        if (Date.now() >= deadline) return stop('timeout');
        const full = join(next.directory, dirent.name);
        const rel = toPosix(relative(resolved.root, full));
        if (denied.some((location) => isInside(location, full))) continue;
        const isDirectory = dirent.isDirectory();
        if (
          isDirectory &&
          !options.includeIgnored &&
          DEFAULT_IGNORED_DIRECTORIES.has(dirent.name)
        ) {
          continue;
        }
        if (options.mode === 'name') {
          const haystack = caseSensitive ? dirent.name : dirent.name.toLowerCase();
          if (haystack.includes(needle)) {
            if (result.matches.length >= maxResults) return stop('results');
            result.matches.push({
              relativePath: rel,
              kind: 'name',
              line: null,
              column: null,
              preview: null,
            });
          }
        }
        if (isDirectory) {
          if (next.depth < maxDepth) queue.push({ directory: full, depth: next.depth + 1 });
          continue;
        }
        if (options.mode !== 'content' || !dirent.isFile()) continue; // symlinks and specials are skipped
        const lines = await this.searchFile(full, resolved.root, maxFileBytes);
        if (lines === null) continue;
        result.scannedFiles += 1;
        let perFile = 0;
        for (const [index, text] of lines.entries()) {
          const column = (caseSensitive ? text : text.toLowerCase()).indexOf(needle);
          if (column < 0) continue;
          if (result.matches.length >= maxResults) return stop('results');
          result.matches.push({
            relativePath: rel,
            kind: 'content',
            line: index + 1,
            column: column + 1,
            preview: text.trim().slice(0, PREVIEW_LENGTH),
          });
          perFile += 1;
          if (perFile >= MAX_MATCHES_PER_FILE) break;
        }
      }
    }
    return result;
  }

  /** Lines of a small text file, or null when it is unreadable, too large or binary. */
  private async searchFile(path: string, root: string, maxBytes: number): Promise<string[] | null> {
    let opened;
    try {
      opened = await this.openVerified(path, root, fsConstants.O_RDONLY, false);
    } catch {
      return null;
    }
    try {
      const info = await opened.handle.stat();
      if (info.size > maxBytes) return null;
      const bytes = await opened.handle.readFile();
      if (bytes.byteLength > maxBytes || bytes.includes(0)) return null;
      return bytes.toString('utf8').split(/\r?\n/);
    } catch {
      return null;
    } finally {
      await opened.handle.close().catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------------- read

  async read(
    path: string,
    options: GuardOptions & { maxBytes?: number } = {},
  ): Promise<GuardReadResult> {
    const resolved = await this.resolve(path, options);
    if (resolved.kind !== 'file') {
      throw new FileGuardError(
        'NOT_A_REGULAR_FILE',
        `Not a file: ${resolved.relativePath || path}`,
      );
    }
    const { bytes, mtimeMs, mode, size } = await this.readBytes(
      resolved,
      options.maxBytes ?? this.limits.maxReadBytes,
    );
    return {
      path: resolved.path,
      relativePath: resolved.relativePath,
      content: this.decodeText(bytes, resolved.relativePath),
      size,
      mtimeMs,
      etag: contentEtag(bytes),
      mode,
    };
  }

  // --------------------------------------------------------------------- write

  /**
   * Atomically replaces (or creates) a text file. The previous content is first copied to the
   * backup directory; a stale `expectedEtag` raises {@link FileConflictError} and writes nothing.
   */
  async write(
    path: string,
    content: string,
    options: GuardWriteOptions,
  ): Promise<GuardWriteResult> {
    if (typeof content !== 'string') {
      throw new FileGuardError('INVALID_PATH', 'File content must be text.');
    }
    if (content.includes('\0')) {
      throw new FileGuardError('FILE_BINARY', 'Binary content (NUL characters) cannot be written.');
    }
    const data = Buffer.from(content, 'utf8');
    if (data.byteLength > this.limits.maxWriteBytes) {
      throw new FileGuardError(
        'FILE_TOO_LARGE',
        `Content is too large (${data.byteLength} bytes, limit ${this.limits.maxWriteBytes}).`,
      );
    }
    const resolved = await this.resolve(path, { ...options, mustExist: false });
    if (options.protect?.(resolved.relativePath)) {
      throw new FileGuardError(
        'PROTECTED_PATH',
        `Writing is not allowed here: ${resolved.relativePath}`,
      );
    }
    if (resolved.kind === 'directory' || resolved.relativePath === '') {
      throw new FileGuardError('NOT_A_REGULAR_FILE', `Cannot write a directory: ${path}`);
    }
    const link = await lstat(resolved.requested).catch(() => null);
    if (link?.isSymbolicLink()) {
      throw new FileGuardError(
        'PATH_NOT_ALLOWED',
        `Refusing to write through a symbolic link: ${path}`,
      );
    }
    const parent = await lstat(dirname(resolved.path)).catch(() => null);
    if (!parent?.isDirectory()) {
      throw new FileGuardError('FILE_NOT_FOUND', `The parent directory does not exist: ${path}`);
    }
    return this.locked(resolved.path, () => this.writeLocked(resolved, data, options));
  }

  private async writeLocked(
    resolved: ResolvedPath,
    data: Buffer,
    options: GuardWriteOptions,
  ): Promise<GuardWriteResult> {
    const target = resolved.path;
    const newEtag = contentEtag(data);
    const exists = await lstat(target).then(
      () => true,
      () => false,
    );
    let backup: BackupEntry | null = null;
    let mode = 0o666;
    let snapshot: { ino: number; mtimeMs: number; size: number } | null = null;

    if (exists) {
      const current = await this.readBytes(resolved, this.limits.maxReadBytes);
      const currentEtag = contentEtag(current.bytes);
      if (
        options.expectedEtag !== currentEtag ||
        (options.expectedMtimeMs !== undefined && options.expectedMtimeMs !== current.mtimeMs)
      ) {
        throw new FileConflictError(
          resolved.relativePath,
          currentEtag,
          current.mtimeMs,
          options.expectedEtag === null
            ? `The file already exists: ${resolved.relativePath}`
            : undefined,
        );
      }
      if (currentEtag === newEtag) {
        return {
          path: target,
          relativePath: resolved.relativePath,
          etag: currentEtag,
          mtimeMs: current.mtimeMs,
          size: current.size,
          changed: false,
          backup: null,
        };
      }
      backup = await this.backups.create(
        target,
        current.bytes,
        options.reason ?? 'write',
        currentEtag,
      );
      mode = current.mode;
      snapshot = { ino: current.ino, mtimeMs: current.mtimeMs, size: current.size };
    } else if (options.expectedEtag !== null) {
      throw new FileConflictError(
        resolved.relativePath,
        null,
        null,
        `The file no longer exists: ${resolved.relativePath}`,
      );
    }

    const temporary = join(
      dirname(target),
      `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      const handle = await open(
        temporary,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL,
        mode,
      );
      try {
        await handle.writeFile(data);
        if (exists) await handle.chmod(mode); // Keep the permissions regardless of umask.
        await handle.sync();
      } finally {
        await handle.close();
      }
      // Last check right before the rename narrows the window for a concurrent writer.
      const now = await lstat(target).catch(() => null);
      if (snapshot) {
        if (
          !now ||
          now.ino !== snapshot.ino ||
          now.mtimeMs !== snapshot.mtimeMs ||
          now.size !== snapshot.size
        ) {
          throw await this.conflictNow(resolved);
        }
      } else if (now) {
        throw await this.conflictNow(resolved);
      }
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error instanceof FileGuardError ? error : mapFsError(error, resolved.relativePath);
    }
    const written = await lstat(target);
    return {
      path: target,
      relativePath: resolved.relativePath,
      etag: newEtag,
      mtimeMs: written.mtimeMs,
      size: data.byteLength,
      changed: true,
      backup,
    };
  }

  private async conflictNow(resolved: ResolvedPath): Promise<FileConflictError> {
    try {
      const current = await this.readBytes(resolved, this.limits.maxReadBytes);
      return new FileConflictError(
        resolved.relativePath,
        contentEtag(current.bytes),
        current.mtimeMs,
      );
    } catch {
      return new FileConflictError(resolved.relativePath, null, null);
    }
  }

  private async locked<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  // ------------------------------------------------------------------- backups

  /** Recoverable copies of one file, newest first. Works for files that no longer exist. */
  async listBackups(path: string, options: GuardOptions = {}): Promise<BackupEntry[]> {
    const resolved = await this.resolve(path, { ...options, mustExist: false });
    return this.backups.list(resolved.path);
  }

  /**
   * Writes a backup's content back to the file. The current version is itself backed up first, so a
   * restore can be undone. Same conflict rules as {@link write}.
   */
  async restoreBackup(
    path: string,
    backupId: string,
    options: GuardWriteOptions,
  ): Promise<GuardWriteResult> {
    const resolved = await this.resolve(path, { ...options, mustExist: false });
    if (options.protect?.(resolved.relativePath)) {
      throw new FileGuardError(
        'PROTECTED_PATH',
        `Writing is not allowed here: ${resolved.relativePath}`,
      );
    }
    const { bytes } = await this.backups.read(resolved.path, backupId);
    return this.write(path, this.decodeText(bytes, resolved.relativePath), {
      ...options,
      reason: 'restore',
    });
  }
}
