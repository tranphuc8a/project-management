import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';

// Pure logic of the bottom tool panel (tabs, remembered preferences, height, which execution the
// Output tab follows, what the Executions tab lists, tab badge). Kept apart from the components so
// it is unit tested without a DOM.

// --- Tabs --------------------------------------------------------------------------------

export const PANEL_TABS = ['terminals', 'output', 'executions', 'tasks'] as const;
export type PanelTabKey = (typeof PANEL_TABS)[number];

export const PANEL_TAB_LABELS: Record<PanelTabKey, string> = {
  terminals: 'Terminals',
  output: 'Output',
  executions: 'Executions',
  tasks: 'Tasks',
};

export function isPanelTab(value: unknown): value is PanelTabKey {
  return typeof value === 'string' && (PANEL_TABS as readonly string[]).includes(value);
}

/** Roving-tabindex target after an arrow/Home/End key on a tab (wraps around). */
export function nextTabIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

// --- Height ------------------------------------------------------------------------------

export const PANEL_MIN_HEIGHT = 120;
export const PANEL_DEFAULT_HEIGHT = 280;
export const PANEL_STEP = 16;
export const PANEL_BIG_STEP = 64;
/** Room the panel always leaves to the page above it (top bar, status bar and some content). */
export const PANEL_RESERVED_HEIGHT = 240;

export function panelMaxHeight(viewportHeight: number): number {
  return Math.max(PANEL_MIN_HEIGHT, Math.floor(viewportHeight - PANEL_RESERVED_HEIGHT));
}

export function clampPanelHeight(height: number, viewportHeight: number): number {
  if (!Number.isFinite(height)) return PANEL_DEFAULT_HEIGHT;
  return Math.min(panelMaxHeight(viewportHeight), Math.max(PANEL_MIN_HEIGHT, Math.round(height)));
}

/**
 * Height after a key on the resize handle, or null when the key does nothing. The handle sits on
 * the top edge, so "up" makes the panel taller (like moving the separator up).
 */
export function heightAfterKey(
  current: number,
  key: string,
  viewportHeight: number,
  shift = false,
): number | null {
  const step = shift ? PANEL_BIG_STEP : PANEL_STEP;
  if (key === 'ArrowUp') return clampPanelHeight(current + step, viewportHeight);
  if (key === 'ArrowDown') return clampPanelHeight(current - step, viewportHeight);
  if (key === 'Home') return PANEL_MIN_HEIGHT;
  if (key === 'End') return panelMaxHeight(viewportHeight);
  return null;
}

// --- Remembered preferences --------------------------------------------------------------

export type PanelPrefs = {
  open: boolean;
  tab: PanelTabKey;
  height: number;
  /** The Output tab switches to an execution that starts while the panel is open. */
  autoFollow: boolean;
};

export const PANEL_PREFS_KEY = 'dwp.bottomPanel.v1';

export const DEFAULT_PANEL_PREFS: PanelPrefs = {
  open: false,
  tab: 'output',
  height: PANEL_DEFAULT_HEIGHT,
  autoFollow: true,
};

/** Tolerant: anything unreadable or out of range falls back to the default of that field. */
export function parsePanelPrefs(raw: string | null | undefined): PanelPrefs {
  if (!raw) return DEFAULT_PANEL_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof PanelPrefs, unknown>> | null;
    if (typeof value !== 'object' || value === null) return DEFAULT_PANEL_PREFS;
    return {
      open: typeof value.open === 'boolean' ? value.open : DEFAULT_PANEL_PREFS.open,
      tab: isPanelTab(value.tab) ? value.tab : DEFAULT_PANEL_PREFS.tab,
      height:
        typeof value.height === 'number' && Number.isFinite(value.height)
          ? Math.max(PANEL_MIN_HEIGHT, Math.round(value.height))
          : DEFAULT_PANEL_PREFS.height,
      autoFollow:
        typeof value.autoFollow === 'boolean' ? value.autoFollow : DEFAULT_PANEL_PREFS.autoFollow,
    };
  } catch {
    return DEFAULT_PANEL_PREFS;
  }
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

/** localStorage can be missing, blocked or throw (private windows): the panel still works. */
export function readPanelPrefs(storage?: ReadableStorage | null): PanelPrefs {
  try {
    const source = storage ?? (typeof window === 'undefined' ? null : window.localStorage);
    return parsePanelPrefs(source?.getItem(PANEL_PREFS_KEY));
  } catch {
    return DEFAULT_PANEL_PREFS;
  }
}

