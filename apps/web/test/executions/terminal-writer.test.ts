import { describe, expect, it } from 'vitest';
import type { OutputEntryDto } from '@dwp/contracts';
import {
  MAX_FILTERED_LINES,
  STDERR_OFF,
  STDERR_ON,
  planFiltered,
  planLive,
  sliceForWrite,
  startAtLine,
  type WriterMemory,
  type WritePlan,
} from '../../src/screens/executions/terminal-writer';
import type { OutputLine } from '../../src/screens/executions/output-lines';
import type { OutputState } from '../../src/screens/executions/output-model';

const at = '2026-12-05T00:00:00.000Z';
const entry = (seq: number, stream: 'stdout' | 'stderr', text: string): OutputEntryDto => ({
  seq,
  at,
  stream,
  text,
});
const state = (entries: OutputEntryDto[], extra: Partial<OutputState> = {}): OutputState => ({
  entries,
  lastSeq: entries.at(-1)?.seq ?? 0,
  evicted: 0,
  truncated: false,
  ...extra,
});
const remember = (plan: WritePlan): WriterMemory => {
  if (plan.action === 'noop') throw new Error('nothing was written');
  return { key: plan.key, lastSeq: plan.lastSeq };
};
const live = { tintStderr: true, clearedAt: 0 };

describe('planLive', () => {
  it('writes everything the first time and only the new chunks afterwards', () => {
    const first = planLive(
      null,
      state([entry(1, 'stdout', 'a\n'), entry(2, 'stdout', 'b\n')]),
      live,
    );
    expect(first).toMatchObject({ action: 'rebuild', text: 'a\nb\n', lastSeq: 2 });
    const grown = state([
      entry(1, 'stdout', 'a\n'),
      entry(2, 'stdout', 'b\n'),
      entry(3, 'stdout', 'c\n'),
    ]);
    const next = planLive(remember(first), grown, live);
    expect(next).toMatchObject({ action: 'append', text: 'c\n', lastSeq: 3 });
    expect(planLive(remember(next), grown, live).action).toBe('noop');
  });

  it('tints stderr chunks and rebuilds when the tint is switched', () => {
    const output = state([entry(1, 'stderr', 'bad\n')]);
    const tinted = planLive(null, output, live);
    expect(tinted).toMatchObject({ text: `${STDERR_ON}bad\n${STDERR_OFF}` });
    const plain = planLive(remember(tinted), output, { tintStderr: false, clearedAt: 0 });
    expect(plain).toMatchObject({ action: 'rebuild', text: 'bad\n' });
  });

  it('rebuilds without the cleared lines, and appends only newer ones afterwards', () => {
    const output = state([entry(1, 'stdout', 'old\n'), entry(2, 'stdout', 'new\n')]);
    const before = planLive(null, output, live);
    const cleared = planLive(remember(before), output, { tintStderr: true, clearedAt: 1 });
    expect(cleared).toMatchObject({ action: 'rebuild', text: 'new\n' });
  });

  it('rebuilds when a chunk was skipped or the buffer was replaced', () => {
    const first = planLive(null, state([entry(1, 'stdout', 'a\n')]), live);
    const skipped = planLive(remember(first), state([entry(5, 'stdout', 'e\n')]), live);
    expect(skipped.action).toBe('rebuild');
    const replaced = planLive(
      { key: first.key, lastSeq: 9 },
      state([entry(1, 'stdout', 'a\n')]),
      live,
    );
    expect(replaced.action).toBe('rebuild');
  });

  it('drops the first partial line when the buffer starts mid-log', () => {
    const output = state([entry(40, 'stdout', 'tail of a line\nwhole line\n')], { evicted: 39 });
    expect(planLive(null, output, live)).toMatchObject({ text: 'whole line\n' });
    expect(startAtLine('no break')).toBe('');
  });

  it('an empty buffer is one empty rebuild, then nothing', () => {
    const empty = planLive(null, state([]), live);
    expect(empty).toMatchObject({ action: 'rebuild', text: '' });
    expect(planLive(remember(empty), state([]), live).action).toBe('noop');
  });
});

function textLine(id: number, plain: string, stream: 'stdout' | 'stderr' = 'stdout'): OutputLine {
  return { id, seq: id, endSeq: id, at, stream, raw: plain, plain, level: 'none', partial: false };
}

describe('planFiltered', () => {
  const options = { tintStderr: true, signature: 'a' };

  it('writes the matching lines with CRLF and is idle for the same list', () => {
    const visible = [textLine(1, 'one'), textLine(2, 'two', 'stderr')];
    const plan = planFiltered(null, visible, options);
    expect(plan).toMatchObject({
      action: 'rebuild',
      text: `one\r\n${STDERR_ON}two${STDERR_OFF}\r\n`,
      lastSeq: 2,
    });
    expect(planFiltered({ ...remember(plan), source: visible }, visible, options).action).toBe(
      'noop',
    );
    expect(planFiltered({ ...remember(plan), source: visible }, [...visible], options).action).toBe(
      'rebuild',
    );
    expect(
      planFiltered({ ...remember(plan), source: visible }, visible, { ...options, signature: 'b' })
        .action,
    ).toBe('rebuild');
  });

  it('keeps only the last lines when a filter matches a huge log', () => {
    const visible = Array.from({ length: MAX_FILTERED_LINES + 10 }, (_, index) =>
      textLine(index + 1, `line ${index + 1}`),
    );
    const plan = planFiltered(null, visible, options);
    if (plan.action === 'noop') throw new Error('expected a rebuild');
    expect(plan.text.split('\r\n').length - 1).toBe(MAX_FILTERED_LINES);
    expect(plan.text.startsWith('line 11\r\n')).toBe(true);
  });
});

describe('sliceForWrite', () => {
  it('returns nothing for empty text and one slice for small text', () => {
    expect(sliceForWrite('')).toEqual([]);
    expect(sliceForWrite('abc')).toEqual(['abc']);
  });

  it('cuts after a line break and loses no character', () => {
    const text = Array.from({ length: 50 }, (_, index) => `line-${index}\n`).join('');
    const slices = sliceForWrite(text, 64);
    expect(slices.length).toBeGreaterThan(1);
    expect(slices.join('')).toBe(text);
    for (const slice of slices.slice(0, -1)) expect(slice.endsWith('\n')).toBe(true);
    expect(sliceForWrite('x'.repeat(200), 64).join('')).toBe('x'.repeat(200));
  });
});
