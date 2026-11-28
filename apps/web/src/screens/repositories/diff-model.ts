import type { DiffLine, ParsedDiffFile } from './git-model';

// Pure helpers of the windowed diff (docs/design/10 §D3): row height, content width, hunk
// navigation. No React, no DOM.

export const DIFF_ROW_HEIGHT = 20;
const TAB_COLUMNS = 4;
/** Columns of the two line-number cells and the +/- symbol cell (see repositories.css). */
export const DIFF_GUTTER_COLUMNS = 12;

/** Display columns of one line: a tab counts as four, so `ch`-based widths hold for indented code. */
export function lineColumns(text: string): number {
  let columns = 0;
  for (const char of text) columns += char === '\t' ? TAB_COLUMNS : 1;
  return columns;
}

/** Widest line of the diff, in columns (the horizontal scroll width). */
export function diffMaxColumns(lines: readonly DiffLine[]): number {
  let widest = 0;
  for (const line of lines) {
    const columns = lineColumns(line.text);
    if (columns > widest) widest = columns;
  }
  return widest;
}

/** Row indexes of the `@@` headers. */
export function hunkIndexes(lines: readonly DiffLine[]): number[] {
  const found: number[] = [];
  lines.forEach((line, index) => {
    if (line.kind === 'hunk') found.push(index);
  });
  return found;
}

/** The hunk after (`1`) or before (`-1`) the row at the top of the view; `null` at either end. */
export function stepHunk(
  hunks: readonly number[],
  topIndex: number,
  direction: 1 | -1,
): number | null {
  if (direction === 1) return hunks.find((index) => index > topIndex) ?? null;
  for (let at = hunks.length - 1; at >= 0; at -= 1) {
    const index = hunks[at] as number;
    if (index < topIndex) return index;
  }
  return null;
}

export type DiffSummary = { additions: number; deletions: number };

export function summarizeDiff(file: Pick<ParsedDiffFile, 'additions' | 'deletions'>): DiffSummary {
  return { additions: file.additions, deletions: file.deletions };
}
