import type { ChangeArea, ChangeEntry, GroupedStatus } from './git-model';
import { entryKey } from './git-model';

// Flat rows of the Changes list (docs/design/10 §D3): group headers and files in one array so the
// list can be windowed. Pure.

export type ChangeRow =
  | { type: 'group'; area: ChangeArea; count: number; total: number; collapsed: boolean }
  | { type: 'file'; entry: ChangeEntry; key: string };

export const CHANGE_AREA_ORDER: readonly ChangeArea[] = [
  'conflict',
  'staged',
  'unstaged',
  'untracked',
];

/** Case-insensitive substring filter on the path (and the old path of a rename). */
export function matchesFilter(entry: ChangeEntry, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (needle === '') return true;
  return (
    entry.path.toLowerCase().includes(needle) ||
    (entry.originalPath?.toLowerCase().includes(needle) ?? false)
  );
}

export function buildChangeRows(
  grouped: GroupedStatus,
  options: { filter?: string; collapsed?: ReadonlySet<ChangeArea> } = {},
): ChangeRow[] {
  const filter = options.filter ?? '';
  const collapsed = options.collapsed ?? new Set<ChangeArea>();
  const rows: ChangeRow[] = [];
  for (const area of CHANGE_AREA_ORDER) {
    const all = grouped[area];
    if (all.length === 0) continue;
    const shown = all.filter((entry) => matchesFilter(entry, filter));
    if (shown.length === 0) continue;
    const isCollapsed = collapsed.has(area);
    rows.push({
      type: 'group',
      area,
      count: shown.length,
      total: all.length,
      collapsed: isCollapsed,
    });
    if (isCollapsed) continue;
    for (const entry of shown) rows.push({ type: 'file', entry, key: entryKey(entry) });
  }
  return rows;
}

/** Index of the file row with this key, or -1. */
export function rowIndexOfKey(rows: readonly ChangeRow[], key: string | null): number {
  if (key === null) return -1;
  return rows.findIndex((row) => row.type === 'file' && row.key === key);
}

/** File rows only, in display order (what "next / previous file" walks). */
export function fileEntries(rows: readonly ChangeRow[]): ChangeEntry[] {
  return rows.flatMap((row) => (row.type === 'file' ? [row.entry] : []));
}

/**
 * The entry a stored selection points at: the same area and path, else the same path in another
 * area (a file that was just staged moves from "unstaged" to "staged"), else `null`.
 */
export function resolveSelection(
  grouped: GroupedStatus,
  selection: { area: ChangeArea; path: string } | null,
): ChangeEntry | null {
  if (selection === null) return null;
  const all = CHANGE_AREA_ORDER.flatMap((area) => grouped[area]);
  return (
    all.find((entry) => entry.area === selection.area && entry.path === selection.path) ??
    all.find((entry) => entry.path === selection.path) ??
    null
  );
}

/** Next focusable file row index when moving by `step` over rows (skips group headers). */
export function nextFileRow(rows: readonly ChangeRow[], from: number, step: 1 | -1): number {
  let index = from + step;
  while (index >= 0 && index < rows.length) {
    if (rows[index]?.type === 'file') return index;
    index += step;
  }
  return from;
}

/** Splits a path into directory (with trailing slash) and file name for the row label. */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/');
  return slash === -1
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

// --- Marked files (Space / Ctrl+click / Shift+arrows): stage or unstage several at once --------

export function toggleMark(marks: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(marks);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** Marks every file row between two row indexes (inclusive), whichever comes first. */
export function markRange(
  rows: readonly ChangeRow[],
  marks: ReadonlySet<string>,
  from: number,
  to: number,
): Set<string> {
  const next = new Set(marks);
  for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
    const row = rows[index];
    if (row?.type === 'file') next.add(row.key);
  }
  return next;
}

/**
 * What the marked files ask for: staged ones are unstaged, unstaged and untracked ones are staged;
 * conflicts are left alone (they need the conflict tab). Marks of files that left the list are
 * ignored, so a stale mark never reaches the server. Paths are unique.
 */
export function markedActions(
  grouped: GroupedStatus,
  marks: ReadonlySet<string>,
): { marked: number; stage: string[]; unstage: string[] } {
  const stage = new Set<string>();
  const unstage = new Set<string>();
  let marked = 0;
  for (const area of CHANGE_AREA_ORDER) {
    for (const entry of grouped[area]) {
      if (!marks.has(entryKey(entry))) continue;
      marked += 1;
      if (area === 'staged') unstage.add(entry.path);
      else if (area !== 'conflict') stage.add(entry.path);
    }
  }
  return { marked, stage: [...stage], unstage: [...unstage] };
}
