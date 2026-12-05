import { describe, expect, it } from 'vitest';
import {
  decideNode,
  edgeVerdict,
  retryDelayMs,
  shouldRetry,
  summarizeStates,
  type DagEdgeCondition,
  type EdgeSource,
  type EdgeVerdict,
} from '../../src/workspaces';

const src = (state: string, extra: Partial<EdgeSource> = {}): EdgeSource => ({
  state,
  ready: false,
  tolerated: false,
  ...extra,
});

describe('edgeVerdict', () => {
  const table: [DagEdgeCondition | undefined, EdgeSource, EdgeVerdict][] = [
    // on_ready (the default): readiness, or a one-shot that succeeded.
    [undefined, src('pending'), 'waiting'],
    ['on_ready', src('starting'), 'waiting'],
    ['on_ready', src('running'), 'waiting'],
    ['on_ready', src('running', { ready: true }), 'satisfied'],
    ['on_ready', src('succeeded'), 'satisfied'],
    ['on_ready', src('skipped'), 'satisfied'],
    ['on_ready', src('failed'), 'blocked'],
    ['on_ready', src('failed', { tolerated: true }), 'satisfied'],
    ['on_ready', src('blocked'), 'blocked'],
    ['on_ready', src('stopped'), 'blocked'],
    ['on_ready', src('stopped', { ready: true }), 'satisfied'],
    // on_success: exit 0 (a ready service has not finished yet).
    ['on_success', src('running', { ready: true }), 'waiting'],
    ['on_success', src('succeeded'), 'satisfied'],
    ['on_success', src('skipped'), 'satisfied'],
    ['on_success', src('failed'), 'blocked'],
    ['on_success', src('failed', { tolerated: true }), 'satisfied'],
    ['on_success', src('stopped'), 'blocked'],
    // on_complete: any terminal state.
    ['on_complete', src('running', { ready: true }), 'waiting'],
    ['on_complete', src('retrying'), 'waiting'],
    ['on_complete', src('succeeded'), 'satisfied'],
    ['on_complete', src('failed'), 'satisfied'],
    ['on_complete', src('blocked'), 'satisfied'],
    ['on_complete', src('stopped'), 'satisfied'],
    // on_failure: a handler; unmet when the source ended any other way.
    ['on_failure', src('running'), 'waiting'],
    ['on_failure', src('failed'), 'satisfied'],
    ['on_failure', src('failed', { tolerated: true }), 'satisfied'],
    ['on_failure', src('succeeded'), 'not_met'],
    ['on_failure', src('skipped'), 'not_met'],
    ['on_failure', src('blocked'), 'not_met'],
  ];
  it.each(table)('%s with %j is %s', (condition, source, expected) => {
    expect(edgeVerdict(condition, source)).toBe(expected);
  });
});

describe('decideNode', () => {
  const edge = (sourceId: string, source: EdgeSource, condition?: DagEdgeCondition) => ({
    sourceId,
    source,
    ...(condition ? { condition } : {}),
  });
  const roots = (id: string) => (id === 'mid' ? ['root'] : [id]);

  it('is ready without incoming edges and when all of them are satisfied', () => {
    expect(decideNode([], roots)).toEqual({ kind: 'ready' });
    expect(
      decideNode([edge('a', src('succeeded')), edge('b', src('running', { ready: true }))], roots),
    ).toEqual({ kind: 'ready' });
  });

  it('waits while any edge waits, and blocking beats waiting', () => {
    expect(decideNode([edge('a', src('succeeded')), edge('b', src('starting'))], roots)).toEqual({
      kind: 'wait',
    });
    expect(decideNode([edge('a', src('failed')), edge('b', src('starting'))], roots)).toEqual({
      kind: 'blocked',
      blockedBy: ['a'],
    });
  });

  it('names the root cause of a transitively blocked source, without duplicates', () => {
    expect(decideNode([edge('mid', src('blocked')), edge('root', src('failed'))], roots)).toEqual({
      kind: 'blocked',
      blockedBy: ['root'],
    });
  });

  it('skips a handler whose condition cannot be met, unless something else blocks it', () => {
    expect(decideNode([edge('a', src('succeeded'), 'on_failure')], roots)).toEqual({
      kind: 'skip',
    });
    expect(
      decideNode([edge('a', src('succeeded'), 'on_failure'), edge('b', src('failed'))], roots),
    ).toEqual({ kind: 'blocked', blockedBy: ['b'] });
    expect(decideNode([edge('a', src('failed'), 'on_failure')], roots)).toEqual({ kind: 'ready' });
  });
});

describe('retry policy', () => {
  const policy = {
    maxAttempts: 4,
    backoff: { kind: 'exponential', delayMs: 1000, factor: 2, maxDelayMs: 3500 },
  } as const;

  it('retries failures and timeouts while attempts remain, never a cancellation', () => {
    expect(shouldRetry(policy, 1, 'failed')).toBe(true);
    expect(shouldRetry(policy, 3, 'timed_out')).toBe(true);
    expect(shouldRetry(policy, 4, 'failed')).toBe(false);
    expect(shouldRetry(policy, 1, 'cancelled')).toBe(false);
    expect(shouldRetry(null, 1, 'failed')).toBe(false);
    expect(shouldRetry({ maxAttempts: 3, retryOn: ['failed'] }, 1, 'timed_out')).toBe(false);
    // A manual retry grants a fresh budget through the explicit maximum.
    expect(shouldRetry(policy, 4, 'failed', 7)).toBe(true);
  });

  it('grows exponentially up to the cap and stays fixed for a fixed backoff', () => {
    expect([2, 3, 4, 5].map((n) => retryDelayMs(policy, n))).toEqual([1000, 2000, 3500, 3500]);
    expect(retryDelayMs({ maxAttempts: 3, backoff: { kind: 'fixed', delayMs: 700 } }, 3)).toBe(700);
    expect(retryDelayMs({ maxAttempts: 3 }, 2)).toBe(0);
    expect(retryDelayMs(null, 2)).toBe(0);
  });

  it('spreads the delay by the jitter fraction using the injected random', () => {
    const jittery = {
      maxAttempts: 3,
      backoff: { kind: 'fixed', delayMs: 1000, jitter: 0.25 },
    } as const;
    expect(retryDelayMs(jittery, 2, () => 0)).toBe(750);
    expect(retryDelayMs(jittery, 2, () => 0.5)).toBe(1000);
    expect(retryDelayMs(jittery, 2, () => 0.999999)).toBeLessThanOrEqual(1250);
  });
});

describe('summarizeStates', () => {
  it('groups states and counts tolerated failures inside failed', () => {
    expect(
      summarizeStates([
        { state: 'pending' },
        { state: 'queued' },
        { state: 'retrying' },
        { state: 'starting' },
        { state: 'running' },
        { state: 'succeeded' },
        { state: 'failed', tolerated: true },
        { state: 'failed' },
        { state: 'blocked' },
        { state: 'skipped' },
        { state: 'stopped' },
        { state: 'stopping' },
      ]),
    ).toEqual({
      total: 12,
      waiting: 3,
      active: 3,
      succeeded: 1,
      failed: 2,
      tolerated: 1,
      blocked: 1,
      skipped: 1,
      stopped: 1,
    });
  });
});
