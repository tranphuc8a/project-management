import { describe, expect, it } from 'vitest';
import type { GitGraph, GitGraphCommit } from '@dwp/contracts';
import {
  flattenPages,
  graphGeometry,
  laneLetter,
  laneStyle,
  layoutRows,
  LANE_PALETTE,
  matchIndexes,
  maxLaneCount,
  nextRowIndex,
  rowLabel,
  stepMatch,
  usedLanes,
} from '../../src/screens/repositories/advanced/graph-model';

function commit(sha: string, over: Partial<GitGraphCommit> = {}): GitGraphCommit {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    parents: [],
    authorName: 'An',
    authorEmail: 'an@example.com',
    authoredAt: '2026-01-01T00:00:00Z',
    committedAt: '2026-01-01T00:00:00Z',
    subject: `commit ${sha}`,
    refs: [],
    lane: 0,
    parentLanes: [],
    passLanes: [],
    mergeLanes: [],
    ...over,
  };
}

const geometry = graphGeometry(3, { maxWidth: 160 });

// main: m2 (merge of m1 and f1) -> m1 -> base ; feature: f1 -> base
const history: GitGraphCommit[] = [
  commit('m2aaaaa', { parents: ['m1aaaaa', 'f1aaaaa'], lane: 0, parentLanes: [0, 1] }),
  commit('f1aaaaa', { parents: ['baseaaa'], lane: 1, parentLanes: [1], passLanes: [0] }),
  commit('m1aaaaa', { parents: ['baseaaa'], lane: 0, parentLanes: [0], passLanes: [1] }),
  commit('baseaaa', { parents: [], lane: 0, mergeLanes: [1] }),
];

describe('lane styles', () => {
  it('gives lane A a colour, a shape and a letter', () => {
    const style = laneStyle(0, 'dark');
    expect(style.color).toBe(LANE_PALETTE.dark[0]);
    expect(style.shape).toBe('circle');
    expect(style.letter).toBe('A');
    expect(style.text).toContain('làn A');
  });

  it('never gives two neighbouring lanes the same colour and shape', () => {
    for (const mode of ['dark', 'light'] as const) {
      for (let lane = 0; lane < 40; lane += 1) {
        const a = laneStyle(lane, mode);
        const b = laneStyle(lane + 1, mode);
        expect(a.color === b.color && a.shape === b.shape).toBe(false);
        expect(a.letter).not.toBe(b.letter);
      }
    }
  });

  it('labels lanes past Z like a spreadsheet', () => {
    expect(laneLetter(25)).toBe('Z');
    expect(laneLetter(26)).toBe('AA');
    expect(laneLetter(27)).toBe('AB');
  });
});

describe('graph geometry', () => {
  it('shrinks lanes to fit the width but never below 7px', () => {
    expect(graphGeometry(2, { maxWidth: 160 }).laneWidth).toBe(16);
    expect(graphGeometry(10, { maxWidth: 64, maxLaneWidth: 12 }).laneWidth).toBe(7);
    const narrow = graphGeometry(4, { maxWidth: 64, maxLaneWidth: 12 });
    expect(narrow.width).toBeLessThanOrEqual(64);
  });
});

describe('layoutRows', () => {
  const rows = layoutRows(history, geometry);

  it('places each node on its lane at mid height', () => {
    expect(rows[0]?.nodeY).toBe(geometry.rowHeight / 2);
    expect(rows[1]?.nodeX).toBeGreaterThan(rows[0]?.nodeX ?? 0);
    expect(rows.map((row) => row.isMerge)).toEqual([true, false, false, false]);
  });

  it('draws one parent edge per parent, the second branching to its own lane', () => {
    const edges = rows[0]?.edges.filter((edge) => edge.kind === 'parent') ?? [];
    expect(edges.map((edge) => edge.lane)).toEqual([0, 1]);
    expect(edges[0]?.d).toMatch(/V\d/); // straight
    expect(edges[1]?.d).toContain('C'); // curve to lane 1
  });

  it('draws an incoming edge only when the lane was open above', () => {
    expect(rows[0]?.edges.some((edge) => edge.kind === 'incoming')).toBe(false);
    expect(rows[1]?.edges.some((edge) => edge.kind === 'incoming')).toBe(true);
    expect(rows[2]?.edges.some((edge) => edge.kind === 'incoming')).toBe(true);
  });

  it('draws pass lanes straight through and merge lanes curving into the node', () => {
    const pass = rows[1]?.edges.filter((edge) => edge.kind === 'pass') ?? [];
    expect(pass).toHaveLength(1);
    expect(pass[0]?.d).toMatch(new RegExp(`^M[\\d.]+ 0V${geometry.rowHeight}$`));
    const merge = rows[3]?.edges.filter((edge) => edge.kind === 'merge') ?? [];
    expect(merge.map((edge) => edge.lane)).toEqual([1]);
    expect(merge[0]?.d.startsWith('M')).toBe(true);
  });

  it('keeps lanes continuous across a page boundary because pages are concatenated', () => {
    const page = (commits: GitGraphCommit[], over: Partial<GitGraph> = {}): GitGraph => ({
      commits,
      hasMore: false,
      nextCursor: null,
      limit: 2,
      offset: 0,
      laneCount: 2,
      head: null,
      branch: null,
      stale: false,
      ...over,
    });
    const first = page(history.slice(0, 2), { hasMore: true, nextCursor: 'c1' });
    const second = page(history.slice(2), { offset: 2 });
    const all = flattenPages([first, second]);
    expect(layoutRows(all, geometry)).toEqual(rows);
  });
});

