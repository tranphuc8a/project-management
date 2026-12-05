import { describe, expect, it, vi } from 'vitest';
import {
  RunNodeStore,
  countStates,
  type NodeTransition,
  type RunEnd,
} from '../../../src/screens/workspaces/graph/run-store';
import { run, runMember, status } from './fixtures';

function store(...ids: string[]) {
  const s = new RunNodeStore();
  s.setMembers(ids);
  return s;
}

describe('RunNodeStore: snapshots', () => {
  it('shows the state of each member of the watched run', () => {
    const s = store('a', 'b');
    s.setRun(run('r1', [runMember('a', 'running'), runMember('b', 'pending')]), 'run');
    expect(s.getView('a').state).toBe('running');
    expect(s.getView('b').state).toBe('pending');
    expect(s.getHeader()).toMatchObject({ id: 'r1', status: 'in_progress', operation: 'start' });
  });

  it('knows nothing of a member that has no entry yet', () => {
    const s = store('a');
    expect(s.getView('a').source).toBe('none');
    expect(s.getView('ghost').source).toBe('none');
  });

  it('ignores a snapshot entry older than what the node already shows', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'succeeded', { updatedAt: 20 })]), 'run');
    s.setRun(run('r1', [runMember('a', 'running', { updatedAt: 10 })]), 'run');
    expect(s.getView('a').state).toBe('succeeded');
  });

  it('switches to another run completely', () => {
    const s = store('a', 'b');
    s.setRun(run('r1', [runMember('a', 'failed'), runMember('b', 'failed')]), 'run');
    s.setRun(run('r2', [runMember('a', 'running')]), 'run');
    expect(s.getView('a').state).toBe('running');
    expect(s.getView('b').source).toBe('none');
  });

  it('drops views of members that left the graph, and the selection with them', () => {
    const s = store('a', 'b');
    s.setRun(run('r1', [runMember('a', 'running'), runMember('b', 'running')]), 'run');
    s.select('b');
    s.focus('b');
    s.setMembers(['a']);
    expect(s.getView('b').source).toBe('none');
    expect(s.getSelected()).toBeNull();
    expect(s.getFocused()).toBeNull();
  });
});

describe('RunNodeStore: deltas', () => {
  it('applies deltas of the watched run and refuses those of another run', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'pending')]), 'run');
    expect(s.applyNodes('r1', [runMember('a', 'running', { updatedAt: 5 })])).toBe(true);
    expect(s.getView('a').state).toBe('running');
    expect(s.applyNodes('other', [runMember('a', 'failed', { updatedAt: 9 })])).toBe(false);
    expect(s.getView('a').state).toBe('running');
  });

  it('is idempotent: a repeated delta changes nothing and wakes nobody', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'pending')]), 'run');
    const node = runMember('a', 'running', { updatedAt: 5 });
    s.applyNodes('r1', [node]);
    const listener = vi.fn();
    s.subscribe(listener);
    const transitions = vi.fn();
    s.onTransitions(transitions);
    s.applyNodes('r1', [{ ...node }]);
    expect(listener).not.toHaveBeenCalled();
    expect(transitions).not.toHaveBeenCalled();
  });

  it('tolerates reordering: an older delta arriving late does not undo a newer one', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'pending')]), 'run');
    s.applyNodes('r1', [runMember('a', 'succeeded', { updatedAt: 8 })]);
    s.applyNodes('r1', [runMember('a', 'running', { updatedAt: 6 })]);
    expect(s.getView('a').state).toBe('succeeded');
  });

  it('wakes only the node that changed (plus the global listeners)', () => {
    const s = store('a', 'b');
    s.setRun(run('r1', [runMember('a', 'pending'), runMember('b', 'pending')]), 'run');
    const a = vi.fn();
    const b = vi.fn();
    const all = vi.fn();
    s.subscribeNode('a', a);
    s.subscribeNode('b', b);
    s.subscribe(all);
    s.applyNodes('r1', [runMember('b', 'running', { updatedAt: 3 })]);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    expect(all).toHaveBeenCalledTimes(1);
  });

  it('stops notifying after unsubscribe', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'pending')]), 'run');
    const listener = vi.fn();
    const off = s.subscribeNode('a', listener);
    off();
    s.applyNodes('r1', [runMember('a', 'running', { updatedAt: 3 })]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('reports transitions (from/to/tolerated), one batch per update', () => {
    const s = store('a', 'b');
    s.setRun(run('r1', [runMember('a', 'pending'), runMember('b', 'pending')]), 'run');
    const seen: NodeTransition[][] = [];
    s.onTransitions((items) => seen.push(items));
    s.applyNodes('r1', [
      runMember('a', 'running', { updatedAt: 3 }),
      runMember('b', 'failed', { updatedAt: 3, tolerated: true }),
    ]);
    expect(seen).toEqual([
      [
        { memberId: 'a', from: 'pending', to: 'running', tolerated: false },
        { memberId: 'b', from: 'pending', to: 'failed', tolerated: true },
      ],
    ]);
  });

  it('does not report a transition for the first state of a node, nor for a snapshot reload', () => {
    const s = store('a');
    const seen = vi.fn();
    s.onTransitions(seen);
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('RunNodeStore: the run itself', () => {
  it('tells when a run ends, once', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    const ends: RunEnd[] = [];
    s.onRunEnd((end) => ends.push(end));
    s.applyHeader({
      id: 'r1',
      operation: 'start',
      status: 'failed',
      startedAt: 1000,
      finishedAt: 2000,
    });
    s.applyHeader({
      id: 'r1',
      operation: 'start',
      status: 'failed',
      startedAt: 1000,
      finishedAt: 2000,
    });
    s.setRun(
      run('r1', [runMember('a', 'failed', { updatedAt: 4 })], {
        status: 'failed',
        finishedAt: 2000,
      }),
      'run',
    );
    expect(ends).toEqual([{ runId: 'r1', status: 'failed' }]);
    expect(s.getHeader()?.status).toBe('failed');
  });

  it('refuses a header of another run', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    expect(
      s.applyHeader({
        id: 'r9',
        operation: 'stop',
        status: 'completed',
        startedAt: 1,
        finishedAt: 2,
      }),
    ).toBe(false);
    expect(s.getHeader()?.id).toBe('r1');
  });

  it('keeps the same header object when nothing differs', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    const before = s.getHeader();
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    expect(s.getHeader()).toBe(before);
  });
});

