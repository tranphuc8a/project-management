import { describe, expect, it } from 'vitest';
import {
  diffMaxColumns,
  hunkIndexes,
  lineColumns,
  stepHunk,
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
});
