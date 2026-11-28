import type { FirstErrorLocationDto } from '@dwp/contracts';
import type { OutputChannelFilter, OutputState } from './output-model';

// Jumping to one output line (SC-004: from an alert to the first error line in two actions).
// `?seq=N` on /executions/:id marks line N; the helpers are kept apart from the viewer for tests.

/** Reads `?seq=` as a positive integer; anything else means "no focus". */
export function parseFocusSeq(search: string): number | null {
  const raw = new URLSearchParams(search).get('seq');
  if (raw === null || !/^\d{1,12}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function executionBasePath(executionId: string): string {
  return `/executions/${encodeURIComponent(executionId)}`;
}

/** Link to an execution; with a known first error it opens straight on that output line. */
export function executionErrorPath(
  executionId: string,
  firstError: Pick<FirstErrorLocationDto, 'seq'> | null | undefined,
): string {
  const base = executionBasePath(executionId);
  return firstError && firstError.seq > 0 ? `${base}?seq=${firstError.seq}` : base;
}

export type FocusState =
  /** Nothing to focus. */
  | { kind: 'none' }
  /** The line is in the buffer; `rowsFromEnd` rows from the end must be rendered to show it. */
  | { kind: 'found'; rowsFromEnd: number }
  /** The line is not (or no longer) in the in-memory buffer. */
  | { kind: 'missing' };

/** Where `seq` sits in the buffered output for the given channel filter. */
export function locateFocus(
  output: OutputState,
  filter: OutputChannelFilter,
  focusSeq: number | null | undefined,
): FocusState {
  if (focusSeq === null || focusSeq === undefined) return { kind: 'none' };
  const rows =
    filter === 'all' ? output.entries : output.entries.filter((entry) => entry.stream === filter);
  const index = rows.findIndex((entry) => entry.seq === focusSeq);
  return index === -1 ? { kind: 'missing' } : { kind: 'found', rowsFromEnd: rows.length - index };
}

/** Render window big enough to include the focused line, never smaller than the default. */
export function renderLimitFor(baseLimit: number, focus: FocusState): number {
  return focus.kind === 'found' ? Math.max(baseLimit, focus.rowsFromEnd) : baseLimit;
}

/**
 * The note to show when a focused line cannot be displayed. Nothing is claimed while output is
 * still loading; a rotated/evicted line is explained instead of silently ignored.
 */
export function describeMissingFocus(
  focusSeq: number,
  output: OutputState,
  loading: boolean,
): string | null {
  if (loading) return null;
  if (output.entries.length === 0) return null;
  if (focusSeq > output.lastSeq) return null;
  const first = output.entries[0]?.seq ?? 0;
  if (focusSeq < first || output.truncated || output.evicted > 0) {
    return `Dòng #${focusSeq} không còn trong output đang giữ (đã bị xoay vòng hoặc loại khỏi bộ đệm). Tải log đầy đủ để xem.`;
  }
  return `Không tìm thấy dòng #${focusSeq} trong output của execution này.`;
}
