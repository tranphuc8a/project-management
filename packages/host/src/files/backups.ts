import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FileGuardError } from './errors';

export type BackupReason = 'write' | 'restore';

export interface BackupEntry {
  /** `<epoch ms>` or `<epoch ms>-<n>` when several copies are made in the same millisecond. */
  id: string;
  createdAt: number;
  size: number;
  /** Etag of the preserved content. */
  etag: string;
  reason: BackupReason;
  /** Real path of the file that was about to be overwritten. */
  originalPath: string;
  /** Where the copy is stored: `<backupDirectory>/<hash of path>/<id>`. */
  location: string;
}

export interface BackupLimits {
  maxCount: number;
  maxBytes: number;
}

const ID_PATTERN = /^(\d{13,16})(?:-(\d{1,4}))?$/;

export function isBackupId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function contentEtag(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function order(a: BackupEntry, b: BackupEntry): number {
  return a.createdAt - b.createdAt || sequence(a.id) - sequence(b.id);
}

function sequence(id: string): number {
  return Number(ID_PATTERN.exec(id)?.[2] ?? 0);
}

/**
 * Recoverable copies of files about to be overwritten. Layout:
 * `<directory>/<sha256(real path)[0..32]>/<id>` (content) and `<id>.json` (metadata). Copies are
 * private (0700/0600) because they may hold secrets, and are pruned by count and total size.
 */
export class BackupStore {
  private readonly directory: string;
  private readonly limits: BackupLimits;
  private readonly now: () => number;

  constructor(directory: string, limits: BackupLimits, now: () => number) {
    this.directory = directory;
    this.limits = limits;
    this.now = now;
  }

  directoryFor(realPath: string): string {
    return join(this.directory, createHash('sha256').update(realPath).digest('hex').slice(0, 32));
  }

  async create(
    realPath: string,
    bytes: Uint8Array,
    reason: BackupReason,
    etag: string,
  ): Promise<BackupEntry> {
    const folder = this.directoryFor(realPath);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const createdAt = this.now();
    const base = String(createdAt).padStart(13, '0');
    let entry: BackupEntry | undefined;
    for (let attempt = 0; attempt < 10_000 && !entry; attempt += 1) {
      const id = attempt === 0 ? base : `${base}-${attempt}`;
      const location = join(folder, id);
      try {
        await writeFile(location, bytes, { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      entry = {
        id,
        createdAt,
        size: bytes.byteLength,
        etag,
        reason,
        originalPath: realPath,
        location,
      };
    }
    if (!entry) throw new FileGuardError('PATH_NOT_ALLOWED', 'Could not allocate a backup id.');
    await writeFile(`${entry.location}.json`, JSON.stringify(entry), { mode: 0o600 });
    await this.prune(realPath, entry.id);
    return entry;
  }

  /** Newest first. Copies whose metadata is unreadable are ignored. */
  async list(realPath: string): Promise<BackupEntry[]> {
    const folder = this.directoryFor(realPath);
    let names: string[];
    try {
      names = await readdir(folder);
    } catch {
      return [];
    }
    const entries: BackupEntry[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      if (!isBackupId(id)) continue;
      try {
        const raw = JSON.parse(await readFile(join(folder, name), 'utf8')) as Partial<BackupEntry>;
        if (
          typeof raw.createdAt === 'number' &&
          typeof raw.size === 'number' &&
          typeof raw.etag === 'string' &&
          (raw.reason === 'write' || raw.reason === 'restore') &&
          raw.originalPath === realPath
        ) {
          entries.push({
            id,
            createdAt: raw.createdAt,
            size: raw.size,
            etag: raw.etag,
            reason: raw.reason,
            originalPath: realPath,
            location: join(folder, id),
          });
        }
      } catch {
        // Ignore a partial or corrupt record.
      }
    }
    return entries.sort((a, b) => order(b, a));
  }

  async read(realPath: string, id: string): Promise<{ entry: BackupEntry; bytes: Buffer }> {
    if (!isBackupId(id)) throw new FileGuardError('BACKUP_NOT_FOUND', `Unknown backup: ${id}`);
    const entry = (await this.list(realPath)).find((candidate) => candidate.id === id);
    if (!entry) throw new FileGuardError('BACKUP_NOT_FOUND', `Unknown backup: ${id}`);
    let bytes: Buffer;
    try {
      bytes = await readFile(entry.location);
    } catch {
      throw new FileGuardError('BACKUP_NOT_FOUND', `The backup content is missing: ${id}`);
    }
    if (contentEtag(bytes) !== entry.etag) {
      throw new FileGuardError('BACKUP_NOT_FOUND', `The backup content is damaged: ${id}`);
    }
    return { entry, bytes };
  }

  private async prune(realPath: string, keepId: string): Promise<void> {
    const entries = await this.list(realPath);
    let total = 0;
    for (const [index, entry] of entries.entries()) {
      total += entry.size;
      const overLimit = index >= this.limits.maxCount || total > this.limits.maxBytes;
      if (overLimit && entry.id !== keepId) {
        await unlink(entry.location).catch(() => undefined);
        await unlink(`${entry.location}.json`).catch(() => undefined);
      }
    }
  }
}