describe('pages and lanes', () => {
  it('drops commits repeated by an overlapping refetch', () => {
    const page = (commits: GitGraphCommit[]): GitGraph => ({
      commits,
      hasMore: true,
      nextCursor: 'x',
      limit: 2,
      offset: 0,
      laneCount: 1,
      head: null,
      branch: null,
      stale: false,
    });
    expect(
      flattenPages([page(history.slice(0, 2)), page(history.slice(1, 3))]).map((c) => c.sha),
    ).toEqual(['m2aaaaa', 'f1aaaaa', 'm1aaaaa']);
  });

  it('counts the widest lane in use and lists used lanes', () => {
    expect(maxLaneCount([], history)).toBe(2);
    expect(usedLanes(history)).toEqual([0, 1]);
  });
});

describe('search', () => {
  const list = [
    commit('abc1234', { subject: 'Fix login bug', authorName: 'Lan' }),
    commit('def5678', {
      subject: 'Add search',
      authorName: 'Minh',
      refs: [{ name: 'release', fullName: 'refs/heads/release', kind: 'branch', current: false }],
    }),
    commit('0fedcba', { subject: 'Docs', authorName: 'Lan' }),
  ];

  it('matches subject, author, sha prefix and ref name case-insensitively', () => {
    expect(matchIndexes(list, 'LOGIN')).toEqual([0]);
    expect(matchIndexes(list, 'lan')).toEqual([0, 2]);
    expect(matchIndexes(list, 'def5')).toEqual([1]);
    expect(matchIndexes(list, 'release')).toEqual([1]);
    expect(matchIndexes(list, '  ')).toEqual([]);
  });

  it('steps to the next and previous match, wrapping', () => {
    expect(stepMatch([0, 2], 0, 1)).toBe(2);
    expect(stepMatch([0, 2], 2, 1)).toBe(0);
    expect(stepMatch([0, 2], 2, -1)).toBe(0);
    expect(stepMatch([0, 2], 0, -1)).toBe(2);
    expect(stepMatch([], 0, 1)).toBeNull();
  });
});

describe('keyboard and labels', () => {
  it('moves the roving row with arrows, paging and Home/End, clamped', () => {
    expect(nextRowIndex(0, 'ArrowUp', 5)).toBe(0);
    expect(nextRowIndex(0, 'ArrowDown', 5)).toBe(1);
    expect(nextRowIndex(4, 'ArrowDown', 5)).toBe(4);
    expect(nextRowIndex(2, 'End', 5)).toBe(4);
    expect(nextRowIndex(2, 'Home', 5)).toBe(0);
    expect(nextRowIndex(2, 'PageDown', 50)).toBe(12);
    expect(nextRowIndex(2, 'a', 5)).toBeNull();
    expect(nextRowIndex(0, 'ArrowDown', 0)).toBeNull();
  });

  it('puts everything a sighted user reads into the row label', () => {
    const merge = history[0] as GitGraphCommit;
    const label = rowLabel(
      {
        ...merge,
        refs: [{ name: 'main', fullName: 'refs/heads/main', kind: 'branch', current: true }],
      },
      laneStyle(0, 'dark'),
      true,
    );
    expect(label).toContain('m2aaaaa');
    expect(label).toContain('làn A');
    expect(label).toContain('commit gộp 2 cha');
    expect(label).toContain('nhãn main');
    expect(label).toContain('điểm so sánh');
    expect(rowLabel(history[3] as GitGraphCommit, laneStyle(0, 'dark'))).toContain('commit gốc');
  });
});
