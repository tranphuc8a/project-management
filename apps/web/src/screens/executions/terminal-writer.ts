import type { OutputEntryDto } from '@dwp/contracts';
import type { OutputLine } from './output-lines';
import type { OutputState } from './output-model';

// What the Terminal view writes into xterm, decided without xterm: the same log as the Text view,
// in the order of `seq`, never written twice, rebuilt only when the view itself changed.

/** Red (bright) foreground for stderr; reset with the default-foreground code, not a full reset. */
export const STDERR_ON = '\u001b[91m';
export const STDERR_OFF = '\u001b[39m';
/** Largest slice handed to xterm in one `write`, so a big replay never blocks the page. */
export const WRITE_SLICE_CHARS = 128 * 1024;
/** Most lines written when the view shows filtered lines (the terminal keeps this many anyway). */
export const MAX_FILTERED_LINES = 5000;

export function formatEntry(entry: OutputEntryDto, tintStderr: boolean): string {
  return tintStderr && entry.stream === 'stderr'
    ? `${STDERR_ON}${entry.text}${STDERR_OFF}`
    : entry.text;
}

/** Drops text up to the first line break: the start of a buffer that began mid-line. */
export function startAtLine(text: string): string {
  const newline = text.indexOf('\n');
  return newline === -1 ? '' : text.slice(newline + 1);
}

export type WriterMemory = {
  /** What the terminal currently shows: raw chunks up to `lastSeq`, or a filtered line list. */
  key: string;
  lastSeq: number;
  /** Filtered view only: the exact list that was written (a new list = something changed). */
  source?: readonly OutputLine[];
};

export type WritePlan =
  | { action: 'noop'; key: string }
  | { action: 'append'; text: string; lastSeq: number; key: string }
  | { action: 'rebuild'; text: string; lastSeq: number; key: string };

/**
 * Live view (no filter): append the chunks newer than the last one written; rebuild when the view
 * changed (tint, clear cut-off), when a chunk was skipped, or when the buffer was replaced.
 */
export function planLive(
  memory: WriterMemory | null,
  output: OutputState,
  options: { tintStderr: boolean; clearedAt: number },
): WritePlan {
  const key = `live|${options.tintStderr ? 1 : 0}|${options.clearedAt}`;
  const entries = output.entries;
  if (entries.length === 0) {
    return memory && memory.key === key && memory.lastSeq === 0
      ? { action: 'noop', key }
      : { action: 'rebuild', text: '', lastSeq: 0, key };
  }
  const first = entries[0]!.seq;
  const last = entries[entries.length - 1]!.seq;
  const rebuild =
    !memory || memory.key !== key || first > memory.lastSeq + 1 || last < memory.lastSeq;
  if (!rebuild && last === memory.lastSeq) return { action: 'noop', key };
  const from = rebuild ? 0 : entries.findIndex((entry) => entry.seq > memory.lastSeq);
  let text = '';
  for (let index = from; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (entry.seq > options.clearedAt) text += formatEntry(entry, options.tintStderr);
  }
  // A buffer that does not start at the beginning of the log starts in the middle of a line.
  if (rebuild && options.clearedAt === 0 && (first > 1 || output.evicted > 0 || output.truncated)) {
    text = startAtLine(text);
  }
  return rebuild
    ? { action: 'rebuild', text, lastSeq: last, key }
    : { action: 'append', text, lastSeq: last, key };
}

/** One line for a filtered view: colours kept, trailing CR dropped, stderr tinted. */
export function formatLine(line: OutputLine, tintStderr: boolean): string {
  const raw = line.raw.replace(/\r+$/, '');
  return tintStderr && line.stream === 'stderr' ? `${STDERR_ON}${raw}${STDERR_OFF}` : raw;
}

/** Filtered view: the last lines that match, written from scratch whenever they change. */
export function planFiltered(
  memory: WriterMemory | null,
  visible: readonly OutputLine[],
  options: { tintStderr: boolean; signature: string },
): WritePlan {
  const key = `lines|${options.tintStderr ? 1 : 0}|${options.signature}`;
  if (memory && memory.key === key && memory.source === visible) return { action: 'noop', key };
  const tail = visible.length > MAX_FILTERED_LINES ? visible.slice(-MAX_FILTERED_LINES) : visible;
  let text = '';
  for (const line of tail) text += `${formatLine(line, options.tintStderr)}\r\n`;
  return {
    action: 'rebuild',
    text,
    lastSeq: tail.length === 0 ? 0 : tail[tail.length - 1]!.endSeq,
    key,
  };
}

/** `text` cut into slices of at most `size` characters, preferring to cut after a line break. */
export function sliceForWrite(text: string, size: number = WRITE_SLICE_CHARS): string[] {
  if (text.length <= size) return text === '' ? [] : [text];
  const slices: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end - 1);
      if (newline > start) end = newline + 1;
    }
    slices.push(text.slice(start, end));
    start = end;
  }
  return slices;
}
