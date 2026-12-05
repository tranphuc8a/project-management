import type { GitConflictFile, GitConflictSide } from '@dwp/contracts';
import { labelTable, translate } from '../../../i18n';

// Pure model of the text-level conflict resolver.

export type MarkerKind = 'ours' | 'base' | 'separator' | 'theirs';

export type MarkerLine = { line: number; kind: MarkerKind; text: string };

const MARKERS: Array<{ kind: MarkerKind; pattern: RegExp }> = [
  { kind: 'ours', pattern: /^<{7}(?: .*)?$/ },
  { kind: 'base', pattern: /^\|{7}(?: .*)?$/ },
  { kind: 'separator', pattern: /^={7}$/ },
  { kind: 'theirs', pattern: /^>{7}(?: .*)?$/ },
];

/** Lines that look like `<<<<<<<`, `|||||||`, `=======` or `>>>>>>>` markers (1-based). */
export function findConflictMarkers(content: string): MarkerLine[] {
  const found: MarkerLine[] = [];
  content.split('\n').forEach((raw, index) => {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    for (const { kind, pattern } of MARKERS) {
      if (pattern.test(text)) {
        found.push({ line: index + 1, kind, text });
        break;
      }
    }
  });
  return found;
}

export function hasConflictMarkers(content: string): boolean {
  return findConflictMarkers(content).length > 0;
}

/** Number of `<<<<<<<` regions still open in the text. */
export function conflictRegions(content: string): number {
  return findConflictMarkers(content).filter((marker) => marker.kind === 'ours').length;
}

export type MarkedLine = {
  no: number;
  text: string;
  marker: MarkerKind | null;
  region: MarkerKind | null;
};

/**
 * Splits text into lines tagged with the marker they are and the region (ours/theirs side) they sit
 * in, so the editor mirror can paint the markers and both sides without relying on colour alone.
 */
export function markLines(content: string): MarkedLine[] {
  const markers = new Map(findConflictMarkers(content).map((marker) => [marker.line, marker.kind]));
  let region: MarkerKind | null = null;
  return content.split('\n').map((text, index) => {
    const marker = markers.get(index + 1) ?? null;
    if (marker === 'ours') region = 'ours';
    else if (marker === 'base') region = 'base';
    else if (marker === 'separator') region = 'theirs';
    const line: MarkedLine = { no: index + 1, text, marker, region: marker ? null : region };
    if (marker === 'theirs') region = null;
    return line;
  });
}

export const markerText: Record<MarkerKind, string> = labelTable({
  ours: 'adv.marker.ours',
  base: 'adv.marker.base',
  separator: 'adv.marker.separator',
  theirs: 'adv.marker.theirs',
});

// --- Choosing a resolution ---------------------------------------------------------------------

export type SideKey = 'base' | 'ours' | 'theirs';

export function side(file: GitConflictFile, key: SideKey): GitConflictSide {
  return file[key];
}

/** A side that cannot be shown as text: missing, binary or too large. */
export function sideUnavailable(sideData: GitConflictSide): string | null {
  if (!sideData.exists) return translate('adv.side.missing');
  if (sideData.binary) return translate('adv.side.binary');
  if (sideData.content === null) return translate('adv.side.tooLarge');
  return null;
}

/** Binary or oversized files can only take ours/theirs; manual editing needs readable text. */
export function canEditManually(file: GitConflictFile): boolean {
  return !file.merged.binary && file.merged.content !== null && !file.merged.truncated;
}

export function pickLabel(file: GitConflictFile, key: 'ours' | 'theirs'): string {
  const base = translate(key === 'ours' ? 'adv.pick.ours' : 'adv.pick.theirs');
  return file[key].exists ? base : translate('adv.pick.acceptDelete', { label: base });
}

export type MarkResult = { ok: true } | { ok: false; reason: 'markers'; markers: MarkerLine[] };

/**
 * May the user save this text as "resolved"? Leftover markers are refused unless the user
 * explicitly confirmed keeping them (the server checks `CONFLICT_MARKERS_REMAIN` as well).
 */
export function canMarkResolved(content: string, confirmedMarkers: boolean): MarkResult {
  const markers = findConflictMarkers(content);
  if (markers.length > 0 && !confirmedMarkers) return { ok: false, reason: 'markers', markers };
  return { ok: true };
}
