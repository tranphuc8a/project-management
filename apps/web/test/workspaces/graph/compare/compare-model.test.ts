import { describe, expect, it } from 'vitest';
import { diffRuns, trendOf } from '../../../../src/screens/workspaces/graph/compare/compare-model';
import type { GanttEdge } from '../../../../src/screens/workspaces/graph/timeline/gantt-model';
import { run, runMember } from '../fixtures';

const T0 = 1_000_000;
const done = (id: string, from: number, to: number, patch = {}) =>
  runMember(id, 'succeeded', { startedAt: T0 + from, endedAt: T0 + to, ...patch });
const edges: GanttEdge[] = [
  { memberId: 'api', dependsOnMemberId: 'db', condition: 'on_success' },
  { memberId: 'web', dependsOnMemberId: 'api', condition: 'on_success' },
];
const labelOf = (id: string) => id.toUpperCase();

function runA() {
  return run(
    'A',
    [done('db', 0, 4000), done('api', 4000, 8000), done('web', 8000, 10_000), done('old', 0, 1000)],
    { startedAt: T0, finishedAt: T0 + 10_000, status: 'completed' },
  );
}

describe('trendOf', () => {
  it('needs both measurements', () => {
    expect(trendOf(null, 1000)).toBe('unknown');
    expect(trendOf(1000, null)).toBe('unknown');
  });
  it('ignores small changes (under 500 ms and under 10%)', () => {
    expect(trendOf(1000, 1400)).toBe('same');
    expect(trendOf(100_000, 105_000)).toBe('same');
  });
  it('tells slower from faster past the threshold', () => {
    expect(trendOf(1000, 3000)).toBe('slower');
    expect(trendOf(10_000, 4000)).toBe('faster');
    expect(trendOf(100_000, 120_000)).toBe('slower');
  });
});

describe('diffRuns', () => {
  const b = run(
    'B',
    [
      done('db', 0, 4100), // same
      done('api', 4100, 14_100), // 4s -> 10s: slower
      runMember('web', 'failed', { startedAt: T0 + 14_100, endedAt: T0 + 15_100 }), // state change
      done('fresh', 0, 500), // new node
    ],
    { startedAt: T0, finishedAt: T0 + 15_100, status: 'failed' },
  );
  const result = diffRuns({ a: runA(), b, labelOf: (id) => labelOf(id), dependencies: edges });

  it('classifies nodes: new, gone, state change, slower, unchanged', () => {
    const row = (id: string) => result.rows.find((r) => r.memberId === id)!;
    expect(row('fresh')).toMatchObject({ kind: 'added', differs: true });
    expect(row('old')).toMatchObject({ kind: 'removed', differs: true });
    expect(row('web')).toMatchObject({ kind: 'both', stateChanged: true, differs: true });
    expect(row('api')).toMatchObject({ trend: 'slower', deltaMs: 6000, stateChanged: false });
    expect(row('api').deltaPct).toBeCloseTo(6000 / 4000);
    expect(row('db')).toMatchObject({ trend: 'same', differs: false });
  });

  it('puts the news first: new/gone, then state changes, then slowdowns, then the rest', () => {
    expect(result.rows.map((r) => r.memberId)).toEqual(['fresh', 'old', 'web', 'api', 'db']);
  });

  it('summarises counts, totals and critical paths', () => {
    expect(result.summary).toMatchObject({
      total: 5,
      added: 1,
      removed: 1,
      stateChanged: 1,
      slower: 1, // api (web changed state and went from 2s to 1s: faster)
      unchanged: 1,
      wallA: 10_000,
      wallB: 15_100,
      wallDeltaMs: 5100,
      statusA: 'completed',
      statusB: 'failed',
    });
    expect(result.summary.criticalA).toBe(10_000);
    expect(result.summary.criticalB).toBe(15_100);
  });

  it('marks nodes on the critical path of each run', () => {
    const row = (id: string) => result.rows.find((r) => r.memberId === id)!;
    expect(row('api').critical).toEqual({ a: true, b: true });
    expect(row('old').critical).toEqual({ a: false, b: false });
  });

  it('notes attempt changes and leaves unfinished runs without a total', () => {
    const a = run('A2', [done('db', 0, 1000, { attempt: 1 })], { startedAt: T0, finishedAt: null });
    const b2 = run('B2', [done('db', 0, 1000, { attempt: 3, maxAttempts: 3 })], {
      startedAt: T0,
      finishedAt: T0 + 1000,
      status: 'completed',
    });
    const out = diffRuns({ a, b: b2, labelOf: (id) => id, dependencies: [] });
    expect(out.rows[0]).toMatchObject({ attemptDelta: 2, differs: true });
    expect(out.summary.wallA).toBeNull();
    expect(out.summary.wallDeltaMs).toBeNull();
  });

  it('uses the run name when the label callback has nothing better', () => {
    const out = diffRuns({
      a: run('a', [runMember('x', 'pending')]),
      b: run('b', [runMember('x', 'pending')]),
      labelOf: (_id, fallback) => fallback,
      dependencies: [],
    });
    expect(out.rows[0]?.label).toBe('x · Run');
    expect(out.rows[0]?.trend).toBe('unknown');
    expect(out.rows[0]?.differs).toBe(false);
  });
});
