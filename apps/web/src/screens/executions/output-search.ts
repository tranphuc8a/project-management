import {
  MAX_TESTED_CHARS,
  compilePattern,
  type PatternError,
  type PatternOptions,
} from './output-filter';
import type { OutputLine } from './output-lines';

// Find-in-view for the Text view (the Terminal view uses xterm's search addon). Unlike the filter,
// a search keeps every line and only marks matches and jumps between them.

export type TextMatch = { lineId: number; start: number; end: number };

export type SearchResult = {
  matches: TextMatch[];
  error: PatternError | null;
};

/** Most matches collected; the count is shown as "5000+" beyond it. */
export const MAX_MATCHES = 5000;

const NONE: SearchResult = { matches: [], error: null };

/** Every match of the pattern in the (plain) text of `lines`, in reading order. */
export function findMatches(lines: readonly OutputLine[], options: PatternOptions): SearchResult {
  if (options.text === '') return NONE;
  const pattern = compilePattern(options);
  if (!pattern.ok) return { matches: [], error: pattern.error };
  const matches: TextMatch[] = [];
  const literal = options.regex
    ? null
    : options.caseSensitive
      ? options.text
      : options.text.toLowerCase();
  const source = pattern.regexp
    ? new RegExp(pattern.regexp.source, `${pattern.regexp.flags}g`)
    : null;
  for (const line of lines) {
    const text =
      line.plain.length > MAX_TESTED_CHARS ? line.plain.slice(0, MAX_TESTED_CHARS) : line.plain;
    if (source) {
      source.lastIndex = 0;
      let found = source.exec(text);
      while (found) {
        if (found[0].length === 0) {
          source.lastIndex += 1;
        } else {
          matches.push({ lineId: line.id, start: found.index, end: found.index + found[0].length });
          if (matches.length >= MAX_MATCHES) return { matches, error: null };
        }
        found = source.exec(text);
      }
    } else if (literal) {
      const haystack = options.caseSensitive ? text : text.toLowerCase();
      let from = haystack.indexOf(literal);
      while (from !== -1) {
        matches.push({ lineId: line.id, start: from, end: from + literal.length });
        if (matches.length >= MAX_MATCHES) return { matches, error: null };
        from = haystack.indexOf(literal, from + literal.length);
      }
    }
  }
  return { matches, error: null };
}

/** Index of the next/previous match with wrap-around; -1 when there is none. */
export function stepMatch(current: number, count: number, direction: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : count - 1;
  return (current + direction + count) % count;
}

// --- one line cut into pieces ---------------------------------------------------------------------

export type LineLink = { start: number; end: number; href: string };
export type LineMark = { start: number; end: number; current: boolean };

export type Segment = {
  text: string;
  mark?: 'match' | 'current';
  href?: string;
};

/**
 * Cuts `text` at every mark/link boundary so that the viewer can render the pieces as text nodes
 * (never as HTML). Marks may sit inside a link; overlapping marks are merged by the caller.
 */
export function segmentLine(
  text: string,
  marks: readonly LineMark[] = [],
  links: readonly LineLink[] = [],
): Segment[] {
  if (marks.length === 0 && links.length === 0) return [{ text }];
  const points = new Set<number>([0, text.length]);
  for (const mark of marks) {
    points.add(Math.min(mark.start, text.length));
    points.add(Math.min(mark.end, text.length));
  }
  for (const link of links) {
    points.add(Math.min(link.start, text.length));
    points.add(Math.min(link.end, text.length));
  }
  const cuts = [...points].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const start = cuts[index]!;
    const end = cuts[index + 1]!;
    if (end <= start) continue;
    const mark = marks.find((candidate) => candidate.start <= start && candidate.end >= end);
    const link = links.find((candidate) => candidate.start <= start && candidate.end >= end);
    const segment: Segment = { text: text.slice(start, end) };
    if (mark) segment.mark = mark.current ? 'current' : 'match';
    if (link) segment.href = link.href;
    segments.push(segment);
  }
  return segments;
}
