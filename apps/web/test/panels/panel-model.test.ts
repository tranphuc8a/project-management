import { describe, expect, it } from 'vitest';
import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';
import {
  advanceFollow,
  clampPanelHeight,
  clampPanelRatio,
  DEFAULT_PANEL_PREFS,
  estimateColumnHeight,
  heightAfterKey,
  heightToRatio,
  INITIAL_FOLLOW,
  mergeExecutions,
  migratePanelPrefsV1,
  PAGE_BAR_HEIGHT,
  PAGE_MIN,
  PANEL_DEFAULT_RATIO,
  PANEL_FLOOR_HEIGHT,
  PANEL_MIN_HEIGHT,
  PANEL_PREFS_KEY,
  PANEL_PREFS_KEY_V1,
  panelBounds,
  parsePanelPrefs,
  pickDefaultExecution,
  ratioToHeight,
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

describe('panel bounds', () => {
  it('leaves the page its bar plus PAGE_MIN of body, whatever the window height', () => {
    // 1280x720: the column is 720 - 64.
    expect(estimateColumnHeight(720)).toBe(656);
    const bounds = panelBounds(656, 720);
    expect(bounds).toEqual({ min: PANEL_MIN_HEIGHT, max: 656 - PAGE_BAR_HEIGHT - PAGE_MIN });
    expect(656 - bounds.max - PAGE_BAR_HEIGHT).toBe(PAGE_MIN);
    // A tall window gives a taller panel, never a page body below PAGE_MIN.
    const tall = panelBounds(1016, 1080);
    expect(1016 - tall.max - PAGE_BAR_HEIGHT).toBe(PAGE_MIN);
  });

  it('takes the open tools row off the panel limit so the body still keeps PAGE_MIN (AC-2)', () => {
    // Projects at 1280x720: the 37px tools row is open. Without the reserve the body was 283px.
    const tray = 37;
    const without = panelBounds(656, 720);
    const withTray = panelBounds(656, 720, undefined, tray);
    expect(withTray.max).toBe(without.max - tray);
    expect(656 - withTray.max - PAGE_BAR_HEIGHT - tray).toBe(PAGE_MIN);
    // A closed row (0) and a negative reading change nothing.
    expect(panelBounds(656, 720, undefined, 0)).toEqual(without);
    expect(panelBounds(656, 720, undefined, -5)).toEqual(without);
    // The window under 600px keeps its own 40% rule.
    expect(panelBounds(436, 500, undefined, tray).max).toBe(Math.floor(436 * 0.4));
  });

  it('keeps the page reachable on 1024x600 even when dragged to the limit', () => {
    const bounds = panelBounds(536, 600);
    expect(536 - bounds.max - PAGE_BAR_HEIGHT).toBeGreaterThanOrEqual(PAGE_MIN);
    expect(bounds.max).toBeGreaterThanOrEqual(bounds.min);
  });

  it('caps the panel at 40% of the column on a window shorter than 600px', () => {
    const bounds = panelBounds(436, 500);
    expect(bounds.max).toBe(Math.floor(436 * 0.4));
  });

  it('shrinks the minimum instead of covering the page on a tiny window', () => {
    const bounds = panelBounds(300, 364);
    expect(bounds.max).toBe(120);
    const tiny = panelBounds(120, 184);
    expect(tiny.max).toBe(PANEL_FLOOR_HEIGHT);
    expect(tiny.min).toBe(PANEL_FLOOR_HEIGHT);
  });

  it('clamps heights and tolerates garbage', () => {
    const bounds = panelBounds(656, 720);
    expect(clampPanelHeight(10, bounds)).toBe(bounds.min);
    expect(clampPanelHeight(9999, bounds)).toBe(bounds.max);
    expect(clampPanelHeight(200.4, bounds)).toBe(200);
    expect(clampPanelHeight(Number.NaN, bounds)).toBe(bounds.min);
  });
});

describe('panel ratio', () => {
  const column = 656;
  const bounds = panelBounds(column, 720);

  it('opens at about 30% of the column and leaves 400px of page body at 1280x720 (AC-2)', () => {
    const height = ratioToHeight(PANEL_DEFAULT_RATIO, column, bounds);
    expect(height).toBe(197);
    expect(column - height - PAGE_BAR_HEIGHT).toBeGreaterThanOrEqual(400);
  });

  it('turns the same ratio into a proportional height on another window', () => {
    const big = panelBounds(1016, 1080);
    expect(ratioToHeight(0.3, 1016, big)).toBe(305);
  });

  it('clamps a ratio that would cover the page (smaller window than when it was saved)', () => {
    expect(ratioToHeight(0.8, column, bounds)).toBe(bounds.max);
    expect(ratioToHeight(0.1, column, bounds)).toBe(bounds.min);
  });

  it('round-trips a pixel height through the ratio within a pixel', () => {
    for (const height of [120, 197, 250, 300]) {
      const back = ratioToHeight(heightToRatio(height, column), column, bounds);
      expect(Math.abs(back - height)).toBeLessThanOrEqual(1);
    }
  });

  it('falls back to the default ratio for nonsense', () => {
    expect(heightToRatio(100, 0)).toBe(PANEL_DEFAULT_RATIO);
    expect(clampPanelRatio(Number.NaN)).toBe(PANEL_DEFAULT_RATIO);
    expect(clampPanelRatio(5)).toBe(0.8);
    expect(clampPanelRatio(-1)).toBe(0.1);
  });
});

describe('heightAfterKey', () => {
  const bounds = panelBounds(656, 720);

  it('grows with Up, shrinks with Down, big steps with Shift, and jumps with Home/End', () => {
    expect(heightAfterKey(200, 'ArrowUp', bounds)).toBe(216);
    expect(heightAfterKey(200, 'ArrowDown', bounds)).toBe(184);
    expect(heightAfterKey(200, 'ArrowUp', bounds, true)).toBe(264);
    expect(heightAfterKey(200, 'Home', bounds)).toBe(bounds.min);
    expect(heightAfterKey(200, 'End', bounds)).toBe(bounds.max);
  });

  it('stays inside the bounds and ignores other keys', () => {
    expect(heightAfterKey(bounds.max, 'ArrowUp', bounds)).toBe(bounds.max);
    expect(heightAfterKey(bounds.min, 'ArrowDown', bounds)).toBe(bounds.min);
    expect(heightAfterKey(200, 'a', bounds)).toBeNull();
  });
});

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('remembered preferences (v2)', () => {
  it('uses the defaults for missing, broken or out-of-range data', () => {
    expect(parsePanelPrefs(null)).toEqual(DEFAULT_PANEL_PREFS);
    expect(parsePanelPrefs('{not json')).toEqual(DEFAULT_PANEL_PREFS);
    expect(parsePanelPrefs('[]')).toEqual(DEFAULT_PANEL_PREFS);
    const parsed = parsePanelPrefs(
      JSON.stringify({ open: 'yes', tab: 'nope', ratio: 'big', maximized: 1, autoFollow: 0 }),
    );
    expect(parsed).toEqual(DEFAULT_PANEL_PREFS);
    expect(parsePanelPrefs(JSON.stringify({ ratio: 7 })).ratio).toBe(0.8);
    expect(parsePanelPrefs(JSON.stringify({ ratio: 0.45 })).ratio).toBe(0.45);
  });

  it('keeps open, tab, ratio, maximized and autoFollow', () => {
    const prefs = {
      open: true,
      tab: 'tasks' as const,
      ratio: 0.42,
      maximized: true,
      autoFollow: false,
    };
    expect(parsePanelPrefs(JSON.stringify(prefs))).toEqual(prefs);
  });

  it('writes under the v2 key and reads it back', () => {
    const storage = memoryStorage();
    const prefs = { ...DEFAULT_PANEL_PREFS, open: true, ratio: 0.5 };
    writePanelPrefs(prefs, storage);
    expect(storage.getItem(PANEL_PREFS_KEY)).not.toBeNull();
    expect(readPanelPrefs(storage, 656)).toEqual(prefs);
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

describe('migration v1 -> v2', () => {
  const v1 = (height: number) =>
    JSON.stringify({ open: true, tab: 'executions', height, autoFollow: false });

  it('turns a resized pixel height into a ratio of the column', () => {
    const migrated = migratePanelPrefsV1(v1(328), 656);
    expect(migrated).toEqual({
      open: true,
      tab: 'executions',
      ratio: 0.5,
      maximized: false,
      autoFollow: false,
    });
  });

  it('treats the old default (280px) as "never resized" and uses the new default ratio', () => {
    expect(migratePanelPrefsV1(v1(280), 656)?.ratio).toBe(PANEL_DEFAULT_RATIO);
  });

  it('clamps an absurd old height and ignores unreadable data', () => {
    expect(migratePanelPrefsV1(v1(5000), 656)?.ratio).toBe(0.8);
    expect(migratePanelPrefsV1('nope', 656)).toBeNull();
    expect(migratePanelPrefsV1(null, 656)).toBeNull();
    expect(migratePanelPrefsV1(v1(400), 0)?.ratio).toBe(PANEL_DEFAULT_RATIO);
  });

  it('reads v1 when there is no v2, prefers v2 once it exists', () => {
    const storage = memoryStorage({ [PANEL_PREFS_KEY_V1]: v1(328) });
    expect(readPanelPrefs(storage, 656).ratio).toBe(0.5);
    writePanelPrefs({ ...DEFAULT_PANEL_PREFS, ratio: 0.2 }, storage);
    expect(readPanelPrefs(storage, 656).ratio).toBe(0.2);
  });
});
