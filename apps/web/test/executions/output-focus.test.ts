import { describe, expect, it } from 'vitest';
import {
  describeMissingFocus,
  executionErrorPath,
  locateFocus,
  parseFocusSeq,
  renderLimitFor,
} from '../../src/screens/executions/output-focus';
import {
  emptyOutput,
  mergeOutput,
  type OutputState,
} from '../../src/screens/executions/output-model';

const entry = (seq: number, stream: 'stdout' | 'stderr' = 'stdout') => ({
  seq,
  at: '2026-01-01T00:00:00.000Z',
  stream,
  text: `line ${seq}\n`,
});

function outputOf(seqs: number[], extra: Partial<OutputState> = {}): OutputState {
  const merged = mergeOutput(
    emptyOutput,
    seqs.map((seq) => entry(seq, seq % 2 === 0 ? 'stderr' : 'stdout')),
    { source: 'rest' },
  ).state;
  return { ...merged, ...extra };
}

describe('parseFocusSeq', () => {
  it('reads a positive integer and ignores everything else', () => {
    expect(parseFocusSeq('?seq=7')).toBe(7);
    expect(parseFocusSeq('seq=12&x=1')).toBe(12);
    expect(parseFocusSeq('')).toBeNull();
    expect(parseFocusSeq('?seq=0')).toBeNull();
    expect(parseFocusSeq('?seq=-3')).toBeNull();
    expect(parseFocusSeq('?seq=1.5')).toBeNull();
    expect(parseFocusSeq('?seq=abc')).toBeNull();
    expect(parseFocusSeq('?seq=99999999999999999999')).toBeNull();
  });
});

describe('executionErrorPath', () => {
  it('opens on the first error line when it is known', () => {
    expect(executionErrorPath('exec 1', { seq: 7 })).toBe('/executions/exec%201?seq=7');
  });

  it('falls back to the plain execution without a usable line', () => {
    expect(executionErrorPath('e1', null)).toBe('/executions/e1');
    expect(executionErrorPath('e1', undefined)).toBe('/executions/e1');
    expect(executionErrorPath('e1', { seq: 0 })).toBe('/executions/e1');
  });
});

describe('locateFocus / renderLimitFor', () => {
  it('finds the line and how many rows from the end must render', () => {
    const output = outputOf([1, 2, 3, 4, 5]);
    expect(locateFocus(output, 'all', 2)).toEqual({ kind: 'found', rowsFromEnd: 4 });
    expect(locateFocus(output, 'all', null)).toEqual({ kind: 'none' });
    expect(locateFocus(output, 'all', 99)).toEqual({ kind: 'missing' });
  });

  it('respects the channel filter', () => {
    const output = outputOf([1, 2, 3, 4]);
    // stderr rows are 2 and 4; line 3 is stdout so it is hidden when filtering stderr
    expect(locateFocus(output, 'stderr', 3)).toEqual({ kind: 'missing' });
    expect(locateFocus(output, 'stderr', 2)).toEqual({ kind: 'found', rowsFromEnd: 2 });
  });

  it('widens the render window only when the line would fall outside it', () => {
    expect(renderLimitFor(2000, { kind: 'found', rowsFromEnd: 2500 })).toBe(2500);
    expect(renderLimitFor(2000, { kind: 'found', rowsFromEnd: 10 })).toBe(2000);
    expect(renderLimitFor(2000, { kind: 'missing' })).toBe(2000);
    expect(renderLimitFor(2000, { kind: 'none' })).toBe(2000);
  });
});

describe('describeMissingFocus', () => {
  it('says nothing while loading or before the line could exist', () => {
    expect(describeMissingFocus(5, outputOf([1, 2]), true)).toBeNull();
    expect(describeMissingFocus(5, emptyOutput, false)).toBeNull();
    expect(describeMissingFocus(50, outputOf([1, 2, 3]), false)).toBeNull();
  });

  it('explains a rotated or evicted line instead of ignoring it', () => {
    const rotated = describeMissingFocus(2, outputOf([10, 11, 12]), false);
    expect(rotated).toContain('#2');
    expect(rotated).toContain('xoay vòng');
    const gap = describeMissingFocus(2, outputOf([1, 3]), false);
    expect(gap).toContain('Không tìm thấy dòng #2');
  });
});
