import { describe, expect, it } from 'vitest';
import {
  EMPTY_VIEW,
  chooseViewMode,
  isMovingState,
  nodeReasonText,
  resolveNodeView,
  secondsUntil,
  viewDisplay,
  viewsEqual,
} from '../../../src/screens/workspaces/graph/node-state';
import { MEMBER_STATES } from '../../../src/screens/workspaces/workspace-model';
import { run, runMember } from './fixtures';

describe('resolveNodeView', () => {
  it('shows the state of the member in the watched run (run mode)', () => {
    const view = resolveNodeView({
      runMember: runMember('api', 'retrying', { attempt: 2, maxAttempts: 3, nextRetryAt: 9000 }),
      live: { state: 'idle', executionId: null },
      mode: 'run',
    });
    expect(view).toMatchObject({
      state: 'retrying',
      source: 'run',
      attempt: 2,
      maxAttempts: 3,
      nextRetryAt: 9000,
    });
  });

  it('falls back to the live state for a member the run does not mention', () => {
    const view = resolveNodeView({
      runMember: undefined,
      live: { state: 'running', executionId: 'e1' },
      mode: 'run',
    });
    expect(view).toMatchObject({ state: 'running', source: 'live', executionId: 'e1' });
  });

  it('live mode: a running member is running whatever the old run said', () => {
    const view = resolveNodeView({
      runMember: runMember('api', 'failed'),
      live: { state: 'running', executionId: 'e2' },
      mode: 'live',
    });
    expect(view.state).toBe('running');
  });

  it('live mode: an idle member keeps the result of the last run, but not a stale "running"', () => {
    const idle = { state: 'idle', executionId: null } as const;
    expect(
      resolveNodeView({ runMember: runMember('a', 'failed'), live: idle, mode: 'live' }).state,
    ).toBe('failed');
    expect(
      resolveNodeView({ runMember: runMember('a', 'blocked'), live: idle, mode: 'live' }).state,
    ).toBe('blocked');
    expect(
      resolveNodeView({ runMember: runMember('a', 'running'), live: idle, mode: 'live' }).state,
    ).toBe('idle');
    expect(
      resolveNodeView({ runMember: runMember('a', 'pending'), live: idle, mode: 'live' }).state,
    ).toBe('idle');
    expect(resolveNodeView({ runMember: undefined, live: idle, mode: 'live' }).state).toBe('idle');
  });

  it('shows a member without an action as unconfigured', () => {
    const view = resolveNodeView({
      runMember: runMember('a', 'skipped'),
      live: { state: 'unconfigured', executionId: null },
      mode: 'live',
    });
    expect(view.state).toBe('unconfigured');
  });

  it('is empty when nothing is known', () => {
    expect(resolveNodeView({ runMember: undefined, live: undefined, mode: 'live' })).toBe(
      EMPTY_VIEW,
    );
  });
});

describe('chooseViewMode', () => {
  it('watches the run while it is active or when an older run was picked, else the live state', () => {
    const active = run('r2', [], { status: 'in_progress' });
    const done = run('r2', [], { status: 'completed' });
    expect(chooseViewMode(null, null)).toBe('live');
    expect(chooseViewMode(active, active)).toBe('run');
    expect(chooseViewMode(done, done)).toBe('live');
    expect(chooseViewMode(run('r1', [], { status: 'completed' }), done)).toBe('run');
  });
});

describe('viewsEqual', () => {
  it('is false for any visible difference and true for a copy', () => {
    const a = resolveNodeView({
      runMember: runMember('a', 'running', { startedAt: 5 }),
      live: undefined,
      mode: 'run',
    });
    const b = resolveNodeView({
      runMember: runMember('a', 'running', { startedAt: 5 }),
      live: undefined,
      mode: 'run',
    });
    expect(viewsEqual(a, b)).toBe(true);
    const c = resolveNodeView({
      runMember: runMember('a', 'running', { startedAt: 5, attempt: 2 }),
      live: undefined,
      mode: 'run',
    });
    expect(viewsEqual(a, c)).toBe(false);
    const d = resolveNodeView({
      runMember: runMember('a', 'blocked', { blockedBy: ['x'] }),
      live: undefined,
      mode: 'run',
    });
    const e = resolveNodeView({
      runMember: runMember('a', 'blocked', { blockedBy: ['y'] }),
      live: undefined,
      mode: 'run',
    });
    expect(viewsEqual(d, e)).toBe(false);
  });
});

describe('viewDisplay', () => {
  it('has an icon-bearing display for every state a node can be in', () => {
    for (const state of [...MEMBER_STATES, 'idle', 'unconfigured'] as const) {
      const display = viewDisplay(state);
      expect(display.label.length, state).toBeGreaterThan(0);
      expect(display.kind).toBeTruthy();
    }
  });

  it('knows which states move (clock or countdown)', () => {
    expect(
      ['starting', 'running', 'retrying', 'stopping'].every((s) => isMovingState(s as never)),
    ).toBe(true);
    expect(['pending', 'failed', 'succeeded', 'idle'].some((s) => isMovingState(s as never))).toBe(
      false,
    );
  });
});

describe('nodeReasonText and secondsUntil', () => {
  it('words the reason codes the DAG engine added', () => {
    const text = nodeReasonText({
      reason: 'english',
      reasonCode: 'retries_exhausted',
      reasonParams: { attempts: 3 },
    });
    expect(text).toContain('3');
    expect(
      nodeReasonText({ reason: null, reasonCode: 'disabled', reasonParams: undefined }),
    ).toBeTruthy();
    expect(
      nodeReasonText({
        reason: null,
        reasonCode: 'retry_scheduled',
        reasonParams: { attempt: 2, delayMs: 8000 },
      }),
    ).toContain('8');
  });

  it('uses the older reason texts for the older codes and null for none', () => {
    expect(
      nodeReasonText({ reason: null, reasonCode: undefined, reasonParams: undefined }),
    ).toBeNull();
    expect(
      nodeReasonText({
        reason: null,
        reasonCode: 'dependency_blocked',
        reasonParams: { names: 'db' },
      }),
    ).toContain('db');
  });

  it('counts whole seconds up and never below zero', () => {
    expect(secondsUntil(null, 0)).toBeNull();
    expect(secondsUntil(8100, 0)).toBe(9);
    expect(secondsUntil(1000, 5000)).toBe(0);
  });
});
