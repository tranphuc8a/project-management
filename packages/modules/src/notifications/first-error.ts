import type { FirstErrorLocationDto } from '@dwp/contracts';

export interface OutputLine {
  seq: number;
  stream: 'stdout' | 'stderr';
  text: string;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const ERROR_WORD = /\b(error|exception|fatal|panic|traceback|failed|failure)\b/i;
/** Stdout is noisy: only a line that starts with, or labels itself as, an error counts. */
const STDOUT_ERROR = /^\s*(\S+\s+)?(error|fatal|panic|exception|traceback)\b|\berror:/i;

function clean(text: string): string {
  return text.replace(ANSI, '').trim();
}

/**
 * The first line that tells the user what went wrong: the earliest of
 *  - a stderr line that names an error (`Error:`, `exception`, `failed`...), and
 *  - a stdout line that is itself an error report;
 * falling back to the first non-blank stderr line. Warnings on stderr that precede the real error
 * are skipped, but a failure that only prints plain stderr text still gets a location.
 */
export function findFirstError(
  executionId: string,
  lines: readonly OutputLine[],
): FirstErrorLocationDto | null {
  let named: OutputLine | undefined;
  let plainStderr: OutputLine | undefined;
  // One captured chunk can hold several lines (writes that arrive together are merged): judge
  // and report the single line that matters, at the chunk's sequence number.
  for (const chunk of lines) {
    for (const rawLine of chunk.text.split(/\r?\n/)) {
      const text = clean(rawLine);
      if (text === '') continue;
      const line: OutputLine = { seq: chunk.seq, stream: chunk.stream, text: rawLine };
      const isNamed = line.stream === 'stderr' ? ERROR_WORD.test(text) : STDOUT_ERROR.test(text);
      if (isNamed && (named === undefined || line.seq < named.seq)) named = line;
      if (line.stream === 'stderr' && (plainStderr === undefined || line.seq < plainStderr.seq)) {
        plainStderr = line;
      }
    }
  }
  const found = named ?? plainStderr;
  if (found === undefined) return null;
  return { executionId, seq: found.seq, stream: found.stream, text: found.text };
}
