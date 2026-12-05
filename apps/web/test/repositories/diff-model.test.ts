import { describe, expect, it } from 'vitest';
import {
  diffMaxColumns,
  hunkIndexes,
  lineColumns,
  splitHunkIndexes,
  splitMaxColumns,
  stepHunk,
  toSplitRows,
} from '../../src/screens/repositories/diff-model';
import { parseUnifiedDiff } from '../../src/screens/repositories/git-model';

const patch = [
  'diff --git a/a.ts b/a.ts',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1,2 +1,2 @@ fn',
  ' keep',
  '-old',
  '+\tnew value',
  '@@ -10,1 +10,1 @@',
  '-x',
  '+y',
  '',
].join('\n');

describe('diff model', () => {
  const file = parseUnifiedDiff(patch)[0]!;

  it('counts a tab as four columns', () => {
    expect(lineColumns('ab')).toBe(2);
    expect(lineColumns('\tab')).toBe(6);
  });

  it('widest line sets the horizontal scroll width', () => {
    expect(diffMaxColumns(file.lines)).toBe(
      Math.max(...file.lines.map((line) => lineColumns(line.text))),
    );
    expect(diffMaxColumns([])).toBe(0);
  });

  it('finds hunk headers and steps between them from the top row', () => {
    const hunks = hunkIndexes(file.lines);
    expect(hunks).toHaveLength(2);
    const [first, second] = hunks as [number, number];
    expect(stepHunk(hunks, first, 1)).toBe(second);
    expect(stepHunk(hunks, second, 1)).toBeNull();
    expect(stepHunk(hunks, second, -1)).toBe(first);
    expect(stepHunk(hunks, first, -1)).toBeNull();
    expect(stepHunk(hunks, first + 1, -1)).toBe(first);
  });

  describe('side by side', () => {
    it('pairs a removed line with the added one next to it and keeps context on both sides', () => {
      const rows = toSplitRows(file.lines);
      expect(rows[0]).toMatchObject({ type: 'meta' });
      expect(rows[1]).toMatchObject({
        type: 'pair',
        left: { kind: 'context', no: 1, text: 'keep' },
        right: { kind: 'context', no: 1, text: 'keep' },
      });
      expect(rows[2]).toMatchObject({
        left: { kind: 'del', no: 2, text: 'old' },
        right: { kind: 'add', no: 2, text: '\tnew value' },
      });
      expect(splitHunkIndexes(rows)).toEqual([0, 3]);
      expect(rows).toHaveLength(5);
    });

    it('leaves the short side empty when the runs differ in length', () => {
      const lines = parseUnifiedDiff(
        [
          'diff --git a/f b/f',
          '--- a/f',
          '+++ b/f',
          '@@ -1,1 +1,3 @@',
          '-a',
          '+b',
          '+c',
          '+d',
          '',
        ].join('\n'),
      )[0]!.lines;
      const rows = toSplitRows(lines).filter((row) => row.type === 'pair');
      expect(rows).toHaveLength(3);
      expect(rows[1]).toMatchObject({ left: null, right: { kind: 'add', text: 'c' } });
      expect(rows[2]).toMatchObject({ left: null, right: { kind: 'add', text: 'd' } });
    });

    it('shows a new file with an empty old side on every row', () => {
      const lines = parseUnifiedDiff(
        [
          'diff --git a/n b/n',
          'new file mode 100644',
          '--- /dev/null',
          '+++ b/n',
          '@@ -0,0 +1,2 @@',
          '+first',
          '+second',
          '',
        ].join('\n'),
      )[0]!.lines;
      const rows = toSplitRows(lines);
      expect(rows).toHaveLength(3);
      expect(rows.filter((row) => row.type === 'pair')).toEqual([
        { type: 'pair', left: null, right: { kind: 'add', no: 1, text: 'first' } },
        { type: 'pair', left: null, right: { kind: 'add', no: 2, text: 'second' } },
      ]);
    });

    it('is as wide as its widest half', () => {
      expect(splitMaxColumns(toSplitRows(file.lines))).toBe(lineColumns('\tnew value'));
      expect(splitMaxColumns([])).toBe(0);
    });
  });
});
