import { describe, expect, it } from 'vitest';
import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';
import {
  advanceFollow,
  clampPanelHeight,
  DEFAULT_PANEL_PREFS,
  heightAfterKey,
  INITIAL_FOLLOW,
  mergeExecutions,
  nextTabIndex,
  PANEL_DEFAULT_HEIGHT,
  PANEL_MIN_HEIGHT,
  PANEL_PREFS_KEY,
  panelMaxHeight,
  parsePanelPrefs,
  pickDefaultExecution,
  readPanelPrefs,
  resolveSelection,
  runningBadge,
  writePanelPrefs,
} from '../../src/panels/panel-model';

function execution(
  id: string,
  state: ExecutionStateDto,
  patch: Partial<ExecutionDto> = {},
): ExecutionDto {
  return {
    id,
    projectId: 'p1',
    actionId: 'a1',
    actionName: 'Run',
    rerunOf: null,
    state,
    attempt: 1,
    maxAttempts: 1,
    exitCode: null,
    signal: null,
    timeoutMs: null,
    command: { executable: 'npm', args: [], cwd: '/w', useShell: false },
    queuedAt: 1000,
    startedAt: null,
    endedAt: null,
    durationMs: null,
    ...patch,
  };
}

const queue = (running: ExecutionDto[], queued: ExecutionDto[] = []): ExecutionQueueDto => ({
  running,
  queued,
});

describe('mergeExecutions', () => {
  it('orders running newest-started first, queued FIFO, recent newest-finished first', () => {
    const merged = mergeExecutions(
      queue(
        [
          execution('r1', 'running', { startedAt: 2000 }),
          execution('r2', 'starting', { startedAt: 3000 }),
        ],
        [
          execution('q2', 'queued', { queuedAt: 2500 }),
          execution('q1', 'queued', { queuedAt: 1500 }),
        ],
      ),
      [
        execution('f1', 'succeeded', { startedAt: 100, endedAt: 900 }),
        execution('f2', 'failed', { startedAt: 100, endedAt: 950 }),
      ],
    );
    expect(merged.running.map((e) => e.id)).toEqual(['r2', 'r1']);
    expect(merged.queued.map((e) => e.id)).toEqual(['q1', 'q2']);
    expect(merged.recent.map((e) => e.id)).toEqual(['f2', 'f1']);
  });

  it('lets the more advanced state win when the queue and history disagree', () => {
    const merged = mergeExecutions(queue([execution('x', 'running', { startedAt: 5 })]), [
      execution('x', 'succeeded', { startedAt: 5, endedAt: 9 }),
      execution('y', 'queued'),
    ]);
    expect(merged.running).toEqual([]);
    expect(merged.recent.map((e) => e.id)).toEqual(['x']);
    // an active execution only the history knows about is still listed
    expect(merged.queued.map((e) => e.id)).toEqual(['y']);
  });

  it('never moves a finished execution back to active', () => {
    const merged = mergeExecutions(queue([], []), [execution('x', 'failed', { endedAt: 3 })]);
    expect(merged.recent).toHaveLength(1);
  });

  it('caps the recent rows and tolerates a missing source', () => {
    const history = Array.from({ length: 10 }, (_, i) =>
      execution(`f${i}`, 'succeeded', { endedAt: i }),
    );
    expect(mergeExecutions(undefined, history, 3).recent.map((e) => e.id)).toEqual([
      'f9',
      'f8',
      'f7',
    ]);
    expect(mergeExecutions(queue([execution('r', 'running')]), undefined).running).toHaveLength(1);
  });
});

describe('default selection', () => {
  const data = mergeExecutions(
    queue(
      [
        execution('r1', 'running', { startedAt: 10 }),
        execution('r2', 'running', { startedAt: 20 }),
      ],
      [execution('q', 'queued')],
    ),
    [execution('f', 'succeeded', { endedAt: 5 })],
  );

  it('prefers the running execution started last', () => {
    expect(pickDefaultExecution(data)?.id).toBe('r2');
  });

  it('falls back to the queue head, then to the most recently finished one', () => {
    const noRunning = mergeExecutions(queue([], [execution('q', 'queued')]), [
      execution('f', 'failed', { endedAt: 5 }),
    ]);
    expect(pickDefaultExecution(noRunning)?.id).toBe('q');
    const onlyFinished = mergeExecutions(undefined, [
      execution('old', 'succeeded', { endedAt: 1 }),
      execution('new', 'succeeded', { endedAt: 9 }),
    ]);
    expect(pickDefaultExecution(onlyFinished)?.id).toBe('new');
    expect(pickDefaultExecution(mergeExecutions(undefined, []))).toBeNull();
  });

  it('keeps the followed execution while it is known, else uses the default', () => {
    expect(resolveSelection(data, 'f')?.id).toBe('f');
    expect(resolveSelection(data, 'gone')?.id).toBe('r2');
    expect(resolveSelection(data, null)?.id).toBe('r2');
    expect(resolveSelection(null, 'f')).toBeNull();
  });
});

