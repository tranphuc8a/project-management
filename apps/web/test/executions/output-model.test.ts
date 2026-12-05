import { describe, expect, it } from 'vitest';
import type { OutputEntryDto } from '@dwp/contracts';
import {
  emptyOutput,
  entryText,
  mergeOutput,
  viewOutput,
  type OutputState,
} from '../../src/screens/executions/output-model';

function entry(seq: number, stream: 'stdout' | 'stderr' = 'stdout', text = `line ${seq}\n`) {
  return { seq, at: '2026-11-27T00:00:00.000Z', stream, text } satisfies OutputEntryDto;
}

function range(from: number, to: number, stream: 'stdout' | 'stderr' = 'stdout') {
  return Array.from({ length: to - from + 1 }, (_, index) => entry(from + index, stream));
}

describe('mergeOutput', () => {
  it('appends contiguous live batches and tracks the cursor', () => {
    const first = mergeOutput(emptyOutput, range(1, 3), { source: 'ws' });
    expect(first.gap).toBe(false);
    expect(first.state.lastSeq).toBe(3);
    const second = mergeOutput(first.state, range(4, 5), { source: 'ws' });
    expect(second.state.entries.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(second.added).toBe(2);
  });

  it('drops duplicates and replays without changing state identity', () => {
    const base = mergeOutput(emptyOutput, range(1, 3), { source: 'rest' }).state;
    const replay = mergeOutput(base, range(2, 3), { source: 'ws' });
    expect(replay.state).toBe(base);
    expect(replay.added).toBe(0);
    expect(replay.gap).toBe(false);
  });

  it('sorts an out-of-order batch before merging', () => {
    const result = mergeOutput(emptyOutput, [entry(3), entry(1), entry(2), entry(2)], {
      source: 'ws',
    });
    expect(result.state.entries.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('rejects a live batch that skips seqs and asks for a REST catch-up', () => {
    const base = mergeOutput(emptyOutput, range(1, 3), { source: 'rest' }).state;
    const gap = mergeOutput(base, range(6, 7), { source: 'ws' });
    expect(gap.gap).toBe(true);
    expect(gap.state).toBe(base);
    expect(gap.state.lastSeq).toBe(3);
  });

  it('treats a live batch that does not start at seq 1 on an empty buffer as a gap', () => {
    expect(mergeOutput(emptyOutput, range(40, 41), { source: 'ws' }).gap).toBe(true);
  });

  it('accepts REST pages even when seqs were rotated away, and remembers truncation', () => {
    const result = mergeOutput(emptyOutput, range(120, 122), { source: 'rest', truncated: true });
    expect(result.gap).toBe(false);
    expect(result.state.truncated).toBe(true);
    // Truncation is sticky.
    expect(mergeOutput(result.state, [], { source: 'rest' }).state.truncated).toBe(true);
  });

  it('catches up after a gap: the REST pass fills what the live batch skipped', () => {
    let state: OutputState = mergeOutput(emptyOutput, range(1, 2), { source: 'ws' }).state;
    expect(mergeOutput(state, range(5, 5), { source: 'ws' }).gap).toBe(true);
    state = mergeOutput(state, range(3, 5), { source: 'rest' }).state;
    expect(state.entries.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(mergeOutput(state, range(6, 6), { source: 'ws' }).gap).toBe(false);
  });

  it('bounds the buffer and counts evicted entries', () => {
    const result = mergeOutput(emptyOutput, range(1, 10), { source: 'rest', bufferLimit: 4 });
    expect(result.state.entries.map((e) => e.seq)).toEqual([7, 8, 9, 10]);
    expect(result.state.evicted).toBe(6);
    expect(result.state.lastSeq).toBe(10);
    const more = mergeOutput(result.state, range(11, 12), { source: 'ws', bufferLimit: 4 });
    expect(more.state.evicted).toBe(8);
    expect(more.state.entries).toHaveLength(4);
  });
});

describe('viewOutput', () => {
  const state = mergeOutput(
    emptyOutput,
    [entry(1, 'stdout'), entry(2, 'stderr'), entry(3, 'stdout'), entry(4, 'stderr')],
    { source: 'rest' },
  ).state;

  it('keeps channel identity and counts per stream', () => {
    const all = viewOutput(state, 'all');
    expect(all.counts).toEqual({ stdout: 2, stderr: 2 });
    expect(all.rows.map((row) => row.stream)).toEqual(['stdout', 'stderr', 'stdout', 'stderr']);
    expect(viewOutput(state, 'stderr').rows.map((row) => row.seq)).toEqual([2, 4]);
  });

  it('renders only the last rows and reports what is hidden', () => {
    const big = mergeOutput(emptyOutput, range(1, 50), { source: 'rest' }).state;
    const view = viewOutput(big, 'all', 10);
    expect(view.rows).toHaveLength(10);
    expect(view.rows[0]?.seq).toBe(41);
    expect(view.hidden).toBe(40);
  });

  it('adds evicted entries to the hidden count only when unfiltered', () => {
    const evicted = mergeOutput(emptyOutput, range(1, 10), {
      source: 'rest',
      bufferLimit: 5,
    }).state;
    expect(viewOutput(evicted, 'all', 100).hidden).toBe(5);
    expect(viewOutput(evicted, 'stdout', 100).hidden).toBe(0);
    expect(viewOutput(evicted, 'stdout', 100).evicted).toBe(5);
  });

  it('strips a single trailing newline from an entry', () => {
    expect(entryText(entry(1, 'stdout', 'hello\r\n'))).toBe('hello');
    expect(entryText(entry(1, 'stdout', 'a\n\nb'))).toBe('a\n\nb');
  });
});
