import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';
import { labelTable, translate } from '../i18n';

// Pure logic of the bottom tool panel (tabs, remembered preferences, height, which execution the
// Output tab follows, what the Executions tab lists, tab badge). Kept apart from the components so
// it is unit tested without a DOM.

// --- Tabs --------------------------------------------------------------------------------

export const PANEL_TABS = ['terminals', 'output', 'executions', 'tasks'] as const;
export type PanelTabKey = (typeof PANEL_TABS)[number];

/** Translated when read (the nouns stay English in Vietnamese, see docs/design/12-glossary.md). */
export const PANEL_TAB_LABELS: Record<PanelTabKey, string> = labelTable({
  terminals: 'panel.tab.terminals',
  output: 'panel.tab.output',
  executions: 'panel.tab.executions',
  tasks: 'panel.tab.tasks',
});

export function isPanelTab(value: unknown): value is PanelTabKey {
  return typeof value === 'string' && (PANEL_TABS as readonly string[]).includes(value);
}

// --- Height ------------------------------------------------------------------------------
//
// The panel stores a RATIO of the content column (the area between the top bar and the status
// bar), not pixels: the same preference then fits a 600px laptop and a 1440p monitor. The pixel
// height is derived and always clamped so the page above keeps PAGE_MIN px of body.

export const PANEL_MIN_HEIGHT = 120;
/** Absolute floor, only reached when the window is so short that even 120px would hide the page. */
export const PANEL_FLOOR_HEIGHT = 64;
export const PANEL_DEFAULT_RATIO = 0.3;
/** Sanity limits of a stored ratio; the real limits come from `panelBounds`. */
export const PANEL_RATIO_MIN = 0.1;
export const PANEL_RATIO_MAX = 0.8;
export const PANEL_STEP = 16;
export const PANEL_BIG_STEP = 64;
/** Body of the page (below its bar) that the docked panel never takes away. */
export const PAGE_MIN = 320;
/** Height of the page bar above the body (`--dwp-bar-height`). */
export const PAGE_BAR_HEIGHT = 36;
/** Below this window height the panel takes at most `SHORT_VIEWPORT_MAX_RATIO` of the column. */
export const SHORT_VIEWPORT = 600;
export const SHORT_VIEWPORT_MAX_RATIO = 0.4;
/** Top bar (40) + status bar (24): the column is the window minus these, until it is measured. */
export const SHELL_CHROME_HEIGHT = 64;

export type PanelBounds = { min: number; max: number };

/** Column height to use before it is measured (first render, jsdom). */
export function estimateColumnHeight(viewportHeight: number): number {
  return Math.max(0, Math.floor(viewportHeight - SHELL_CHROME_HEIGHT));
}

/**
 * Smallest and largest height of the docked panel in a column `columnHeight` px tall: the page
 * keeps its bar, its open tools row (`reservedHeight`, 0 when closed) plus `pageMin` px of body;
 * on a window under 600px the panel takes at most 40%.
 */
export function panelBounds(
  columnHeight: number,
  viewportHeight: number = columnHeight + SHELL_CHROME_HEIGHT,
  pageMin: number = PAGE_MIN,
  reservedHeight = 0,
): PanelBounds {
  // A window under 600px cannot give the page 320px and the panel a useful size at once: there
  // the panel takes at most 40% of the column instead.
  const max = Math.max(
    PANEL_FLOOR_HEIGHT,
    viewportHeight < SHORT_VIEWPORT
      ? Math.floor(columnHeight * SHORT_VIEWPORT_MAX_RATIO)
      : Math.floor(columnHeight - PAGE_BAR_HEIGHT - Math.max(0, reservedHeight) - pageMin),
  );
  return { min: Math.min(PANEL_MIN_HEIGHT, max), max };
}

export function clampPanelHeight(height: number, bounds: PanelBounds): number {
  if (!Number.isFinite(height)) return bounds.min;
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(height)));
}

export function clampPanelRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return PANEL_DEFAULT_RATIO;
  return Math.min(PANEL_RATIO_MAX, Math.max(PANEL_RATIO_MIN, Math.round(ratio * 1000) / 1000));
}

export function ratioToHeight(ratio: number, columnHeight: number, bounds: PanelBounds): number {
  return clampPanelHeight(clampPanelRatio(ratio) * columnHeight, bounds);
}

export function heightToRatio(height: number, columnHeight: number): number {
  if (!(columnHeight > 0)) return PANEL_DEFAULT_RATIO;
  return clampPanelRatio(height / columnHeight);
}

