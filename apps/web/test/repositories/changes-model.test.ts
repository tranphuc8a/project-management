import { describe, expect, it } from 'vitest';
import type { GitStatus } from '@dwp/contracts';
import {
  buildChangeRows,
  fileEntries,
  markRange,
  markedActions,
  matchesFilter,
  nextFileRow,
  resolveSelection,
  rowIndexOfKey,
  splitPath,
  toggleMark,
} from '../../src/screens/repositories/changes-model';
import { groupStatus } from '../../src/screens/repositories/git-model';

function status(partial: Partial<GitStatus>): GitStatus {
  return {
    branch: {
      name: 'main',
      oid: 'a'.repeat(40),
      upstream: null,
      ahead: 0,
      behind: 0,
      detached: false,
    },
    staged: [],
    unstaged: [],
    untracked: [],
    conflicts: [],
    clean: false,
    ...partial,
  } as GitStatus;
}

const grouped = groupStatus(
  status({
    staged: [{ path: 'README.md', kind: 'modified' }],
    unstaged: [
      { path: 'src/app.ts', kind: 'modified' },
      { path: 'src/old.ts', kind: 'deleted' },
    ],
    untracked: ['notes.txt'],
    conflicts: [{ path: 'src/clash.ts', code: 'UU' }],
  }),
);

describe('buildChangeRows', () => {
  it('lists a header per non-empty area, then its files, in area order', () => {
    const rows = buildChangeRows(grouped);
    expect(rows.map((row) => (row.type === 'group' ? `#${row.area}` : row.key))).toEqual([
      '#conflict',
      'conflict:src/clash.ts',
      '#staged',
      'staged:README.md',
      '#unstaged',
      'unstaged:src/app.ts',
      'unstaged:src/old.ts',
      '#untracked',
      'untracked:notes.txt',
    ]);
  });

  it('a collapsed group keeps its header and drops its files', () => {
    const rows = buildChangeRows(grouped, { collapsed: new Set(['unstaged']) });
    expect(rows.filter((row) => row.type === 'file')).toHaveLength(3);
    expect(rows.find((row) => row.type === 'group' && row.area === 'unstaged')).toMatchObject({
      collapsed: true,
      count: 2,
    });
  });

  it('the filter keeps matching files and hides groups left empty', () => {
    const rows = buildChangeRows(grouped, { filter: 'APP' });
    expect(rows.map((row) => (row.type === 'group' ? `#${row.area}` : row.key))).toEqual([
      '#unstaged',
      'unstaged:src/app.ts',
    ]);
    expect(rows[0]).toMatchObject({ count: 1, total: 2 });
  });

  it('3,000 files stay one flat array (the list windows it)', () => {
    const many = groupStatus(
      status({
        unstaged: Array.from({ length: 3000 }, (_, i) => ({ path: `f/${i}.ts`, kind: 'modified' })),
      }),
    );
    expect(buildChangeRows(many)).toHaveLength(3001);
  });
});

describe('selection helpers', () => {
  it('finds a row index by key and walks over group headers', () => {
    const rows = buildChangeRows(grouped);
    expect(rowIndexOfKey(rows, 'staged:README.md')).toBe(3);
    expect(rowIndexOfKey(rows, null)).toBe(-1);
    expect(nextFileRow(rows, 1, 1)).toBe(3); // over the "staged" header
    expect(nextFileRow(rows, 3, -1)).toBe(1);
    expect(nextFileRow(rows, 1, -1)).toBe(1); // nothing above
    expect(fileEntries(rows)).toHaveLength(5);
  });

  it('a staged file keeps its selection by moving to the other area', () => {
    const before = resolveSelection(grouped, { area: 'unstaged', path: 'src/app.ts' });
    expect(before?.area).toBe('unstaged');
    const after = groupStatus(status({ staged: [{ path: 'src/app.ts', kind: 'modified' }] }));
    expect(resolveSelection(after, { area: 'unstaged', path: 'src/app.ts' })).toMatchObject({
      area: 'staged',
      path: 'src/app.ts',
    });
    expect(resolveSelection(after, { area: 'unstaged', path: 'gone.ts' })).toBeNull();
    expect(resolveSelection(after, null)).toBeNull();
  });

  it('matches paths and renames case-insensitively', () => {
    expect(
      matchesFilter(
        { area: 'staged', path: 'New.ts', originalPath: 'old/Name.ts', kind: 'renamed' },
        'name',
      ),
    ).toBe(true);
    expect(matchesFilter({ area: 'staged', path: 'a.ts', kind: 'added' }, '  ')).toBe(true);
    expect(matchesFilter({ area: 'staged', path: 'a.ts', kind: 'added' }, 'b')).toBe(false);
  });

  it('splits a path into directory and name', () => {
    expect(splitPath('src/ui/app.ts')).toEqual({ dir: 'src/ui/', name: 'app.ts' });
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' });
  });
});

describe('marked files', () => {
  it('toggles a mark without touching the original set', () => {
    const none = new Set<string>();
    const one = toggleMark(none, 'unstaged:src/app.ts');
    expect([...one]).toEqual(['unstaged:src/app.ts']);
    expect(none.size).toBe(0);
    expect(toggleMark(one, 'unstaged:src/app.ts').size).toBe(0);
  });

  it('marks the file rows between two indexes, skipping group headers', () => {
    const rows = buildChangeRows(grouped);
    const marks = markRange(rows, new Set(), 3, 7);
    expect([...marks].sort()).toEqual([
      'staged:README.md',
      'unstaged:src/app.ts',
      'unstaged:src/old.ts',
    ]);
  });

  it('stages unstaged and untracked marks, unstages staged ones and leaves conflicts alone', () => {
    const marks = new Set([
      'staged:README.md',
      'unstaged:src/app.ts',
      'untracked:notes.txt',
      'conflict:src/clash.ts',
      'unstaged:gone.ts',
    ]);
    expect(markedActions(grouped, marks)).toEqual({
      marked: 4,
      stage: ['src/app.ts', 'notes.txt'],
      unstage: ['README.md'],
    });
  });
});
