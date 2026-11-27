import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { appendFile, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { OutputStream } from '@dwp/host';

export interface LogEntry {
  seq: number;
  at: string;
  stream: OutputStream;
  text: string;
}

export interface LogStoreOptions {
  /** Maximum size of a single log file in bytes. Default 1 MiB. */
  maxBytesPerFile?: number;
  /** Maximum number of files (current + rotated) kept per execution. Default 5. */
  maxFiles?: number;
}

export interface LogReadOptions {
  afterSeq?: number;
  stream?: OutputStream;
  limit?: number;
}

export interface LogReadResult {
  entries: LogEntry[];
  /** True when entries the caller asked for were rotated away. */
  truncated: boolean;
  /** Seq of the last returned entry (or `afterSeq`/0 when nothing was returned). */
  lastSeq: number;
}

export const DEFAULT_MAX_BYTES_PER_FILE = 1024 * 1024;
export const DEFAULT_MAX_LOG_FILES = 5;

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const TRUNCATION_MARKER = '…[truncated]';

interface ExecutionState {
  seq: number;
  currentBytes: number;
  queue: Promise<void>;
}

function assertSafeId(executionId: string): void {
  if (!SAFE_ID.test(executionId)) {
    throw new TypeError('Invalid execution id: only [A-Za-z0-9_-] (1-128 chars) is allowed.');
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function parseLine(line: string): LogEntry | undefined {
  if (!line) return undefined;
  try {
    const value = JSON.parse(line) as Partial<LogEntry>;
    if (
      typeof value.seq === 'number' &&
      typeof value.at === 'string' &&
      (value.stream === 'stdout' || value.stream === 'stderr') &&
      typeof value.text === 'string'
    ) {
      return { seq: value.seq, at: value.at, stream: value.stream, text: value.text };
    }
  } catch {
    // a partially written line (for example after a crash) is skipped
  }
  return undefined;
}

/**
 * Per-execution log files kept apart from relational metadata. JSONL lines
 * `{seq, at, stream, text}`; bounded by rotation (`<id>.log` is the newest,
 * `<id>.1.log` the previous one, ...), so disk usage never exceeds
 * `maxBytesPerFile * maxFiles` per execution.
 */
export class LogStore {
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly states = new Map<string, ExecutionState>();
  private firstError: unknown;
  private closed = false;

  constructor(dir: string, options: LogStoreOptions = {}) {
    this.dir = dir;
    this.maxBytes = options.maxBytesPerFile ?? DEFAULT_MAX_BYTES_PER_FILE;
    this.maxFiles = options.maxFiles ?? DEFAULT_MAX_LOG_FILES;
    if (!Number.isInteger(this.maxBytes) || this.maxBytes < 128) {
      throw new RangeError('maxBytesPerFile must be an integer of at least 128.');
    }
    if (!Number.isInteger(this.maxFiles) || this.maxFiles < 1) {
      throw new RangeError('maxFiles must be a positive integer.');
    }
  }

  /** Path of the newest log file of an execution. */
  path(executionId: string): string {
    assertSafeId(executionId);
    return this.filePath(executionId, 0);
  }

  /** Paths of existing log files, oldest first. */
  paths(executionId: string): string[] {
    assertSafeId(executionId);
    return this.existingIndexes(executionId)
      .reverse()
      .map((index) => this.filePath(executionId, index));
  }

  /**
   * Records a chunk. The seq is assigned and the entry returned synchronously;
   * disk writes are queued in call order. A chunk that cannot fit one file is
   * truncated (the returned entry holds the text actually stored).
   */
  append(executionId: string, stream: OutputStream, text: string): LogEntry {
    assertSafeId(executionId);
    if (this.closed) {
      throw new Error('LogStore is closed.');
    }
    const state = this.stateFor(executionId);
    state.seq += 1;
    const at = new Date().toISOString();
    const entry: LogEntry = {
      seq: state.seq,
      at,
      stream,
      text: this.fitText(state.seq, at, stream, text),
    };
    const line = `${JSON.stringify(entry)}\n`;
    const lineBytes = Buffer.byteLength(line);
    const rotate = state.currentBytes > 0 && state.currentBytes + lineBytes > this.maxBytes;
    state.currentBytes = rotate ? lineBytes : state.currentBytes + lineBytes;
    this.enqueue(state, async () => {
      if (rotate) {
        await this.rotate(executionId);
      }
      await appendFile(this.filePath(executionId, 0), line, 'utf8');
    });
    return entry;
  }

  async read(executionId: string, options: LogReadOptions = {}): Promise<LogReadResult> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await state.queue;
    const afterSeq = options.afterSeq ?? 0;
    const limit = options.limit ?? Number.POSITIVE_INFINITY;
    const entries: LogEntry[] = [];
    let oldestSeq: number | undefined;
    for (const index of this.existingIndexes(executionId).reverse()) {
      let content: string;
      try {
        content = await readFile(this.filePath(executionId, index), 'utf8');
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      for (const line of content.split('\n')) {
        const entry = parseLine(line);
        if (!entry) continue;
        oldestSeq ??= entry.seq;
        if (entry.seq <= afterSeq) continue;
        if (options.stream && entry.stream !== options.stream) continue;
        if (entries.length < limit) entries.push(entry);
      }
    }
    return {
      entries,
      truncated: oldestSeq !== undefined && oldestSeq > 1 && afterSeq + 1 < oldestSeq,
      lastSeq: entries.at(-1)?.seq ?? afterSeq,
    };
  }

  /** All retained log content as JSONL text, oldest first (for download). */
  async readRaw(executionId: string): Promise<string> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await state.queue;
    const parts: string[] = [];
    for (const index of this.existingIndexes(executionId).reverse()) {
      try {
        parts.push(await readFile(this.filePath(executionId, index), 'utf8'));
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    return parts.join('');
  }

  async remove(executionId: string): Promise<void> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await state.queue;
    this.states.delete(executionId);
    for (const index of this.existingIndexes(executionId)) {
      await rm(this.filePath(executionId, index), { force: true });
    }
  }

  /** Waits for queued writes; rejects with the first write error seen since the last flush. */
  async flush(): Promise<void> {
    await Promise.all([...this.states.values()].map((state) => state.queue));
    if (this.firstError !== undefined) {
      const error = this.firstError;
      this.firstError = undefined;
      throw error;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.flush();
  }

  private filePath(executionId: string, index: number): string {
    return join(this.dir, index === 0 ? `${executionId}.log` : `${executionId}.${index}.log`);
  }

  private enqueue(state: ExecutionState, operation: () => Promise<void>): void {
    state.queue = state.queue.then(operation).catch((error: unknown) => {
      this.firstError ??= error;
    });
  }

  private async rotate(executionId: string): Promise<void> {
    await rm(this.filePath(executionId, this.maxFiles - 1), { force: true });
    for (let index = this.maxFiles - 2; index >= 0; index -= 1) {
      try {
        await rename(this.filePath(executionId, index), this.filePath(executionId, index + 1));
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
  }

  /** Indexes of existing files, newest (0) first. */
  private existingIndexes(executionId: string): number[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    const indexes: number[] = [];
    for (let index = 0; index < this.maxFiles; index += 1) {
      const name = index === 0 ? `${executionId}.log` : `${executionId}.${index}.log`;
      if (names.includes(name)) indexes.push(index);
    }
    return indexes;
  }

  private stateFor(executionId: string): ExecutionState {
    const known = this.states.get(executionId);
    if (known) return known;
    mkdirSync(this.dir, { recursive: true });
    const state: ExecutionState = { seq: 0, currentBytes: 0, queue: Promise.resolve() };
    const indexes = this.existingIndexes(executionId);
    const newest = indexes[0];
    if (newest === 0) {
      try {
        state.currentBytes = statSync(this.filePath(executionId, 0)).size;
      } catch {
        state.currentBytes = 0;
      }
    }
    for (const index of indexes) {
      const seq = this.lastSeqOf(this.filePath(executionId, index));
      if (seq !== undefined) {
        state.seq = seq;
        break;
      }
    }
    this.states.set(executionId, state);
    return state;
  }

  private lastSeqOf(file: string): number | undefined {
    let content: string;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      return undefined;
    }
    const lines = content.split('\n');
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const entry = parseLine(lines[index] ?? '');
      if (entry) return entry.seq;
    }
    return undefined;
  }

  private fitText(seq: number, at: string, stream: OutputStream, text: string): string {
    const overhead = Buffer.byteLength(`${JSON.stringify({ seq, at, stream, text: '' })}\n`);
    const budget = this.maxBytes - overhead;
    const encoded = (value: string) => Buffer.byteLength(JSON.stringify(value)) - 2;
    if (encoded(text) <= budget) return text;
    const codePoints = Array.from(text);
    let low = 0;
    let high = codePoints.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (encoded(codePoints.slice(0, middle).join('') + TRUNCATION_MARKER) <= budget) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return codePoints.slice(0, low).join('') + TRUNCATION_MARKER;
  }
}