/**
 * Height after a key on the resize handle, or null when the key does nothing. The handle sits on
 * the top edge, so "up" makes the panel taller (like moving the separator up).
 */
export function heightAfterKey(
  current: number,
  key: string,
  bounds: PanelBounds,
  shift = false,
): number | null {
  const step = shift ? PANEL_BIG_STEP : PANEL_STEP;
  if (key === 'ArrowUp') return clampPanelHeight(current + step, bounds);
  if (key === 'ArrowDown') return clampPanelHeight(current - step, bounds);
  if (key === 'Home') return bounds.min;
  if (key === 'End') return bounds.max;
  return null;
}

// --- Remembered preferences --------------------------------------------------------------

export type PanelPrefs = {
  open: boolean;
  tab: PanelTabKey;
  /** Share of the content column the docked panel takes (see `panelBounds` for the real limits). */
  ratio: number;
  /** The panel fills the whole column and the page is hidden (not unmounted). */
  maximized: boolean;
  /** The Output tab switches to an execution that starts while the panel is open. */
  autoFollow: boolean;
};

export const PANEL_PREFS_KEY = 'dwp.bottomPanel.v2';
/** v1 stored the height in px; it is read once and converted (see `migratePanelPrefsV1`). */
export const PANEL_PREFS_KEY_V1 = 'dwp.bottomPanel.v1';
/** The default height of v1: someone who never resized gets the new default ratio instead. */
const V1_DEFAULT_HEIGHT = 280;

export const DEFAULT_PANEL_PREFS: PanelPrefs = {
  open: false,
  tab: 'output',
  ratio: PANEL_DEFAULT_RATIO,
  maximized: false,
  autoFollow: true,
};

function parseObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function commonPrefs(value: Record<string, unknown>) {
  return {
    open: typeof value.open === 'boolean' ? value.open : DEFAULT_PANEL_PREFS.open,
    tab: isPanelTab(value.tab) ? value.tab : DEFAULT_PANEL_PREFS.tab,
    autoFollow:
      typeof value.autoFollow === 'boolean' ? value.autoFollow : DEFAULT_PANEL_PREFS.autoFollow,
  };
}

/** Tolerant: anything unreadable or out of range falls back to the default of that field. */
export function parsePanelPrefs(raw: string | null | undefined): PanelPrefs {
  const value = parseObject(raw);
  if (!value) return DEFAULT_PANEL_PREFS;
  return {
    ...commonPrefs(value),
    ratio:
      typeof value.ratio === 'number' && Number.isFinite(value.ratio)
        ? clampPanelRatio(value.ratio)
        : DEFAULT_PANEL_PREFS.ratio,
    maximized: typeof value.maximized === 'boolean' ? value.maximized : false,
  };
}

/**
 * `dwp.bottomPanel.v1` (height in px) to the ratio model. `referenceHeight` is the column height
 * at that moment; the old default of 280px counts as "never resized" and becomes the new default.
 */
export function migratePanelPrefsV1(
  raw: string | null | undefined,
  referenceHeight: number,
): PanelPrefs | null {
  const value = parseObject(raw);
  if (!value) return null;
  const height = value.height;
  const ratio =
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height !== V1_DEFAULT_HEIGHT &&
    referenceHeight > 0
      ? heightToRatio(height, referenceHeight)
      : DEFAULT_PANEL_PREFS.ratio;
  return { ...commonPrefs(value), ratio, maximized: false };
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

/**
 * localStorage can be missing, blocked or throw (private windows): the panel still works. Reads
 * v2, else migrates v1 (`referenceHeight` = column height used to turn its px into a ratio).
 */
export function readPanelPrefs(
  storage?: ReadableStorage | null,
  referenceHeight: number = typeof window === 'undefined'
    ? 0
    : estimateColumnHeight(window.innerHeight),
): PanelPrefs {
  try {
    const source = storage ?? (typeof window === 'undefined' ? null : window.localStorage);
    const current = source?.getItem(PANEL_PREFS_KEY);
    if (current) return parsePanelPrefs(current);
    return (
      migratePanelPrefsV1(source?.getItem(PANEL_PREFS_KEY_V1), referenceHeight) ??
      DEFAULT_PANEL_PREFS
    );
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
  return {
    text: count > 99 ? '99+' : String(count),
    spoken: translate('panel.badge.running', { n: count }),
  };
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
