import { describe, expect, it } from 'vitest';
import { ExecutionStateSchema, type ExecutionDto } from '@dwp/contracts';
import { statusTokens } from '../../src/design-system';
import {
  ALL_STATES,
  describeCommand,
  displayDuration,
  formatDuration,
  isActiveState,
  isTerminalState,
  needsStopConfirmation,
  stateLabel,
  stopConfirmTitle,
  stateOptionLabel,
  statusKey,
} from '../../src/screens/executions/execution-state';

describe('execution states', () => {
  it('knows every contract state', () => {
    expect([...ALL_STATES].sort()).toEqual([...ExecutionStateSchema.options].sort());
  });

  it('treats queued, starting and running as active and the rest as terminal or pending', () => {
    expect(['queued', 'starting', 'running'].every((s) => isActiveState(s as never))).toBe(true);
    expect(isActiveState('pending')).toBe(false);
    for (const state of ['succeeded', 'failed', 'cancelled', 'timed_out'] as const) {
      expect(isActiveState(state)).toBe(false);
      expect(isTerminalState(state)).toBe(true);
    }
    expect(isActiveState(undefined)).toBe(false);
    expect(isTerminalState('running')).toBe(false);
  });

  it('maps every state onto a StatusTag token in both themes', () => {
    for (const state of ExecutionStateSchema.options) {
      const key = statusKey(state);
      expect(key).not.toBe('Unknown');
      expect(statusTokens.dark.execution).toHaveProperty(key);
      expect(statusTokens.light.execution).toHaveProperty(key);
    }
    expect(statusKey('timed_out')).toBe('TimedOut');
    expect(statusKey(undefined)).toBe('Unknown');
  });

  it('has a Vietnamese label for every state', () => {
    expect(stateLabel('cancelled')).toBe('đã hủy');
    expect(stateLabel('timed_out')).toBe('quá thời gian');
    expect(stateOptionLabel('queued')).toBe('Trong hàng đợi');
    for (const state of ExecutionStateSchema.options) expect(stateLabel(state)).toMatch(/\S/);
  });
});

describe('stop confirmation', () => {
  it('asks only when a process is already started; a queued execution is cancelled directly', () => {
    expect(needsStopConfirmation('running')).toBe(true);
    expect(needsStopConfirmation('starting')).toBe(true);
    for (const state of ['pending', 'queued', 'succeeded', 'failed', 'cancelled', 'timed_out']) {
      expect(needsStopConfirmation(state as never)).toBe(false);
    }
    expect(needsStopConfirmation(undefined)).toBe(false);
  });

  it('names the action being stopped', () => {
    expect(stopConfirmTitle('Run')).toBe('Dừng Run?');
  });
});

describe('formatting', () => {
  it('formats durations', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(420)).toBe('420 ms');
    expect(formatDuration(2500)).toBe('2.5 s');
    expect(formatDuration(42_000)).toBe('42 s');
    expect(formatDuration(125_000)).toBe('2 phút 5 giây');
    expect(formatDuration(3_900_000)).toBe('1 giờ 5 phút');
  });

  it('shows elapsed time for a started, unfinished execution', () => {
    const base = { durationMs: null, startedAt: 1000, endedAt: null } as ExecutionDto;
    expect(displayDuration(base, 4000)).toBe('3.0 s');
    expect(displayDuration({ ...base, startedAt: null }, 4000)).toBe('—');
    expect(displayDuration({ ...base, durationMs: 800, endedAt: 1800 }, 9999)).toBe('800 ms');
  });

  it('quotes arguments with whitespace in the command preview', () => {
    expect(describeCommand({ executable: 'npm', args: ['run', 'build'] })).toBe('npm run build');
    expect(describeCommand({ executable: 'echo', args: ['hello world'] })).toBe(
      'echo "hello world"',
    );
  });
});
