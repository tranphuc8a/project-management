import { describe, expect, it } from 'vitest';
import {
  findMatches,
  MAX_MATCHES,
  segmentLine,
  stepMatch,
} from '../../src/screens/executions/output-search';
import type { OutputLine } from '../../src/screens/executions/output-lines';

function line(id: number, plain: string): OutputLine {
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
  };
}

describe('findMatches', () => {
  const lines = [line(1, 'Error: boom, error again'), line(2, 'fine'), line(3, 'ERROR!')];

  it('finds every literal occurrence in reading order, ignoring case by default', () => {
    const { matches, error } = findMatches(lines, {
      text: 'error',
      regex: false,
      caseSensitive: false,
    });
    expect(error).toBeNull();
    expect(matches).toEqual([
      { lineId: 1, start: 0, end: 5 },
      { lineId: 1, start: 13, end: 18 },
      { lineId: 3, start: 0, end: 5 },
    ]);
  });

  it('can match case and use a regular expression', () => {
    expect(
      findMatches(lines, { text: 'error', regex: false, caseSensitive: true }).matches,
    ).toHaveLength(1);
    expect(
      findMatches(lines, { text: 'e\\w+r', regex: true, caseSensitive: false }).matches,
    ).toHaveLength(3);
  });

  it('never loops on a pattern that matches the empty string', () => {
    const { matches } = findMatches([line(1, 'abc')], {
      text: 'x*',
      regex: true,
      caseSensitive: false,
    });
    expect(matches).toEqual([]);
  });

  it('reports a pattern that cannot run and finds nothing', () => {
    expect(findMatches(lines, { text: '(', regex: true, caseSensitive: false })).toEqual({
      matches: [],
      error: 'invalid',
    });
    expect(findMatches(lines, { text: '', regex: false, caseSensitive: false }).matches).toEqual(
      [],
    );
  });

  it('stops collecting at the cap', () => {
    const many = Array.from({ length: MAX_MATCHES + 50 }, (_, index) => line(index + 1, 'hit'));
    expect(
      findMatches(many, { text: 'hit', regex: false, caseSensitive: false }).matches,
    ).toHaveLength(MAX_MATCHES);
  });
});

describe('stepMatch', () => {
  it('wraps around in both directions and copes with no matches', () => {
    expect(stepMatch(0, 3, 1)).toBe(1);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});

describe('segmentLine', () => {
  it('returns the text whole when there is nothing to mark', () => {
    expect(segmentLine('plain')).toEqual([{ text: 'plain' }]);
  });

  it('cuts at the boundaries of marks and links, keeping every character once', () => {
    const text = 'see http://localhost:3000/x now';
    const segments = segmentLine(
      text,
      [{ start: 4, end: 11, current: true }],
      [{ start: 4, end: 27, href: 'http://localhost:3000/x' }],
    );
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(segments).toEqual([
      { text: 'see ' },
      { text: 'http://', mark: 'current', href: 'http://localhost:3000/x' },
      { text: 'localhost:3000/x', href: 'http://localhost:3000/x' },
      { text: ' now' },
    ]);
  });
});
