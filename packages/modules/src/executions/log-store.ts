import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { appendFile, open, readFile, rename, rm } from 'node:fs/promises';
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

/** Lines destined for one file; a segment with `rotate` starts a fresh current file. */
interface PendingSegment {
  rotate: boolean;
  text: string;
}

interface ExecutionState {
  seq: number;
  currentBytes: number;
  queue: Promise<void>;
  /** Appends since the last drain; coalesced into as few `appendFile` calls as possible. */
  pending: PendingSegment[];
  drainScheduled: boolean;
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

/** Reads `seq` from the fixed `{"seq":N,` prefix of a stored line without parsing it. */
function seqOfLinePrefix(text: string): number | undefined {
  const prefix = '{"seq":';
  if (!text.startsWith(prefix)) return undefined;
  let end = prefix.length;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    if (code < 48 || code > 57) break;
    end += 1;
  }
  return end === prefix.length ? undefined : Number(text.slice(prefix.length, end));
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
    const last = state.pending.at(-1);
    if (rotate || !last) state.pending.push({ rotate, text: line });
    else last.text += line;
    this.scheduleDrain(executionId, state);
    return entry;
  }

  async read(executionId: string, options: LogReadOptions = {}): Promise<LogReadResult> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await this.settle(state);
    const afterSeq = options.afterSeq ?? 0;
    const limit = options.limit ?? Number.POSITIVE_INFINITY;
    const entries: LogEntry[] = [];
    const { indexes, oldestSeq } = await this.relevantFiles(executionId, afterSeq);
    scan: for (const index of indexes) {
      let content: string;
      try {
        content = await readFile(this.filePath(executionId, index), 'utf8');
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      for (const line of content.split('\n')) {
        if (!line) continue;
        // Skip entries up to the cursor without paying for JSON.parse.
        const lineSeq = seqOfLinePrefix(line);
        if (lineSeq !== undefined && lineSeq <= afterSeq) continue;
        const entry = parseLine(line);
        if (!entry) continue;
        if (options.stream && entry.stream !== options.stream) continue;
        entries.push(entry);
        if (entries.length >= limit) break scan;
      }
    }
    return {
      entries,
      truncated: oldestSeq !== undefined && oldestSeq > 1 && afterSeq + 1 < oldestSeq,
      lastSeq: entries.at(-1)?.seq ?? afterSeq,
    };
  }

  /**
   * Streams every retained entry, oldest first, holding at most one file in memory
   * (used for log download so a very large log never becomes one giant array).
   */
  async *iterate(executionId: string): AsyncGenerator<LogEntry> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await this.settle(state);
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
        if (entry) yield entry;
      }
    }
  }

  /** All retained log content as JSONL text, oldest first (for download). */
  async readRaw(executionId: string): Promise<string> {
    assertSafeId(executionId);
    const state = this.states.get(executionId);
    if (state) await this.settle(state);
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
    if (state) await this.settle(state);
    this.states.delete(executionId);
    for (const index of this.existingIndexes(executionId)) {
      await rm(this.filePath(executionId, index), { force: true });
    }
  }

  /** Waits for queued writes; rejects with the first write error seen since the last flush. */
  async flush(): Promise<void> {
    await Promise.all([...this.states.values()].map((state) => this.settle(state)));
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

  /** Waits until every append made so far is on disk (including bursts queued mid-drain). */
  private async settle(state: ExecutionState): Promise<void> {
    while (state.drainScheduled || state.pending.length > 0) await state.queue;
  }

  /** Chains one drain per burst: appends made while a write is in flight share the next write. */
  private scheduleDrain(executionId: string, state: ExecutionState): void {
    if (state.drainScheduled) return;
    state.drainScheduled = true;
    state.queue = state.queue
      .then(async () => {
        while (state.pending.length > 0) {
          const segments = state.pending;
          state.pending = [];
          for (const segment of segments) {
            if (segment.rotate) await this.rotate(executionId);
            await appendFile(this.filePath(executionId, 0), segment.text, 'utf8');
          }
        }
      })
      .catch((error: unknown) => {
        this.firstError ??= error;
      })
      .finally(() => {
        state.drainScheduled = false;
        // Appends that arrived after the loop ended but before this callback.
        if (state.pending.length > 0) this.scheduleDrain(executionId, state);
      });
  }

  /** Seq of the first entry of one file, read from its first bytes (no full parse). */
  private async firstSeqOf(file: string): Promise<number | undefined> {
    let handle;
    try {
      handle = await open(file, 'r');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
    try {
      const buffer = Buffer.alloc(64);
      const { bytesRead } = await handle.read(buffer, 0, 64, 0);
      return seqOfLinePrefix(buffer.toString('utf8', 0, bytesRead));
    } finally {
      await handle.close();
    }
  }

  /**
   * Files that can hold entries after `afterSeq` (oldest first) plus the oldest retained seq.
   * A file is skipped when the next, newer file already starts at or before `afterSeq + 1`.
   */
  private async relevantFiles(
    executionId: string,
    afterSeq: number,
  ): Promise<{ indexes: number[]; oldestSeq: number | undefined }> {
    const indexes = this.existingIndexes(executionId).reverse();
    const firsts = await Promise.all(
      indexes.map((index) => this.firstSeqOf(this.filePath(executionId, index))),
    );
    const selected = indexes.filter((_index, position) => {
      const nextFirst = firsts[position + 1];
      return nextFirst === undefined || nextFirst > afterSeq + 1;
    });
    return { indexes: selected, oldestSeq: firsts[0] };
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
    const state: ExecutionState = {
      seq: 0,
      currentBytes: 0,
      queue: Promise.resolve(),
      pending: [],
      drainScheduled: false,
    };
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