describe('RunNodeStore: live mode', () => {
  it('shows running members from the live status, and keeps the last failure of an idle one', () => {
    const s = store('a', 'b');
    s.setRun(
      run('r1', [runMember('a', 'failed'), runMember('b', 'succeeded')], { status: 'failed' }),
      'live',
    );
    s.setLive(status({ a: 'idle', b: 'running' }));
    expect(s.getView('a').state).toBe('failed');
    expect(s.getView('b').state).toBe('running');
    expect(s.getView('b').executionId).toBe('exec-b');
  });

  it('re-resolves every node when the mode changes', () => {
    const s = store('a');
    s.setLive(status({ a: 'idle' }));
    s.setRun(run('r1', [runMember('a', 'running')]), 'live');
    expect(s.getView('a').state).toBe('idle');
    s.setRun(run('r1', [runMember('a', 'running')]), 'run');
    expect(s.getView('a').state).toBe('running');
  });

  it('ignores an undefined status', () => {
    const s = store('a');
    expect(() => s.setLive(undefined)).not.toThrow();
  });
});

describe('selection', () => {
  it('select and focus wake the node left and the node reached', () => {
    const s = store('a', 'b');
    const a = vi.fn();
    const b = vi.fn();
    s.subscribeNode('a', a);
    s.subscribeNode('b', b);
    s.select('a');
    s.select('b');
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
    s.select('b');
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe('countStates', () => {
  it('counts each node once, in the group the run bar shows', () => {
    const s = store('a', 'b', 'c', 'd', 'e', 'f');
    s.setRun(
      run('r1', [
        runMember('a', 'succeeded'),
        runMember('b', 'running'),
        runMember('c', 'queued'),
        runMember('d', 'failed', { tolerated: true }),
        runMember('e', 'retrying'),
        runMember('f', 'blocked'),
      ]),
      'run',
    );
    expect(countStates(s.allViews().map(([, view]) => view))).toMatchObject({
      total: 6,
      succeeded: 1,
      running: 1,
      waiting: 1,
      failed: 1,
      retrying: 1,
      blocked: 1,
    });
  });
});

describe('announcing from snapshots', () => {
  it('announces changes merged into the run already watched, not a switch of run or mode', () => {
    const s = store('a');
    s.setRun(run('r1', [runMember('a', 'pending')]), 'run');
    const seen = vi.fn();
    s.onTransitions(seen);
    s.setRun(run('r1', [runMember('a', 'running', { updatedAt: 2 })]), 'run');
    expect(seen).toHaveBeenCalledTimes(1);
    s.setRun(run('r2', [runMember('a', 'failed')]), 'run');
    s.setRun(run('r2', [runMember('a', 'failed')]), 'live');
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
