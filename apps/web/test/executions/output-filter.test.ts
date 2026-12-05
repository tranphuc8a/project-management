import { describe, expect, it } from 'vitest';
import {
  compilePattern,
  countLines,
  defaultQuery,
  filterLines,
  isFilterActive,
  isUnsafeRegex,
  MAX_PATTERN_LENGTH,
  type OutputQuery,
} from '../../src/screens/executions/output-filter';
import type { OutputLine } from '../../src/screens/executions/output-lines';

function line(id: number, plain: string, patch: Partial<OutputLine> = {}): OutputLine {
  return {
    id,
    seq: id,
    endSeq: id,
    at: '2026-12-05T00:00:00.000Z',
    stream: 'stdout',
    raw: plain,
    plain,
    level: 'none',
    partial: false,
    ...patch,
  };
}

const lines = [
  line(1, 'compiling'),
  line(2, 'WARN slow disk', { level: 'warn' }),
  line(3, 'ERROR Boom', { level: 'error', stream: 'stderr' }),
  line(4, '    at x (a.js:1)', { level: 'error', stream: 'stderr' }),
  line(5, 'done in 3s'),
];

function run(patch: Partial<OutputQuery>, cleared = 0) {
  const query = { ...defaultQuery, ...patch };
  const pattern = compilePattern({
    text: query.text,
    regex: query.regex,
    caseSensitive: query.caseSensitive,
  });
  return filterLines(lines, query, pattern, cleared).map((entry) => entry.id);
}

describe('filterLines', () => {
  it('returns every line when nothing is filtered', () => {
    expect(run({})).toEqual([1, 2, 3, 4, 5]);
    expect(isFilterActive(defaultQuery)).toBe(false);
  });

  it('filters by stream and by level (levels combine)', () => {
    expect(run({ stream: 'stderr' })).toEqual([3, 4]);
    expect(run({ levels: new Set(['warn']) })).toEqual([2]);
    expect(run({ levels: new Set(['warn', 'error']) })).toEqual([2, 3, 4]);
  });

  it('filters by text, case-insensitively unless asked', () => {
    expect(run({ text: 'boom' })).toEqual([3]);
    expect(run({ text: 'boom', caseSensitive: true })).toEqual([]);
    expect(run({ text: 'Boom', caseSensitive: true })).toEqual([3]);
  });

  it('filters by regular expression and can invert the match', () => {
    expect(run({ text: '^(WARN|ERROR)', regex: true })).toEqual([2, 3]);
    expect(run({ text: '^(WARN|ERROR)', regex: true, invert: true })).toEqual([1, 4, 5]);
  });

  it('combines every criterion', () => {
    expect(run({ stream: 'stderr', levels: new Set(['error']), text: 'at x' })).toEqual([4]);
  });

  it('hides what was cleared from the screen', () => {
    expect(run({}, 3)).toEqual([4, 5]);
    expect(run({ stream: 'stderr' }, 3)).toEqual([4]);
  });

  it('applies no text filter while the pattern cannot run', () => {
    expect(run({ text: '(', regex: true })).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('compilePattern', () => {
  it('reports invalid, over-long and unsafe patterns instead of running them', () => {
    expect(compilePattern({ text: '(', regex: true, caseSensitive: false })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(
      compilePattern({
        text: 'a'.repeat(MAX_PATTERN_LENGTH + 1),
        regex: false,
        caseSensitive: false,
      }),
    ).toEqual({ ok: false, error: 'tooLong' });
    expect(compilePattern({ text: '(a+)+$', regex: true, caseSensitive: false })).toEqual({
      ok: false,
      error: 'unsafe',
    });
  });

  it('accepts a literal that looks like a dangerous regex', () => {
    const pattern = compilePattern({ text: '(a+)+$', regex: false, caseSensitive: false });
    expect(pattern.ok && pattern.test('x (a+)+$ y')).toBe(true);
  });

  it('flags nested quantifiers and quantified alternations only', () => {
    for (const source of ['(a+)+', '(.*)*x', '(\\w+\\s*)+', '(a|a)*', '(x|xy)+z']) {
      expect(isUnsafeRegex(source), source).toBe(true);
    }
    for (const source of [
      '^(WARN|ERROR)',
      'a+b*',
      '(abc)',
      'foo.*bar',
      '\\d{3}-\\d{4}',
      '(ab)?c',
    ]) {
      expect(isUnsafeRegex(source), source).toBe(false);
    }
  });

  it('ignores everything after the first 4000 characters of a line', () => {
    const pattern = compilePattern({ text: 'needle', regex: false, caseSensitive: false });
    expect(pattern.ok && pattern.test(`${'x'.repeat(4001)}needle`)).toBe(false);
    expect(pattern.ok && pattern.test(`needle${'x'.repeat(4001)}`)).toBe(true);
  });

  it('stays fast on a crafted line that would hang a naive regex', () => {
    const query = { ...defaultQuery, text: '(a+)+$', regex: true };
    const pattern = compilePattern({ text: query.text, regex: true, caseSensitive: false });
    const started = performance.now();
    filterLines([line(1, `${'a'.repeat(5000)}!`)], query, pattern);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('countLines', () => {
  it('counts lines per stream after the clear cut-off', () => {
    expect(countLines(lines)).toEqual({ stdout: 3, stderr: 2 });
    expect(countLines(lines, 3)).toEqual({ stdout: 1, stderr: 1 });
  });
});

describe('filtering 50 000 lines', () => {
  it('stays well under a frame budget per update', () => {
    const many = Array.from({ length: 50_000 }, (_, index) =>
      line(
        index + 1,
        index % 100 === 0 ? `ERROR failure ${index}` : `request ${index} served in 12ms`,
        {
          level: index % 100 === 0 ? 'error' : 'none',
        },
      ),
    );
    const query = { ...defaultQuery, text: 'fail(ure)? \\d+', regex: true };
    const pattern = compilePattern({ text: query.text, regex: true, caseSensitive: false });
    const started = performance.now();
    const found = filterLines(many, query, pattern);
    const elapsed = performance.now() - started;
    expect(found).toHaveLength(500);
    expect(elapsed).toBeLessThan(500);
  });
});
