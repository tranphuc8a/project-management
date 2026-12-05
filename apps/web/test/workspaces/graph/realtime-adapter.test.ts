import { describe, expect, it, vi } from 'vitest';
import {
  FrameBatcher,
  applyHeaderToRuns,
  applyLiveToStatus,
  applyNodesToRuns,
  lastPerMember,
  parseWorkspaceEvent,
  type Scheduler,
} from '../../../src/screens/workspaces/graph/realtime-adapter';
import { headerOf, run, runMember, status } from './fixtures';

const envelope = (type: string, data: unknown) => ({
  v: 1 as const,
  seq: 1,
  ts: 1,
  topic: 'workspace:ws',
  type,
  data,
});

describe('parseWorkspaceEvent', () => {
  it('reads the four event types', () => {
    const r = run('r1', [runMember('a', 'running')]);
    expect(parseWorkspaceEvent(envelope('workspace.run', { run: r }))).toEqual({
      kind: 'snapshot',
      run: r,
    });
    const node = runMember('a', 'running');
    expect(parseWorkspaceEvent(envelope('workspace.node.state', { runId: 'r1', node }))).toEqual({
      kind: 'node',
      runId: 'r1',
      node,
    });
    const header = headerOf(r);
    expect(parseWorkspaceEvent(envelope('workspace.run.state', { run: header }))).toEqual({
      kind: 'header',
      run: header,
    });
    expect(parseWorkspaceEvent(envelope('workspace.member.live', { members: [] }))).toEqual({
      kind: 'live',
      members: [],
    });
  });

  it('returns null for another type or a malformed payload, never throws', () => {
    expect(parseWorkspaceEvent(envelope('project.changed', {}))).toBeNull();
    expect(parseWorkspaceEvent(envelope('workspace.run', null))).toBeNull();
    expect(parseWorkspaceEvent(envelope('workspace.run', { run: { id: 1 } }))).toBeNull();
    expect(
      parseWorkspaceEvent(
        envelope('workspace.node.state', { runId: 'r', node: { memberId: 'a' } }),
      ),
    ).toBeNull();
    expect(parseWorkspaceEvent(envelope('workspace.run.state', { run: [] }))).toBeNull();
    expect(parseWorkspaceEvent(envelope('workspace.member.live', { members: 'x' }))).toBeNull();
  });
});

describe('applyNodesToRuns', () => {
  const runs = [run('r1', [runMember('a', 'pending', { updatedAt: 5 })]), run('r0', [])];

  it('replaces the member entry and leaves the other runs untouched', () => {
    const next = applyNodesToRuns(runs, 'r1', [runMember('a', 'running', { updatedAt: 6 })]);
    expect(next?.[0]?.members[0]?.state).toBe('running');
    expect(next?.[1]).toBe(runs[1]);
  });

  it('adds a member the run did not have', () => {
    const next = applyNodesToRuns(runs, 'r1', [runMember('b', 'running')]);
    expect(next?.[0]?.members.map((m) => m.memberId)).toEqual(['a', 'b']);
  });

  it('ignores an older delta and returns the same array', () => {
    expect(applyNodesToRuns(runs, 'r1', [runMember('a', 'failed', { updatedAt: 1 })])).toBe(runs);
  });

  it('returns null for an unknown run or no data (the caller refetches)', () => {
    expect(applyNodesToRuns(runs, 'zzz', [])).toBeNull();
    expect(applyNodesToRuns(undefined, 'r1', [])).toBeNull();
  });
});

describe('applyHeaderToRuns', () => {
  it('merges the header and keeps the members', () => {
    const runs = [run('r1', [runMember('a', 'running')])];
    const header = headerOf(runs[0]!);
    const next = applyHeaderToRuns(runs, { ...header, status: 'failed', finishedAt: 5 });
    expect(next?.[0]).toMatchObject({ status: 'failed', finishedAt: 5 });
    expect(next?.[0]?.members).toBe(runs[0]!.members);
    expect(applyHeaderToRuns(runs, { ...header, id: 'x' })).toBeNull();
  });
});

describe('applyLiveToStatus', () => {
  it('updates the named members only and keeps the object when nothing changes', () => {
    const base = status({ a: 'idle', b: 'idle' });
    const next = applyLiveToStatus(base, [
      { memberId: 'a', state: 'running', executionId: 'e1', lastState: null },
    ]);
    expect(next?.members.find((m) => m.memberId === 'a')).toMatchObject({
      state: 'running',
      executionId: 'e1',
    });
    expect(next?.members.find((m) => m.memberId === 'b')?.state).toBe('idle');
    expect(
      applyLiveToStatus(base, [
        { memberId: 'a', state: 'idle', executionId: null, lastState: null },
      ]),
    ).toBe(base);
    expect(
      applyLiveToStatus(base, [
        { memberId: 'ghost', state: 'running', executionId: null, lastState: null },
      ]),
    ).toBe(base);
    expect(applyLiveToStatus(undefined, [])).toBeUndefined();
  });
});

describe('lastPerMember', () => {
  it('keeps the newest delta of a member, in first-seen order', () => {
    const out = lastPerMember([
      runMember('a', 'queued', { updatedAt: 1 }),
      runMember('b', 'running', { updatedAt: 1 }),
      runMember('a', 'running', { updatedAt: 3 }),
      runMember('a', 'pending', { updatedAt: 2 }),
    ]);
    expect(out.map((n) => [n.memberId, n.state])).toEqual([
      ['a', 'running'],
      ['b', 'running'],
    ]);
  });
});

describe('FrameBatcher', () => {
  function fake() {
    const callbacks = new Map<number, () => void>();
    let id = 0;
    const scheduler: Scheduler = {
      request: (cb) => {
        id += 1;
        callbacks.set(id, cb);
        return id;
      },
      cancel: (handle) => void callbacks.delete(handle as number),
    };
    return { scheduler, callbacks, tick: () => [...callbacks.values()].forEach((cb) => cb()) };
  }

  it('hands over a burst once per frame', () => {
    const { scheduler, callbacks, tick } = fake();
    const flush = vi.fn();
    const batcher = new FrameBatcher<number>(flush, scheduler);
    for (let i = 0; i < 200; i += 1) batcher.push(i);
    expect(callbacks.size).toBe(1);
    expect(flush).not.toHaveBeenCalled();
    tick();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(flush.mock.calls[0]?.[0]).toHaveLength(200);
  });

  it('flush() delivers at once and cancels the frame', () => {
    const { scheduler, callbacks } = fake();
    const flush = vi.fn();
    const batcher = new FrameBatcher<number>(flush, scheduler);
    batcher.push(1);
    batcher.flush();
    expect(flush).toHaveBeenCalledWith([1]);
    expect(callbacks.size).toBe(0);
    batcher.flush();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('dispose drops what was not delivered', () => {
    const { scheduler, tick } = fake();
    const flush = vi.fn();
    const batcher = new FrameBatcher<number>(flush, scheduler);
    batcher.push(1);
    batcher.dispose();
    tick();
    batcher.flush();
    expect(flush).not.toHaveBeenCalled();
  });
});
