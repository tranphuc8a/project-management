import { describe, expect, it } from 'vitest';
import {
  barBox,
  barStyleOf,
  buildGantt,
  clampZoom,
  formatOffset,
  pixelsPerMs,
  tickMarks,
  tickStep,
  type GanttEdge,
} from '../../../../src/screens/workspaces/graph/timeline/gantt-model';
import { run, runMember } from '../fixtures';

const T0 = 1_000_000;
const at = (ms: number) => T0 + ms;
const edge = (
  memberId: string,
  dependsOnMemberId: string,
  condition: GanttEdge['condition'] = 'on_success',
): GanttEdge => ({ memberId, dependsOnMemberId, condition });

/** db 0-4s -> api 5-9s (waited 1s) -> web 9-12s; cache 0-2s off the path; alert never ran. */
function sample() {
  const members = [
    runMember('db', 'succeeded', { startedAt: at(0), endedAt: at(4000) }),
    runMember('cache', 'succeeded', { startedAt: at(0), endedAt: at(2000) }),
    runMember('api', 'succeeded', {
      startedAt: at(5000),
      endedAt: at(9000),
      attempt: 2,
      maxAttempts: 3,
    }),
    runMember('web', 'succeeded', { startedAt: at(9000), endedAt: at(12_000) }),
    runMember('alert', 'skipped'),
  ];
  const edges = [edge('api', 'db'), edge('api', 'cache'), edge('web', 'api')];
  const model = buildGantt({
    run: run('r1', members, { startedAt: at(0), finishedAt: at(12_000), status: 'completed' }),
    dependencies: edges,
    labelOf: (member) => member.memberId,
    now: at(99_000),
  });
  return { model, edges };
}

describe('buildGantt', () => {
  it('lays rows out in start order with offsets from the run start', () => {
    const { model } = sample();
    expect(model.durationMs).toBe(12_000);
    expect(model.live).toBe(false);
    expect(model.rows.map((row) => row.memberId)).toEqual(['cache', 'db', 'api', 'web']);
    const api = model.rows.find((row) => row.memberId === 'api')!;
    expect([api.startMs, api.endMs, api.durationMs]).toEqual([5000, 9000, 4000]);
    expect([api.attempt, api.maxAttempts]).toEqual([2, 3]);
  });

  it('lists members that never started apart, not as bars', () => {
    const { model } = sample();
    expect(model.idle.map((item) => [item.memberId, item.state])).toEqual([['alert', 'skipped']]);
  });

  it('finds the real critical path from the measured times, not the longest chain', () => {
    const { model } = sample();
    // api waited for db (4s), not cache (2s): the chain is db -> api -> web.
    expect(model.critical?.path).toEqual(['db', 'api', 'web']);
    expect(
      model.rows
        .filter((row) => row.critical)
        .map((row) => row.memberId)
        .sort(),
    ).toEqual(['api', 'db', 'web']);
    // 0 -> 12s; db 4 + api 4 + web 3 = 11s of work, 1s of waiting between db and api.
    expect(model.critical).toMatchObject({ spanMs: 12_000, busyMs: 11_000, waitMs: 1000 });
    const api = model.rows.find((row) => row.memberId === 'api')!;
    expect(api.gatedBy).toBe('db');
    expect(api.waitMs).toBe(1000);
  });

  it('lets an on_ready dependency release a node while it is still running', () => {
    const members = [
      runMember('db', 'running', { startedAt: at(0) }),
      runMember('api', 'running', { startedAt: at(3000) }),
    ];
    const model = buildGantt({
      run: run('r', members, { startedAt: at(0) }),
      dependencies: [edge('api', 'db', 'on_ready')],
      labelOf: (member) => member.memberId,
      now: at(10_000),
    });
    expect(model.live).toBe(true);
    expect(model.critical?.path).toEqual(['db', 'api']);
    const db = model.rows.find((row) => row.memberId === 'db')!;
    expect(db.open).toBe(true);
    expect(db.endMs).toBe(10_000);
    expect(model.durationMs).toBe(10_000);
  });

  it('ignores a success-condition dependency that ended after the node started', () => {
    const members = [
      runMember('a', 'succeeded', { startedAt: at(0), endedAt: at(8000) }),
      runMember('b', 'succeeded', { startedAt: at(2000), endedAt: at(5000) }),
    ];
    const model = buildGantt({
      run: run('r', members, { startedAt: at(0), finishedAt: at(8000), status: 'completed' }),
      dependencies: [edge('b', 'a', 'on_success')],
      labelOf: (member) => member.memberId,
      now: at(9000),
    });
    expect(model.rows.find((row) => row.memberId === 'b')!.gatedBy).toBeNull();
    // `a` ended last and has no gate: it is the whole path.
    expect(model.critical?.path).toEqual(['a']);
  });

  it('survives a run with nothing started', () => {
    const model = buildGantt({
      run: run('r', [runMember('a', 'pending')], { startedAt: at(0) }),
      dependencies: [],
      labelOf: (member) => member.memberId,
      now: at(500),
    });
    expect(model.rows).toEqual([]);
    expect(model.critical).toBeNull();
    expect(model.durationMs).toBeGreaterThanOrEqual(1);
    expect(model.idle).toHaveLength(1);
  });

  it('does not loop on a malformed cyclic gate', () => {
    const members = [
      runMember('a', 'succeeded', { startedAt: at(1000), endedAt: at(2000) }),
      runMember('b', 'succeeded', { startedAt: at(1000), endedAt: at(3000) }),
    ];
    const model = buildGantt({
      run: run('r', members, { startedAt: at(0), finishedAt: at(3000), status: 'completed' }),
      dependencies: [edge('a', 'b', 'on_ready'), edge('b', 'a', 'on_ready')],
      labelOf: (member) => member.memberId,
      now: at(4000),
    });
    expect(model.critical?.path.length).toBeLessThanOrEqual(2);
  });
});