export function writePanelPrefs(prefs: PanelPrefs, storage?: WritableStorage | null): void {
  try {
    const target = storage ?? (typeof window === 'undefined' ? null : window.localStorage);
    target?.setItem(PANEL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // not remembered; nothing else depends on it
  }
}

// --- Executions: what the panel shows ------------------------------------------------------

export type PanelExecutions = {
  /** `starting` + `running`, most recently started first. */
  running: ExecutionDto[];
  /** In queue order (oldest first). */
  queued: ExecutionDto[];
  /** Finished, most recently finished first. */
  recent: ExecutionDto[];
};

export const RECENT_LIMIT = 6;

const RANK: Record<ExecutionStateDto, number> = {
  pending: 0,
  queued: 1,
  starting: 2,
  running: 3,
  succeeded: 4,
  failed: 4,
  cancelled: 4,
  timed_out: 4,
};

function isFinished(state: ExecutionStateDto): boolean {
  return RANK[state] === 4;
}

/**
 * Combines the queue (queued + running) with the newest history page. An execution only moves
 * forward (queued -> running -> finished), so when the two answers disagree (one fetched a moment
 * later than the other) the more advanced state wins.
 */
export function mergeExecutions(
  queue: ExecutionQueueDto | undefined,
  history: readonly ExecutionDto[] | undefined,
  recentLimit: number = RECENT_LIMIT,
): PanelExecutions {
  const byId = new Map<string, ExecutionDto>();
  for (const execution of [...(queue?.running ?? []), ...(queue?.queued ?? [])]) {
    byId.set(execution.id, execution);
  }
  for (const execution of history ?? []) {
    const known = byId.get(execution.id);
    if (!known || RANK[execution.state] > RANK[known.state]) byId.set(execution.id, execution);
  }
  const all = [...byId.values()];
  const startedAt = (execution: ExecutionDto) => execution.startedAt ?? execution.queuedAt;
  const finishedAt = (execution: ExecutionDto) => execution.endedAt ?? startedAt(execution);
  return {
    running: all
      .filter((e) => e.state === 'starting' || e.state === 'running')
      .sort((a, b) => startedAt(b) - startedAt(a) || a.id.localeCompare(b.id)),
    queued: all
      .filter((e) => e.state === 'queued' || e.state === 'pending')
      .sort((a, b) => a.queuedAt - b.queuedAt || a.id.localeCompare(b.id)),
    recent: all
      .filter((e) => isFinished(e.state))
      .sort((a, b) => finishedAt(b) - finishedAt(a) || a.id.localeCompare(b.id))
      .slice(0, Math.max(0, recentLimit)),
  };
}

export function allExecutions(data: PanelExecutions): ExecutionDto[] {
  return [...data.running, ...data.queued, ...data.recent];
}

/** Tab badge: how many executions are running, as text plus a spoken alternative. */
export function runningBadge(
  data: PanelExecutions | null | undefined,
): { text: string; spoken: string } | null {
  const count = data?.running.length ?? 0;
  if (count === 0) return null;
  return { text: count > 99 ? '99+' : String(count), spoken: `${count} đang chạy` };
}

// --- Output tab: which execution it shows ---------------------------------------------------

/** The running execution started last, else the first in the queue, else the last finished one. */
export function pickDefaultExecution(data: PanelExecutions): ExecutionDto | null {
  return data.running[0] ?? data.queued[0] ?? data.recent[0] ?? null;
}

/** The followed execution if the panel still knows it, otherwise the default one. */
export function resolveSelection(
  data: PanelExecutions | null | undefined,
  followId: string | null,
): ExecutionDto | null {
  if (!data) return null;
  if (followId !== null) {
    const found = allExecutions(data).find((execution) => execution.id === followId);
    if (found) return found;
  }
  return pickDefaultExecution(data);
}

export type FollowState = {
  /** Ids already seen; null until the first complete answer (so existing runs are not "new"). */
  seen: ReadonlySet<string> | null;
  followId: string | null;
};

export const INITIAL_FOLLOW: FollowState = { seen: null, followId: null };

/**
 * Moves the followed execution to one that just started (running first, else queued) when
 * auto-follow is on. Existing executions at the first answer never count as new. `data` is null
 * while loading: nothing changes.
 */
export function advanceFollow(
  state: FollowState,
  data: PanelExecutions | null,
  autoFollow: boolean,
): FollowState {
  if (!data) return state;
  const ids = allExecutions(data).map((execution) => execution.id);
  if (state.seen === null) {
    return {
      seen: new Set(ids),
      followId: state.followId ?? pickDefaultExecution(data)?.id ?? null,
    };
  }
  const seen = state.seen;
  const fresh = [...data.running, ...data.queued].filter((execution) => !seen.has(execution.id));
  const nextSeen = ids.every((id) => seen.has(id)) ? seen : new Set([...seen, ...ids]);
  const target = fresh.find((e) => e.state !== 'queued') ?? fresh[0];
  const followId = autoFollow && target ? target.id : state.followId;
  if (nextSeen === seen && followId === state.followId) return state;
  return { seen: nextSeen, followId };
}
