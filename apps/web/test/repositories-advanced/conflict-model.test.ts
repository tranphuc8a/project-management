import { describe, expect, it } from 'vitest';
import type { GitConflictFile, GitConflictSide } from '@dwp/contracts';
import {
  canEditManually,
  canMarkResolved,
  conflictRegions,
  findConflictMarkers,
  hasConflictMarkers,
  markLines,
  pickLabel,
  sideUnavailable,
} from '../../src/screens/repositories/advanced/conflict-model';

const CONFLICTED = [
  'line 1',
  '<<<<<<< HEAD',
  'ours',
  '=======',
  'theirs',
  '>>>>>>> feature',
  'line 7',
].join('\n');

const side = (over: Partial<GitConflictSide> = {}): GitConflictSide => ({
  exists: true,
  sha: 'abc',
  mode: '100644',
  binary: false,
  truncated: false,
  content: 'x',
  ...over,
});

function file(over: Partial<GitConflictFile> = {}): GitConflictFile {
  return {
    path: 'src/a.ts',
    code: 'UU',
    kind: 'both-modified',
    base: side(),
    ours: side(),
    theirs: side(),
    merged: {
      exists: true,
      binary: false,
      truncated: false,
      content: CONFLICTED,
      hasMarkers: true,
    },
    ...over,
  };
}

describe('conflict markers', () => {
  it('finds the three marker lines with their line numbers', () => {
    expect(findConflictMarkers(CONFLICTED).map((m) => [m.line, m.kind])).toEqual([
      [2, 'ours'],
      [4, 'separator'],
      [6, 'theirs'],
    ]);
    expect(conflictRegions(CONFLICTED)).toBe(1);
  });

  it('recognises diff3 base markers and CRLF files', () => {
    const text = '<<<<<<< a\r\nx\r\n||||||| base\r\ny\r\n=======\r\nz\r\n>>>>>>> b\r\n';
    expect(findConflictMarkers(text).map((m) => m.kind)).toEqual([
      'ours',
      'base',
      'separator',
      'theirs',
    ]);
  });

  it('ignores text that merely contains markers mid-line or with extra characters', () => {
    expect(hasConflictMarkers('a <<<<<<< b')).toBe(false);
    expect(hasConflictMarkers('==========')).toBe(false);
    expect(hasConflictMarkers('<<<<<<<<')).toBe(false);
    expect(hasConflictMarkers('clean file\n')).toBe(false);
  });

  it('tags each line with its marker and the side it belongs to', () => {
    const lines = markLines(CONFLICTED);
    expect(lines.map((l) => l.marker)).toEqual([
      null,
      'ours',
      null,
      'separator',
      null,
      'theirs',
      null,
    ]);
    expect(lines.map((l) => l.region)).toEqual([null, null, 'ours', null, 'theirs', null, null]);
  });
});

describe('canMarkResolved', () => {
  it('refuses leftover markers unless the user confirmed explicitly', () => {
    const refused = canMarkResolved(CONFLICTED, false);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.markers).toHaveLength(3);
    expect(canMarkResolved(CONFLICTED, true)).toEqual({ ok: true });
    expect(canMarkResolved('ours\ntheirs\n', false)).toEqual({ ok: true });
  });
});

describe('sides and choices', () => {
  it('explains a side that cannot be shown', () => {
    expect(sideUnavailable(side())).toBeNull();
    expect(sideUnavailable(side({ exists: false, content: null }))).toContain('xóa');
    expect(sideUnavailable(side({ binary: true, content: null }))).toContain('nhị phân');
    expect(sideUnavailable(side({ content: null }))).toContain('quá lớn');
  });

  it('only offers manual editing for readable text', () => {
    expect(canEditManually(file())).toBe(true);
    expect(
      canEditManually(
        file({
          merged: {
            exists: true,
            binary: true,
            truncated: false,
            content: null,
            hasMarkers: false,
          },
        }),
      ),
    ).toBe(false);
    expect(
      canEditManually(
        file({
          merged: { exists: true, binary: false, truncated: true, content: 'x', hasMarkers: false },
        }),
      ),
    ).toBe(false);
  });

  it('names taking a deleted side as accepting the deletion', () => {
    expect(pickLabel(file(), 'ours')).toBe('Lấy ours');
    expect(pickLabel(file({ theirs: side({ exists: false, content: null }) }), 'theirs')).toContain(
      'chấp nhận xóa',
    );
  });
});
