import { describe, expect, it } from 'vitest';
import {
  InvalidExecutionTransitionError,
  canTransition,
  isTerminalState,
  transition,
  type ExecutionState,
} from '../../src/executions/state-machine';

const ALL: readonly ExecutionState[] = [
  'pending',
  'queued',
  'starting',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
];

const VALID: ReadonlyArray<readonly [ExecutionState, ExecutionState]> = [
  ['pending', 'queued'],
  ['pending', 'starting'],
  ['pending', 'cancelled'],
  ['queued', 'starting'],
  ['queued', 'cancelled'],
  ['starting', 'running'],
  ['starting', 'failed'],
  ['starting', 'cancelled'],
  ['running', 'succeeded'],
  ['running', 'failed'],
  ['running', 'cancelled'],
  ['running', 'timed_out'],
];

describe('execution state machine', () => {
  it('identifies terminal states', () => {
    for (const s of ['succeeded', 'failed', 'cancelled', 'timed_out'] as const) {
      expect(isTerminalState(s)).toBe(true);
    }
    for (const s of ['pending', 'queued', 'starting', 'running'] as const) {
      expect(isTerminalState(s)).toBe(false);
    }
  });

  it.each(VALID)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(transition(from, to)).toBe(to);
  });

  it('rejects every transition not in the table', () => {
    const valid = new Set(VALID.map(([f, t]) => `${f}>${t}`));
    for (const from of ALL) {
      for (const to of ALL) {
        if (valid.has(`${from}>${to}`)) continue;
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(false);
        expect(() => transition(from, to)).toThrow(InvalidExecutionTransitionError);
      }
    }
  });

  it('never leaves a terminal state', () => {
    for (const from of ALL.filter(isTerminalState)) {
      for (const to of ALL) {
        expect(canTransition(from, to)).toBe(false);
      }
    }
  });

  it('exposes from/to on the error', () => {
    try {
      transition('succeeded', 'running');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidExecutionTransitionError);
      const e = error as InvalidExecutionTransitionError;
      expect(e.from).toBe('succeeded');
      expect(e.to).toBe('running');
      expect(e.message).toContain('succeeded');
    }
  });
});
