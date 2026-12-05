import type { TerminalSnapshot } from './types';

export interface ScrollbackLimits {
  /** Largest amount of retained output, in UTF-8 bytes. Default 1 MiB. */
  maxBytes: number;
  /** Largest number of retained lines (newline characters). Default 10,000. */
  maxLines: number;
}

export const DEFAULT_SCROLLBACK_LIMITS: ScrollbackLimits = {
  maxBytes: 1024 * 1024,
  maxLines: 10_000,
};

interface Entry {
  seq: number;
  data: string;
  bytes: number;
  lines: number;
}

function countLines(data: string): number {
  let count = 0;
  for (let index = data.indexOf('\n'); index !== -1; index = data.indexOf('\n', index + 1)) {
    count += 1;
  }
  return count;
}

/** Drops a possibly partial first line (and with it a possibly split escape sequence). */
function startAtLine(data: string): string {
  const newline = data.indexOf('\n');
  return newline === -1 ? data : data.slice(newline + 1);
}

/** The last `count` lines of `data` (newline characters counted), starting at a line start. */
function tailLines(data: string, count: number): string {
  let position = data.length;
  for (let seen = 0; seen <= count; seen += 1) {
    position = data.lastIndexOf('\n', position - 1);
    if (position === -1) return data;
    if (position === 0) return data.slice(1);
  }
  return data.slice(position + 1);
}

/**
 * Bounded history of a terminal's output, kept as the chunks that were delivered so that a
 * reconnecting client can ask for exactly what came after the last chunk it saw. The oldest
 * chunks are dropped when the byte or line limit is exceeded, so memory never grows without
 * bound however fast the program writes or however slow the client is.
 */
export class Scrollback {
  private readonly limits: ScrollbackLimits;
  private entries: Entry[] = [];
  private totalBytes = 0;
  private totalLines = 0;
  private droppedBytes = 0;
  private newestSeq = 0;
  /** False when the newest dropped output stopped in the middle of a line. */
  private cutAtLineEnd = true;

  constructor(limits: Partial<ScrollbackLimits> = {}) {
    const merged = { ...DEFAULT_SCROLLBACK_LIMITS, ...limits };
    this.limits = {
      maxBytes: Math.max(1024, Math.floor(merged.maxBytes)),
      maxLines: Math.max(10, Math.floor(merged.maxLines)),
    };
  }

  get lastSeq(): number {
    return this.newestSeq;
  }

  get retainedBytes(): number {
    return this.totalBytes;
  }

  get retainedLines(): number {
    return this.totalLines;
  }

  push(seq: number, data: string): void {
    if (data === '') return;
    const entry: Entry = {
      seq,
      data,
      bytes: Buffer.byteLength(data, 'utf8'),
      lines: countLines(data),
    };
    this.entries.push(entry);
    this.totalBytes += entry.bytes;
    this.totalLines += entry.lines;
    this.newestSeq = seq;
    this.trim();
  }

  private trim(): void {
    let drop = 0;
    while (
      drop < this.entries.length - 1 &&
      (this.totalBytes > this.limits.maxBytes || this.totalLines > this.limits.maxLines)
    ) {
      const entry = this.entries[drop];
      if (entry === undefined) break;
      this.totalBytes -= entry.bytes;
      this.totalLines -= entry.lines;
      this.droppedBytes += entry.bytes;
      this.cutAtLineEnd = entry.data.endsWith('\n');
      drop += 1;
    }
    if (drop > 0) this.entries = this.entries.slice(drop);
    // One batch larger than the whole budget: keep its newest part.
    const only = this.entries[0];
    if (this.entries.length !== 1 || only === undefined) return;
    let kept = only.data;
    let cutAtLineEnd = this.cutAtLineEnd;
    if (only.lines > this.limits.maxLines) {
      kept = tailLines(kept, this.limits.maxLines);
      cutAtLineEnd = true;
    }
    if (Buffer.byteLength(kept, 'utf8') > this.limits.maxBytes) {
      kept = kept.slice(-this.limits.maxBytes);
      cutAtLineEnd = false;
    }
    if (kept === only.data) return;
    const keptBytes = Buffer.byteLength(kept, 'utf8');
    this.droppedBytes += only.bytes - keptBytes;
    this.cutAtLineEnd = cutAtLineEnd;
    this.totalBytes = keptBytes;
    this.totalLines = countLines(kept);
    this.entries = [{ seq: only.seq, data: kept, bytes: keptBytes, lines: this.totalLines }];
  }

  /**
   * The retained output, or the part newer than `afterSeq`. `truncated` tells the client that
   * it missed output (the first partial line of a truncated replay is dropped so no escape
   * sequence starts mid-way). An `afterSeq` ahead of this scrollback (a different or restarted
   * session) answers with everything retained and `reset`.
   */
  snapshot(afterSeq?: number): TerminalSnapshot {
    const oldest = this.entries[0];
    const headDropped = this.droppedBytes > 0;
    if (afterSeq !== undefined && afterSeq > this.newestSeq) {
      return this.build(this.entries, true, true);
    }
    if (afterSeq === undefined) return this.build(this.entries, headDropped, false);
    const newer = this.entries.filter((entry) => entry.seq > afterSeq);
    const gap = oldest !== undefined && oldest.seq > afterSeq + 1;
    return this.build(newer, gap, false);
  }

  private build(entries: readonly Entry[], truncated: boolean, reset: boolean): TerminalSnapshot {
    let data = entries.map((entry) => entry.data).join('');
    if (truncated && !this.cutAtLineEnd) data = startAtLine(data);
    return {
      data,
      lastSeq: this.newestSeq,
      truncated,
      reset,
      droppedBytes: this.droppedBytes,
    };
  }
}
