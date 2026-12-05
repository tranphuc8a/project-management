import type { OutputStreamDto } from '@dwp/contracts';
import type { OutputState } from './output-model';

// The server stores output as chunks (whatever a `data` event delivered): a chunk may hold several
// lines or half of one. Filtering, searching and copying need lines, so the viewer keeps this
// incremental line model next to the chunk buffer (`output-model.ts`). Nothing here touches the
// network or the DOM.

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'none';

/** The levels a user can filter by (`none` = no level recognised, never offered as a chip). */
export const FILTER_LEVELS = [
  'error',
  'warn',
  'info',
  'debug',
] as const satisfies readonly LogLevel[];
export type FilterLevel = (typeof FILTER_LEVELS)[number];

export type OutputLine = {
  /** Unique and increasing while the store lives: a stable React key. */
  id: number;
  /** Chunk (entry) in which the line started. */
  seq: number;
  /** Newest chunk that added text to the line. */
  endSeq: number;
  at: string;
  stream: OutputStreamDto;
  /** The text as the program wrote it (colours included), without the line break. */
  raw: string;
  /** `raw` without escape sequences and with carriage returns applied. */
  plain: string;
  level: LogLevel;
  /** The line has no line break yet (more text may still be appended). */
  partial: boolean;
};

/** Most lines kept when a flood of short lines arrives faster than chunks are evicted. */
export const MAX_LINES = 200_000;

/* eslint-disable no-control-regex */
// CSI sequences, OSC sequences (BEL or ST terminated), two-character escapes, a stray ESC.
const ESCAPES =
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-Z\\-_]|\u001b/g;
// C0 controls except tab, plus DEL (carriage return is handled separately).
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const NEEDS_CLEANING = /[\u0000-\u0008\u000b-\u001f\u007f]/;
/* eslint-enable no-control-regex */

/** Escape sequences removed from `text` (colours, cursor moves, titles, hyperlinks). */
export function stripAnsi(text: string): string {
  return text.includes('\u001b') ? text.replace(ESCAPES, '') : text;
}

/**
 * What a reader sees: escapes removed, `\r\n` read as a line break, and a progress bar that
 * rewrites itself with `\r` reduced to its last state.
 */
export function plainText(raw: string): string {
  if (!NEEDS_CLEANING.test(raw)) return raw;
  let text = stripAnsi(raw);
  text = text.replace(/\r+$/, '');
  const carriage = text.lastIndexOf('\r');
  if (carriage !== -1) text = text.slice(carriage + 1);
  return text.replace(CONTROLS, '');
}

const ERROR_RE =
  /\b(?:ERROR|FATAL|CRITICAL|SEVERE|PANIC)\b|\bERR!|\b(?:Exception|Traceback)\b|[✖✗]/;
const ERROR_WORD_RE = /(?:^|[\s[(])(?:error|fatal|panic)(?:[:\])]|\s+TS\d)/i;
const WARN_RE = /\bWARN(?:ING)?\b|(?:^|[\s[(])warn(?:ing)?[:\])]/i;
const INFO_RE = /\bINFO\b|(?:^|[\s[(])info[:\])]/;
const DEBUG_RE = /\b(?:DEBUG|TRACE|VERBOSE)\b|(?:^|[\s[(])debug[:\])]/i;
const CONTINUATION_RE = /^\s+\S|^\.{3}/;

/**
 * A hint for filtering, never data: the level named in the line, or (for an indented line such as a
 * stack frame) the level of the line before it on the same stream.
 */
export function detectLevel(plain: string, previous: LogLevel): LogLevel {
  if (ERROR_RE.test(plain) || ERROR_WORD_RE.test(plain)) return 'error';
  if (WARN_RE.test(plain)) return 'warn';
  if (DEBUG_RE.test(plain)) return 'debug';
  if (INFO_RE.test(plain)) return 'info';
  return CONTINUATION_RE.test(plain) ? previous : 'none';
}

/**
 * Lines of the output buffer, built incrementally: only chunks newer than the last one seen are
 * processed. A line is kept per stream while it is unfinished, so text that continues in the next
 * chunk lands on the same line (stdout and stderr are separate pipes and never mix).
 */
export class LineStore {
  /** Ascending by `id`. Mutated in place: read it only together with `version`. */
  lines: OutputLine[] = [];
  /** Changes whenever `lines` (or the text of one of them) changed. */
  version = 0;
  private lastSeq = 0;
  private firstSeq = 0;
  private nextId = 1;
  private readonly carry: Record<OutputStreamDto, OutputLine | null> = {
    stdout: null,
    stderr: null,
  };
  private readonly levels: Record<OutputStreamDto, LogLevel> = { stdout: 'none', stderr: 'none' };

  /** Brings the lines in step with the buffer. Returns whether anything changed. */
  sync(output: OutputState): boolean {
    const entries = output.entries;
    if (entries.length === 0) {
      if (this.lines.length === 0 && this.lastSeq === 0) return false;
      this.clear();
      return true;
    }
    const first = entries[0]!.seq;
    const last = entries[entries.length - 1]!.seq;
    if (last === this.lastSeq && first === this.firstSeq) return false;
    // A different buffer (reset, or a jump past what was processed): start over.
    if (last < this.lastSeq || (this.lastSeq > 0 && first > this.lastSeq + 1)) this.clear();

    let start = entries.length;
    while (start > 0 && entries[start - 1]!.seq > this.lastSeq) start -= 1;
    for (let index = start; index < entries.length; index += 1) {
      const entry = entries[index]!;
      this.append(entry.seq, entry.at, entry.stream, entry.text);
    }
    this.lastSeq = last;
    this.firstSeq = first;
    this.dropBefore(first);
    this.version += 1;
    return true;
  }

  clear(): void {
    this.lines = [];
    this.lastSeq = 0;
    this.firstSeq = 0;
    this.carry.stdout = null;
    this.carry.stderr = null;
    this.levels.stdout = 'none';
    this.levels.stderr = 'none';
    this.version += 1;
  }

  private append(seq: number, at: string, stream: OutputStreamDto, text: string): void {
    const parts = text.split('\n');
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!;
      const isLast = index === parts.length - 1;
      if (isLast && part === '') break;
      let line = this.carry[stream];
      if (line) {
        line.raw += part;
        line.endSeq = seq;
      } else {
        line = {
          id: this.nextId++,
          seq,
          endSeq: seq,
          at,
          stream,
          raw: part,
          plain: '',
          level: 'none',
          partial: true,
        };
        this.lines.push(line);
      }
      line.plain = plainText(line.raw);
      line.level = detectLevel(line.plain, this.levels[stream]);
      if (isLast) {
        this.carry[stream] = line;
      } else {
        line.partial = false;
        this.levels[stream] = line.level;
        this.carry[stream] = null;
      }
    }
    if (this.lines.length > MAX_LINES) this.dropFirst(this.lines.length - MAX_LINES);
  }

  /** Forgets lines whose every chunk has been evicted from the buffer. */
  private dropBefore(firstSeq: number): void {
    let count = 0;
    while (count < this.lines.length && this.lines[count]!.endSeq < firstSeq) count += 1;
    if (count > 0) this.dropFirst(count);
  }

  private dropFirst(count: number): void {
    const removed = this.lines.splice(0, count);
    for (const line of removed) {
      if (this.carry[line.stream] === line) this.carry[line.stream] = null;
    }
  }
}

/** The plain text of `lines`, one per row. */
export function linesToText(lines: readonly OutputLine[]): string {
  let text = '';
  for (const line of lines) text += `${line.plain}\n`;
  return text;
}
