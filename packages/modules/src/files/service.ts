import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type {
  ExternalEditorInfoDto,
  FileBackupDto,
  FileBackupListDto,
  FileEntryDto,
  FileErrorCode,
  FileListingDto,
  FileOpenInEditorRequest,
  FileOpenInEditorResultDto,
  FileOutsideAccessGrantDto,
  FileReadDto,
  FileSearchMode,
  FileSearchResultDto,
  FileWriteResultDto,
} from '@dwp/contracts';
import {
  FileGuardError,
  type BackupEntry,
  type FileSystemGuard,
  type GuardEntry,
  type ResolvedPath,
} from '@dwp/host';
import type { ProjectRecord } from '@dwp/storage';
import { ProjectNotFoundError } from '../projects/service';
import type { ExternalEditorLauncher } from './editor';

export * from './editor';

export type OutsideAccessFailure = 'missing' | 'invalid' | 'expired' | 'used';

/** The one-time permission to open a file outside the project was missing, expired or reused. */
export class OutsideAccessError extends Error {
  readonly code: FileErrorCode = 'OUTSIDE_ACCESS_DENIED';
  readonly reason: OutsideAccessFailure;

  constructor(reason: OutsideAccessFailure) {
    const why: Record<OutsideAccessFailure, string> = {
      missing: 'Opening a file outside the project requires explicit one-time permission',
      invalid: 'The permission does not match this project and file',
      expired: 'The permission has expired',
      used: 'The permission was already used',
    };
    super(why[reason]);
    this.name = 'OutsideAccessError';
    this.reason = reason;
  }
}

export interface FilesServiceOptions {
  projects: { getProject(id: string): ProjectRecord | null };
  guard: FileSystemGuard;
  editor: ExternalEditorLauncher;
  now?: () => number;
  /** Lifetime of a one-time outside-access permission. Default 60 s. */
  outsideAccessTtlMs?: number;
}

export interface SearchFilesRequest {
  query: string;
  mode?: FileSearchMode;
  path?: string;
  includeIgnored?: boolean;
  caseSensitive?: boolean;
  maxResults?: number;
}

interface OutsideGrant {
  projectId: string;
  realPath: string;
  expiresAt: number;
  consumed: boolean;
}

const DEFAULT_OUTSIDE_TTL_MS = 60_000;
const MAX_GRANTS = 100;
const PROTECTED_SEGMENT = '.git';

/** Writes under any `.git` directory (including nested ones) are never allowed. */
export function isProtectedPath(relativePath: string): boolean {
  return relativePath.split('/').includes(PROTECTED_SEGMENT);
}

/**
 * File access scoped to a project: callers give a project id and a path relative to the project
 * root; absolute paths, `..`, symlink escapes and `.git` writes are refused. Opening a file outside
 * the project in an editor needs a single-use, short-lived permission and never widens the roots.
 */
export class FilesService {
  private readonly options: FilesServiceOptions;
  private readonly now: () => number;
  private readonly grants = new Map<string, OutsideGrant>();