describe('axis and zoom helpers', () => {
  it('picks a round step that keeps ticks apart', () => {
    expect(tickStep(0.1, 80)).toBe(1000); // 0.1 px/ms: 800 ms needs 80 px, next round step 1 s
    expect(tickStep(1, 80)).toBe(100);
    expect(tickStep(0.01, 80)).toBe(10_000);
    expect(tickStep(0.001, 80)).toBe(120_000);
    expect(tickStep(0, 80)).toBeGreaterThan(1_000_000);
  });

  it('lists tick marks from 0 within the duration', () => {
    expect(tickMarks(5000, 2000)).toEqual([0, 2000, 4000]);
    expect(tickMarks(0, 1000)).toEqual([0]);
  });

  it('formats offsets compactly', () => {
    expect(formatOffset(0)).toBe('0ms');
    expect(formatOffset(800)).toBe('800ms');
    expect(formatOffset(1500)).toBe('1.5s');
    expect(formatOffset(2000)).toBe('2s');
    expect(formatOffset(42_000)).toBe('42s');
    expect(formatOffset(125_000)).toBe('2m05s');
    expect(formatOffset(3_780_000)).toBe('1h03m');
  });

  it('maps time to pixels with zoom, and keeps bars visible', () => {
    expect(pixelsPerMs(600, 6000, 1)).toBeCloseTo(0.1);
    expect(pixelsPerMs(600, 6000, 4)).toBeCloseTo(0.4);
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(999)).toBe(64);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(barBox({ startMs: 1000, endMs: 3000 }, 0.1)).toEqual({ left: 100, width: 200 });
    expect(barBox({ startMs: 1000, endMs: 1000 }, 0.1).width).toBe(6);
  });

  it('gives every kind of end a line style besides colour', () => {
    expect(barStyleOf('succeeded', false)).toBe('solid');
    expect(barStyleOf('failed', false)).toBe('hatched');
    expect(barStyleOf('failed', true)).toBe('dotted');
    expect(barStyleOf('stopped', false)).toBe('dashed');
    expect(barStyleOf('running', false)).toBe('striped');
  });
});
