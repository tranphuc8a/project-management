import { describe, expect, it } from 'vitest';
import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';
import {
  activeByAction,
  activeExecutionsOf,
  executionChoices,
  resolveSelectedId,
  runBlockReason,
  upsertInQueue,
} from '../../src/screens/projects/project-executions';

function execution(
  id: string,
  state: ExecutionStateDto,
  overrides: Partial<ExecutionDto> = {},
): ExecutionDto {
  return {
    id,
    projectId: 'p1',
    actionId: `a-${id}`,
    actionName: `Action ${id}`,
    rerunOf: null,
    state,
    attempt: 1,
    maxAttempts: 1,
    exitCode: null,
    signal: null,
    timeoutMs: null,
    command: { executable: 'npm', args: [], cwd: '/w', useShell: false },
    queuedAt: 1,
    startedAt: null,
    endedAt: null,
    durationMs: null,
    ...overrides,
  } as ExecutionDto;
}

const queue: ExecutionQueueDto = {
  running: [execution('r1', 'running'), execution('r2', 'starting', { projectId: 'p2' })],
  queued: [execution('q1', 'queued'), execution('q2', 'queued', { projectId: 'p2' })],
};

describe('activeExecutionsOf', () => {
  it('returns every active execution of the project, running ones first', () => {
    expect(activeExecutionsOf(queue, 'p1').map((e) => e.id)).toEqual(['r1', 'q1']);
    expect(activeExecutionsOf(queue, 'p2').map((e) => e.id)).toEqual(['r2', 'q2']);
  });

  it('is empty for an unknown project or an unloaded queue', () => {
    expect(activeExecutionsOf(queue, 'nope')).toEqual([]);
    expect(activeExecutionsOf(undefined, 'p1')).toEqual([]);
  });
});

describe('activeByAction', () => {
  it('indexes the active execution of each action so other actions stay runnable', () => {
    const byAction = activeByAction(activeExecutionsOf(queue, 'p1'));
    expect([...byAction.keys()].sort()).toEqual(['a-q1', 'a-r1']);
    expect(byAction.get('a-r1')?.state).toBe('running');
    expect(byAction.get('a-other')).toBeUndefined();
  });

  it('keeps the first execution when an action somehow has two', () => {
    const first = execution('x1', 'running', { actionId: 'same' });
    const second = execution('x2', 'queued', { actionId: 'same' });
    expect(activeByAction([first, second]).get('same')?.id).toBe('x1');
  });
});

describe('runBlockReason', () => {
  it('only blocks the action that has an active execution and says why', () => {
    expect(runBlockReason(undefined)).toBeNull();
    expect(runBlockReason(execution('a', 'succeeded'))).toBeNull();
    expect(runBlockReason(execution('a', 'queued'))).toMatch(/hàng đợi/);
    expect(runBlockReason(execution('a', 'running'))).toMatch(/đang chạy/);
    expect(runBlockReason(execution('a', 'starting'))).toMatch(/đang khởi động/);
  });
});

describe('upsertInQueue', () => {
  it('adds a new queued or running execution to the right list', () => {
    const next = upsertInQueue(queue, execution('n1', 'running', { projectId: 'p1' }));
    expect(next?.running.map((e) => e.id)).toContain('n1');
    expect(upsertInQueue(queue, execution('n2', 'queued'))?.queued.map((e) => e.id)).toContain(
      'n2',
    );
  });

  it('moves or removes an execution whose state changed', () => {
    const started = upsertInQueue(queue, execution('q1', 'running'));
    expect(started?.queued.map((e) => e.id)).not.toContain('q1');
    expect(started?.running.map((e) => e.id)).toContain('q1');
    const cancelled = upsertInQueue(queue, execution('r1', 'cancelled'));
    expect(cancelled?.running.map((e) => e.id)).toEqual(['r2']);
    expect(cancelled?.queued).toHaveLength(2);
  });

  it('does not invent a queue that was never loaded and does not mutate the input', () => {
    expect(upsertInQueue(undefined, execution('n', 'running'))).toBeUndefined();
    const before = JSON.stringify(queue);
    upsertInQueue(queue, execution('n', 'running'));
    expect(JSON.stringify(queue)).toBe(before);
  });
});

describe('executionChoices / resolveSelectedId', () => {
  const active = activeExecutionsOf(queue, 'p1');
  const trackedDone = { id: 'done', actionName: 'Build', state: 'succeeded' as const };

  it('lists active executions, then the finished tracked one, without duplicates', () => {
    expect(executionChoices(active, trackedDone).map((c) => c.id)).toEqual(['r1', 'q1', 'done']);
    const trackedActive = { id: 'r1', actionName: 'Action r1', state: 'running' as const };
    expect(executionChoices(active, trackedActive).map((c) => c.id)).toEqual(['r1', 'q1']);
    expect(executionChoices(active, undefined, undefined)).toHaveLength(2);
  });

  it('prefers the user pick, then the tracked execution, then the first choice', () => {
    const choices = executionChoices(active, trackedDone);
    expect(resolveSelectedId(choices, 'q1', 'done')).toBe('q1');
    expect(resolveSelectedId(choices, 'gone', 'done')).toBe('done');
    expect(resolveSelectedId(choices, undefined, 'unknown')).toBe('r1');
    expect(resolveSelectedId([], undefined, undefined)).toBeUndefined();
  });
});