  constructor(options: FilesServiceOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  async browse(projectId: string, path = ''): Promise<FileListingDto> {
    const scope = this.scope(projectId, path);
    const listing = await this.options.guard.list(scope.absolute, { roots: [scope.root] });
    return {
      path: listing.relativePath,
      entries: listing.entries.map(entryDto),
      truncated: listing.truncated,
    };
  }

  async search(projectId: string, request: SearchFilesRequest): Promise<FileSearchResultDto> {
    const scope = this.scope(projectId, request.path ?? '');
    const mode = request.mode ?? 'name';
    const result = await this.options.guard.search(scope.absolute, {
      roots: [scope.root],
      query: request.query,
      mode,
      includeIgnored: request.includeIgnored ?? false,
      caseSensitive: request.caseSensitive ?? false,
      maxResults: request.maxResults ?? 100,
    });
    return {
      query: request.query,
      mode,
      matches: result.matches.map((match) => ({
        path: match.relativePath,
        kind: match.kind,
        line: match.line,
        column: match.column,
        preview: match.preview,
      })),
      truncated: result.truncated,
      truncatedReason: result.truncatedReason,
      scannedFiles: result.scannedFiles,
    };
  }

  async read(projectId: string, path: string): Promise<FileReadDto> {
    const scope = this.scope(projectId, path);
    const result = await this.options.guard.read(scope.absolute, { roots: [scope.root] });
    return {
      path: result.relativePath,
      content: result.content,
      encoding: 'utf-8',
      size: result.size,
      mtimeMs: result.mtimeMs,
      etag: result.etag,
      readOnly: isProtectedPath(result.relativePath),
    };
  }

  /** `etag` is the version the edit started from; `null` creates a new file. */
  async write(
    projectId: string,
    path: string,
    content: string,
    etag: string | null,
  ): Promise<FileWriteResultDto> {
    const scope = this.scope(projectId, path);
    const result = await this.options.guard.write(scope.absolute, content, {
      roots: [scope.root],
      expectedEtag: etag,
      protect: isProtectedPath,
    });
    return {
      path: result.relativePath,
      etag: result.etag,
      mtimeMs: result.mtimeMs,
      size: result.size,
      changed: result.changed,
      backup: result.backup ? backupDto(result.relativePath, result.backup) : null,
    };
  }

  async listBackups(projectId: string, path: string): Promise<FileBackupListDto> {
    const scope = this.scope(projectId, path);
    const resolved = await this.options.guard.resolve(scope.absolute, {
      roots: [scope.root],
      mustExist: false,
    });
    const backups = await this.options.guard.listBackups(scope.absolute, { roots: [scope.root] });
    return {
      path: resolved.relativePath,
      backups: backups.map((backup) => backupDto(resolved.relativePath, backup)),
    };
  }

  /** Writes a recoverable copy back; the version being replaced is backed up first. */
  async restoreBackup(
    projectId: string,
    path: string,
    backupId: string,
    etag: string | null,
  ): Promise<FileWriteResultDto> {
    const scope = this.scope(projectId, path);
    const result = await this.options.guard.restoreBackup(scope.absolute, backupId, {
      roots: [scope.root],
      expectedEtag: etag,
      protect: isProtectedPath,
    });
    return {
      path: result.relativePath,
      etag: result.etag,
      mtimeMs: result.mtimeMs,
      size: result.size,
      changed: result.changed,
      backup: result.backup ? backupDto(result.relativePath, result.backup) : null,
    };
  }

  listEditors(): Promise<ExternalEditorInfoDto[]> {
    return this.options.editor.list();
  }

  /**
   * Records the user's explicit decision to open one existing file outside the project. The
   * permission is bound to the project and the file's real path, expires quickly, works once, and
   * does not add an allowed root.
   */
  async grantOutsideAccess(
    projectId: string,
    absolutePath: string,
  ): Promise<FileOutsideAccessGrantDto> {
    this.project(projectId);
    if (typeof absolutePath !== 'string' || !isAbsolute(absolutePath)) {
      throw new FileGuardError('INVALID_PATH', 'An absolute path is required.');
    }
    if (
      !(await lstat(absolutePath).then(
        () => true,
        () => false,
      ))
    ) {
      throw new FileGuardError('FILE_NOT_FOUND', `Not found: ${absolutePath}`);
    }
    const resolved = await this.options.guard.resolve(absolutePath, { roots: [absolutePath] });
    if (resolved.kind !== 'file') {
      throw new FileGuardError('NOT_A_REGULAR_FILE', `Only files can be opened: ${absolutePath}`);
    }
    this.prune();
    const token = randomBytes(24).toString('base64url');
    const expiresAt = this.now() + (this.options.outsideAccessTtlMs ?? DEFAULT_OUTSIDE_TTL_MS);
    this.grants.set(token, { projectId, realPath: resolved.path, expiresAt, consumed: false });
    return { token, path: resolved.path, expiresAt };
  }

  async openInEditor(
    projectId: string,
    request: FileOpenInEditorRequest,
  ): Promise<FileOpenInEditorResultDto> {
    let file: ResolvedPath;
    if (request.outsideToken === undefined) {
      const scope = this.scope(projectId, request.path);
      file = await this.options.guard.resolve(scope.absolute, { roots: [scope.root] });
    } else {
      this.project(projectId);
      file = await this.resolveOutside(projectId, request.path, request.outsideToken);
    }
    if (file.kind !== 'file') {
      throw new FileGuardError('NOT_A_REGULAR_FILE', `Only files can be opened: ${request.path}`);
    }
    const result = await this.options.editor.launch({
      editorId: request.editorId,
      file,
      line: request.line,
    });
    return { editorId: result.editorId, pid: result.pid };
  }

  private async resolveOutside(
    projectId: string,
    path: string,
    token: string,
  ): Promise<ResolvedPath> {
    const grant = this.grants.get(token);
    if (!grant) throw new OutsideAccessError('invalid');
    if (grant.consumed) throw new OutsideAccessError('used');
    grant.consumed = true; // Single use, even when the request below turns out not to match.
    if (this.now() > grant.expiresAt) throw new OutsideAccessError('expired');
    if (grant.projectId !== projectId || !isAbsolute(path)) throw new OutsideAccessError('invalid');
    const resolved = await this.options.guard.resolve(path, { roots: [path] });
    // The file must still be the one that was approved (a symlink may have been retargeted).
    if (resolved.path !== grant.realPath) throw new OutsideAccessError('invalid');
    return resolved;
  }

  private prune(): void {
    const now = this.now();
    for (const [token, grant] of this.grants) {
      if (now > grant.expiresAt + (this.options.outsideAccessTtlMs ?? DEFAULT_OUTSIDE_TTL_MS)) {
        this.grants.delete(token);
      }
    }
    while (this.grants.size >= MAX_GRANTS) {
      const oldest = this.grants.keys().next().value;
      if (oldest === undefined) break;
      this.grants.delete(oldest);
    }
  }

  private project(projectId: string): ProjectRecord {
    const project = this.options.projects.getProject(projectId);
    if (!project) throw new ProjectNotFoundError(projectId);
    return project;
  }

  /** Maps a project-relative path to an absolute one under the project root, or throws. */
  private scope(projectId: string, relativePath: string): { root: string; absolute: string } {
    const project = this.project(projectId);
    if (
      typeof relativePath !== 'string' ||
      relativePath.includes('\0') ||
      relativePath.length > 4096 ||
      isAbsolute(relativePath) ||
      (process.platform === 'win32' && /^[a-zA-Z]:/.test(relativePath)) ||
      relativePath.startsWith('\\') ||
      relativePath.split(/[\\/]/).includes('..')
    ) {
      throw new FileGuardError(
        'INVALID_PATH',
        'The path must be relative to the project and cannot contain "..".',
      );
    }
    const segments = relativePath
      .split(/[\\/]/)
      .filter((segment) => segment !== '' && segment !== '.');
    return { root: project.path, absolute: join(project.path, ...segments) };
  }
}

function entryDto(entry: GuardEntry): FileEntryDto {
  return {
    name: entry.name,
    path: entry.relativePath,
    kind: entry.kind,
    size: entry.size,
    mtimeMs: entry.mtimeMs,
    linkTarget: entry.linkTarget,
    linkEscapes: entry.linkEscapes,
  };
}

function backupDto(path: string, backup: BackupEntry): FileBackupDto {
  return {
    id: backup.id,
    path,
    createdAt: backup.createdAt,
    size: backup.size,
    etag: backup.etag,
    reason: backup.reason,
  };
}