describe('advanceFollow', () => {
  const at = (...executions: ExecutionDto[]) =>
    mergeExecutions(
      queue(
        executions.filter((e) => e.state === 'running' || e.state === 'starting'),
        [],
      ),
      executions.filter((e) => e.state === 'queued' || e.state === 'succeeded'),
    );

  it('does nothing while loading', () => {
    expect(advanceFollow(INITIAL_FOLLOW, null, true)).toBe(INITIAL_FOLLOW);
  });

  it('seeds from the first answer without treating existing runs as new', () => {
    const first = advanceFollow(
      INITIAL_FOLLOW,
      at(execution('a', 'running', { startedAt: 1 })),
      true,
    );
    expect(first.followId).toBe('a');
    expect([...(first.seen ?? [])]).toEqual(['a']);
  });

  it('follows an execution that starts later when auto-follow is on', () => {
    const first = advanceFollow(
      INITIAL_FOLLOW,
      at(execution('a', 'running', { startedAt: 1 })),
      true,
    );
    const next = advanceFollow(
      first,
      at(execution('a', 'running', { startedAt: 1 }), execution('b', 'running', { startedAt: 2 })),
      true,
    );
    expect(next.followId).toBe('b');
  });

  it('keeps the current execution when auto-follow is off, but still remembers the new one', () => {
    const first = advanceFollow(
      INITIAL_FOLLOW,
      at(execution('a', 'running', { startedAt: 1 })),
      false,
    );
    const next = advanceFollow(
      first,
      at(execution('a', 'running', { startedAt: 1 }), execution('b', 'running', { startedAt: 2 })),
      false,
    );
    expect(next.followId).toBe('a');
    expect(next.seen?.has('b')).toBe(true);
    // turning it on later does not retroactively jump to b
    const later = advanceFollow(
      next,
      at(execution('a', 'running', { startedAt: 1 }), execution('b', 'running', { startedAt: 2 })),
      true,
    );
    expect(later.followId).toBe('a');
  });

  it('prefers a new running execution over a new queued one and returns the same state when unchanged', () => {
    const first = advanceFollow(INITIAL_FOLLOW, at(), true);
    const next = advanceFollow(
      first,
      mergeExecutions(
        queue([execution('r', 'running', { startedAt: 3 })], [execution('q', 'queued')]),
        [],
      ),
      true,
    );
    expect(next.followId).toBe('r');
    expect(
      advanceFollow(
        next,
        mergeExecutions(queue([execution('r', 'running')], [execution('q', 'queued')]), []),
        true,
      ),
    ).toBe(next);
  });

  it('keeps a manual choice until something new starts', () => {
    const first = advanceFollow(
      INITIAL_FOLLOW,
      at(execution('a', 'running', { startedAt: 1 })),
      true,
    );
    const manual = { ...first, followId: 'old' };
    expect(
      advanceFollow(manual, at(execution('a', 'running', { startedAt: 1 })), true).followId,
    ).toBe('old');
  });
});

describe('runningBadge', () => {
  it('is absent without running executions and has a spoken text otherwise', () => {
    expect(runningBadge(null)).toBeNull();
    expect(runningBadge(mergeExecutions(queue([], [execution('q', 'queued')]), []))).toBeNull();
    expect(
      runningBadge(
        mergeExecutions(queue([execution('a', 'running'), execution('b', 'starting')]), []),
      ),
    ).toEqual({ text: '2', spoken: '2 đang chạy' });
  });

  it('caps the visible count', () => {
    const many = Array.from({ length: 120 }, (_, i) => execution(`r${i}`, 'running'));
    expect(runningBadge(mergeExecutions(queue(many), []))?.text).toBe('99+');
  });
});

describe('panel height', () => {
  it('clamps between the minimum and what leaves room for the page', () => {
    expect(clampPanelHeight(10, 900)).toBe(PANEL_MIN_HEIGHT);
    expect(clampPanelHeight(5000, 900)).toBe(panelMaxHeight(900));
    expect(clampPanelHeight(300, 900)).toBe(300);
    expect(clampPanelHeight(Number.NaN, 900)).toBe(PANEL_DEFAULT_HEIGHT);
    expect(panelMaxHeight(200)).toBe(PANEL_MIN_HEIGHT);
  });

  it('maps keys to heights: up grows, down shrinks, Home/End jump', () => {
    expect(heightAfterKey(300, 'ArrowUp', 900)).toBe(316);
    expect(heightAfterKey(300, 'ArrowDown', 900)).toBe(284);
    expect(heightAfterKey(300, 'ArrowUp', 900, true)).toBe(364);
    expect(heightAfterKey(125, 'ArrowDown', 900)).toBe(PANEL_MIN_HEIGHT);
    expect(heightAfterKey(300, 'Home', 900)).toBe(PANEL_MIN_HEIGHT);
    expect(heightAfterKey(300, 'End', 900)).toBe(panelMaxHeight(900));
    expect(heightAfterKey(300, 'a', 900)).toBeNull();
  });
});

describe('tabs', () => {
  it('wraps arrow keys and supports Home/End', () => {
    expect(nextTabIndex(3, 4, 'ArrowRight')).toBe(0);
    expect(nextTabIndex(0, 4, 'ArrowLeft')).toBe(3);
    expect(nextTabIndex(2, 4, 'Home')).toBe(0);
    expect(nextTabIndex(0, 4, 'End')).toBe(3);
    expect(nextTabIndex(0, 4, 'x')).toBeNull();
  });
});

describe('remembered preferences', () => {
  it('round-trips and falls back field by field', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    const prefs = { open: true, tab: 'tasks' as const, height: 333, autoFollow: false };
    writePanelPrefs(prefs, storage);
    expect(store.has(PANEL_PREFS_KEY)).toBe(true);
    expect(readPanelPrefs(storage)).toEqual(prefs);
    expect(parsePanelPrefs('{"open":"yes","tab":"nope","height":"tall","autoFollow":1}')).toEqual(
      DEFAULT_PANEL_PREFS,
    );
    expect(parsePanelPrefs('{"height":20}').height).toBe(PANEL_MIN_HEIGHT);
    expect(parsePanelPrefs('not json')).toEqual(DEFAULT_PANEL_PREFS);
    expect(parsePanelPrefs(null)).toEqual(DEFAULT_PANEL_PREFS);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readPanelPrefs(broken)).toEqual(DEFAULT_PANEL_PREFS);
    expect(() => writePanelPrefs(DEFAULT_PANEL_PREFS, broken)).not.toThrow();
  });
});
