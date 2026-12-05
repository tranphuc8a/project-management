import type { OutputStreamDto } from '@dwp/contracts';
import type { FilterLevel, OutputLine } from './output-lines';

// Line filter and the pattern engine shared with the search of the Text view. Pure functions: the
// viewer owns the state. The pattern comes from a person, so it is bounded (length, nested
// quantifiers, how much of a line is tested) before it is allowed to run over tens of thousands
// of lines.

export type OutputQuery = {
  stream: 'all' | OutputStreamDto;
  /** Empty = every level. */
  levels: ReadonlySet<FilterLevel>;
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  /** Keep the lines that do NOT match the text. */
  invert: boolean;
};

export const defaultQuery: OutputQuery = {
  stream: 'all',
  levels: new Set(),
  text: '',
  regex: false,
  caseSensitive: false,
  invert: false,
};

/** Longest pattern accepted. */
export const MAX_PATTERN_LENGTH = 200;
/** Characters of a line that are tested; the rest is ignored. */
export const MAX_TESTED_CHARS = 4000;

export type PatternError = 'invalid' | 'tooLong' | 'unsafe';

export type PatternOptions = { text: string; regex: boolean; caseSensitive: boolean };

export type Pattern =
  | { ok: true; empty: boolean; test: (line: string) => boolean; regexp: RegExp | null }
  | { ok: false; error: PatternError };

// A group that contains a quantifier and is itself quantified: (a+)+, (.*)*, (\w+\s*)+ ...
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
// Alternation inside a quantified group: (a|a)*, (x|xy)+ ...
const QUANTIFIED_ALTERNATION = /\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)[+*]/;

/** True for patterns that can take exponential time on a crafted line. */
export function isUnsafeRegex(source: string): boolean {
  return NESTED_QUANTIFIER.test(source) || QUANTIFIED_ALTERNATION.test(source);
}

/** Never throws: a bad pattern is reported, not run. */
export function compilePattern(options: PatternOptions): Pattern {
  const { text, regex, caseSensitive } = options;
  if (text === '') return { ok: true, empty: true, test: () => true, regexp: null };
  if (text.length > MAX_PATTERN_LENGTH) return { ok: false, error: 'tooLong' };
  if (!regex) {
    const needle = caseSensitive ? text : text.toLowerCase();
    return {
      ok: true,
      empty: false,
      regexp: null,
      test: (line) => {
        const tested = line.length > MAX_TESTED_CHARS ? line.slice(0, MAX_TESTED_CHARS) : line;
        return (caseSensitive ? tested : tested.toLowerCase()).includes(needle);
      },
    };
  }
  if (isUnsafeRegex(text)) return { ok: false, error: 'unsafe' };
  try {
    const regexp = new RegExp(text, caseSensitive ? '' : 'i');
    return {
      ok: true,
      empty: false,
      regexp,
      test: (line) =>
        regexp.test(line.length > MAX_TESTED_CHARS ? line.slice(0, MAX_TESTED_CHARS) : line),
    };
  } catch {
    return { ok: false, error: 'invalid' };
  }
}

/** Whether the query hides any line by itself (the "cleared" cut-off is tracked separately). */
export function isFilterActive(query: OutputQuery): boolean {
  return query.stream !== 'all' || query.levels.size > 0 || query.text !== '';
}

/**
 * The lines the viewer shows: after the clear cut-off (`clearedAtSeq`), and matching the stream,
 * the levels and the text. A pattern that cannot run filters nothing (the viewer shows why).
 */
export function filterLines(
  lines: readonly OutputLine[],
  query: OutputQuery,
  pattern: Pattern,
  clearedAtSeq = 0,
): OutputLine[] {
  const useText = pattern.ok && !pattern.empty;
  const stream = query.stream;
  const levels = query.levels;
  if (clearedAtSeq === 0 && stream === 'all' && levels.size === 0 && !useText) {
    return lines as OutputLine[];
  }
  const test = useText ? pattern.test : null;
  const result: OutputLine[] = [];
  for (const line of lines) {
    if (line.seq <= clearedAtSeq) continue;
    if (stream !== 'all' && line.stream !== stream) continue;
    if (levels.size > 0 && !levels.has(line.level as FilterLevel)) continue;
    if (test && test(line.plain) === query.invert) continue;
    result.push(line);
  }
  return result;
}

export type StreamCounts = Record<OutputStreamDto, number>;

/** Lines per stream after the clear cut-off (before any other filter). */
export function countLines(lines: readonly OutputLine[], clearedAtSeq = 0): StreamCounts {
  const counts: StreamCounts = { stdout: 0, stderr: 0 };
  for (const line of lines) if (line.seq > clearedAtSeq) counts[line.stream] += 1;
  return counts;
}
