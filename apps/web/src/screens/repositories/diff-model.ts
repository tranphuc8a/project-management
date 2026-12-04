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

// --- Side-by-side -----------------------------------------------------------------------------

/** One side of a side-by-side row (`null`: nothing on that side, e.g. an added line has no old side). */
export type SplitSide = { kind: 'add' | 'del' | 'context'; no: number | null; text: string };

export type SplitRow =
  | { type: 'meta'; line: DiffLine }
  | { type: 'pair'; left: SplitSide | null; right: SplitSide | null };

/**
 * Lines of a unified diff laid out in two columns: context on both sides, a run of removed lines
 * next to the run of added lines that follows it (paired by position, the rest stays one-sided),
 * `@@` headers and notes across the whole row.
 */
export function toSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    if (line.kind === 'hunk' || line.kind === 'note') {
      rows.push({ type: 'meta', line });
      index += 1;
    } else if (line.kind === 'context') {
      rows.push({
        type: 'pair',
        left: { kind: 'context', no: line.oldNo, text: line.text },
        right: { kind: 'context', no: line.newNo, text: line.text },
      });
      index += 1;
    } else {
      const removed: DiffLine[] = [];
      const added: DiffLine[] = [];
      while (lines[index]?.kind === 'del') removed.push(lines[index++] as DiffLine);
      while (lines[index]?.kind === 'add') added.push(lines[index++] as DiffLine);
      const height = Math.max(removed.length, added.length);
      for (let at = 0; at < height; at += 1) {
        const old = removed[at];
        const fresh = added[at];
        rows.push({
          type: 'pair',
          left: old ? { kind: 'del', no: old.oldNo, text: old.text } : null,
          right: fresh ? { kind: 'add', no: fresh.newNo, text: fresh.text } : null,
        });
      }
    }
  }
  return rows;
}

/** Row indexes of the `@@` headers of a side-by-side layout. */
export function splitHunkIndexes(rows: readonly SplitRow[]): number[] {
  const out: number[] = [];
  rows.forEach((row, index) => {
    if (row.type === 'meta' && row.line.kind === 'hunk') out.push(index);
  });
  return out;
}

/** Columns the widest half of a side-by-side layout needs (the horizontal scroll width of one side). */
export function splitMaxColumns(rows: readonly SplitRow[]): number {
  let widest = 0;
  for (const row of rows) {
    if (row.type === 'meta') continue;
    widest = Math.max(
      widest,
      row.left ? lineColumns(row.left.text) : 0,
      row.right ? lineColumns(row.right.text) : 0,
    );
  }
  return widest;
}
