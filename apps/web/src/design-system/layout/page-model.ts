// Pure logic of the page frame (docs/design/10-layout-redesign.md §B): page kinds, container
// tiers, remembered layout preferences and the arithmetic of the windowed list. Kept apart from
// the components so it is unit tested without a DOM.

// --- Page kinds ----------------------------------------------------------------------------

/**
 * `flow` pages (Overview, Settings, forms, lists) read top to bottom and scroll inside the page
 * body. `workbench` pages (Terminals, Repository, Files) do not scroll: they split the body into
 * panes and every pane owns its scroll area.
 */
export const PAGE_KINDS = ['flow', 'workbench'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export function isPageKind(value: unknown): value is PageKind {
  return typeof value === 'string' && (PAGE_KINDS as readonly string[]).includes(value);
}

// --- Container tiers -----------------------------------------------------------------------

/** Width of the page container, not of the viewport: the sidebar and panels make it narrower. */
export type ContainerTier = 'xs' | 'narrow' | 'medium' | 'wide';

/** Lower bounds (px) of each tier. Keep in sync with the `@container dwp-page` rules in layout.css. */
export const CONTAINER_BREAKPOINTS = { narrow: 640, medium: 900, wide: 1200 } as const;

export function containerTier(width: number): ContainerTier {
  if (!Number.isFinite(width) || width < CONTAINER_BREAKPOINTS.narrow) return 'xs';
  if (width < CONTAINER_BREAKPOINTS.medium) return 'narrow';
  if (width < CONTAINER_BREAKPOINTS.wide) return 'medium';
  return 'wide';
}

// --- Remembered layout preferences ---------------------------------------------------------

export const LAYOUT_PREFS_KEY = 'dwp.layout.v1';

export type LayoutPrefs = {
  /** Tray (tools row) open/closed, per screen key. */
  tray: Record<string, boolean>;
  /** Share of the first pane (0..1) of a master-detail split, per split key. */
  split: Record<string, number>;
};

export const DEFAULT_LAYOUT_PREFS: LayoutPrefs = { tray: {}, split: {} };

/** Trays start open on wide screens and closed below (docs/10 §B3). */
export const TRAY_OPEN_MIN_VIEWPORT = 1280;

export function defaultTrayOpen(viewportWidth: number): boolean {
  return viewportWidth >= TRAY_OPEN_MIN_VIEWPORT;
}

export const SPLIT_MIN_RATIO = 0.1;
export const SPLIT_MAX_RATIO = 0.9;

export function clampSplitRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(SPLIT_MAX_RATIO, Math.max(SPLIT_MIN_RATIO, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Tolerant: anything unreadable or of the wrong type falls back to the default of that field. */
export function parseLayoutPrefs(raw: string | null | undefined): LayoutPrefs {
  if (!raw) return DEFAULT_LAYOUT_PREFS;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return DEFAULT_LAYOUT_PREFS;
    const tray: Record<string, boolean> = {};
    if (isRecord(value.tray)) {
      for (const [key, open] of Object.entries(value.tray)) {
        if (typeof open === 'boolean') tray[key] = open;
      }
    }
    const split: Record<string, number> = {};
    if (isRecord(value.split)) {
      for (const [key, ratio] of Object.entries(value.split)) {
        if (typeof ratio === 'number' && Number.isFinite(ratio))
          split[key] = clampSplitRatio(ratio);
      }
    }
    return { tray, split };
  } catch {
    return DEFAULT_LAYOUT_PREFS;
  }
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function defaultStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** localStorage can be missing, blocked or throw (private windows): layout still works. */
export function readLayoutPrefs(storage: ReadableStorage | null = defaultStorage()): LayoutPrefs {
  if (!storage) return DEFAULT_LAYOUT_PREFS;
  try {
    return parseLayoutPrefs(storage.getItem(LAYOUT_PREFS_KEY));
  } catch {
    return DEFAULT_LAYOUT_PREFS;
  }
}

export function writeLayoutPrefs(
  prefs: LayoutPrefs,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(LAYOUT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Quota or privacy mode: the choice lasts for this page only.
  }
}

// --- Windowed list (fixed row height) ------------------------------------------------------

export type WindowInput = {
  count: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  /** Extra rows rendered above and below the visible ones. */
  overscan?: number;
};

export type WindowRange = {
  /** First rendered row (inclusive). */
  start: number;
  /** Last rendered row (exclusive). */
  end: number;
  /** Height of the spacer above the first rendered row. */
  offsetTop: number;
  /** Height of the whole list, so the scrollbar is the size of the full data set. */
  totalHeight: number;
};

export const WINDOW_OVERSCAN = 10;

export function computeWindow(input: WindowInput): WindowRange {
  const count = Math.max(0, Math.floor(input.count));
  const rowHeight = Math.max(1, input.rowHeight);
  const overscan = Math.max(0, input.overscan ?? WINDOW_OVERSCAN);
  const totalHeight = count * rowHeight;
  if (count === 0) return { start: 0, end: 0, offsetTop: 0, totalHeight };
  const maxScroll = Math.max(0, totalHeight - Math.max(0, input.viewportHeight));
  const scrollTop = Math.min(
    maxScroll,
    Math.max(0, Number.isFinite(input.scrollTop) ? input.scrollTop : 0),
  );
  const first = Math.floor(scrollTop / rowHeight);
  const visible = Math.ceil(Math.max(0, input.viewportHeight) / rowHeight) + 1;
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, first + visible + overscan);
  return { start, end, offsetTop: start * rowHeight, totalHeight };
}

/**
 * Scroll offset that brings row `index` into view with the least movement (keyboard navigation
 * to a row that is not mounted yet): `index x rowHeight`, never a measured DOM position.
 */
export function scrollTopForIndex(input: {
  index: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  count: number;
}): number {
  const rowHeight = Math.max(1, input.rowHeight);
  const index = Math.min(Math.max(0, input.count - 1), Math.max(0, Math.floor(input.index)));
  const rowTop = index * rowHeight;
  const rowBottom = rowTop + rowHeight;
  if (rowTop < input.scrollTop) return rowTop;
  if (rowBottom > input.scrollTop + input.viewportHeight) return rowBottom - input.viewportHeight;
  return input.scrollTop;
}
