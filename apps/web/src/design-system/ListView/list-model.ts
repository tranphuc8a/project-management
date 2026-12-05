// Pure logic of the shared list frame (view mode, density, pagination, URL and persistence).
// No React here so it can be unit-tested without a DOM.

import { labelTable } from '../../i18n/labels';

export const VIEW_MODES = ['grid', 'list', 'detail'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export const LIST_SIZES = ['small', 'normal', 'large', 'huge'] as const;
export type ListSize = (typeof LIST_SIZES)[number];

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

/** At or below this width a wide table does not fit: the detail view falls back to rows. */
export const NARROW_MAX_WIDTH = 768;

/** Translated when read, so `viewModeLabels[mode]` follows the language in effect. */
export const viewModeLabels: Record<ViewMode, string> = labelTable({
  grid: 'list.mode.grid',
  list: 'list.mode.list',
  detail: 'list.mode.detail',
});

export const listSizeLabels: Record<ListSize, string> = labelTable({
  small: 'list.size.small',
  normal: 'list.size.normal',
  large: 'list.size.large',
  huge: 'list.size.huge',
});

export type ListFilters = Readonly<Record<string, string>>;

export type ListViewState = {
  mode: ViewMode;
  size: ListSize;
  page: number;
  pageSize: number;
  search: string;
  /** Screen-specific filters, sort and grouping; '' / missing means "not set". */
  filters: ListFilters;
};

export type ListViewDefaults = {
  mode: ViewMode;
  size: ListSize;
  pageSize: number;
  filters: ListFilters;
  /** View modes the screen can render; the first one is the fallback. */
  modes: readonly ViewMode[];
};

export type ListViewDefaultsInput = Partial<ListViewDefaults>;

export function resolveDefaults(input: ListViewDefaultsInput = {}): ListViewDefaults {
  const modes = input.modes && input.modes.length > 0 ? input.modes : VIEW_MODES;
  const mode = input.mode && modes.includes(input.mode) ? input.mode : (modes[0] ?? 'list');
  return {
    mode,
    size: input.size ?? 'normal',
    pageSize: normalizePageSize(input.pageSize),
    filters: input.filters ?? {},
    modes,
  };
}

// --- Guards -------------------------------------------------------------------------------

export const isViewMode = (value: unknown): value is ViewMode =>
  typeof value === 'string' && (VIEW_MODES as readonly string[]).includes(value);

export const isListSize = (value: unknown): value is ListSize =>
  typeof value === 'string' && (LIST_SIZES as readonly string[]).includes(value);

export function normalizePageSize(value: unknown, fallback: number = DEFAULT_PAGE_SIZE): number {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && (PAGE_SIZES as readonly number[]).includes(number)
    ? number
    : fallback;
}

function normalizePage(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number >= 1 ? number : 1;
}

// --- Mode resolution and density tokens -----------------------------------------------------

/** The mode actually drawn: a wide table becomes rows on narrow viewports. */
export function effectiveMode(
  mode: ViewMode,
  narrow: boolean,
  allowed: readonly ViewMode[] = VIEW_MODES,
): ViewMode {
  const candidate = allowed.includes(mode) ? mode : (allowed[0] ?? 'list');
  if (!narrow || candidate !== 'detail') return candidate;
  if (allowed.includes('list')) return 'list';
  return allowed.includes('grid') ? 'grid' : candidate;
}

export type SizeScale = {
  /** Card minimum width, in multiples of --dwp-space-8. */
  cardUnits: number;
  /** Row minimum height, in multiples of --dwp-space-1. */
  rowUnits: number;
  /** Avatar / icon edge, in multiples of --dwp-space-1. */
  iconUnits: number;
  /** Cell and card padding token. */
  padding: 'space-2' | 'space-3' | 'space-4' | 'space-6';
  gap: 'space-1' | 'space-2' | 'space-3' | 'space-4';
  /** Text size token. */
  font: 'font-size-meta' | 'font-size-body' | 'font-size-subhead' | 'font-size-section';
};

export const sizeScales: Record<ListSize, SizeScale> = {
  small: {
    cardUnits: 5,
    rowUnits: 8,
    iconUnits: 5,
    padding: 'space-2',
    gap: 'space-1',
    font: 'font-size-meta',
  },
  normal: {
    cardUnits: 7,
    rowUnits: 10,
    iconUnits: 6,
    padding: 'space-3',
    gap: 'space-2',
    font: 'font-size-body',
  },
  large: {
    cardUnits: 9,
    rowUnits: 14,
    iconUnits: 8,
    padding: 'space-4',
    gap: 'space-3',
    font: 'font-size-subhead',
  },
  huge: {
    cardUnits: 12,
    rowUnits: 18,
    iconUnits: 12,
    padding: 'space-6',
    gap: 'space-4',
    font: 'font-size-section',
  },
};

export type ListSizeVars = Record<`--dwp-lv-${string}`, string>;

/** Density as CSS variables built only from `--dwp-*` tokens (no literal pixel values). */
export function listSizeVars(size: ListSize): ListSizeVars {
  const scale = sizeScales[size];
  return {
    '--dwp-lv-card-min': `calc(var(--dwp-space-8) * ${scale.cardUnits})`,
    '--dwp-lv-row-height': `calc(var(--dwp-space-1) * ${scale.rowUnits})`,
    '--dwp-lv-icon': `calc(var(--dwp-space-1) * ${scale.iconUnits})`,
    '--dwp-lv-pad': `var(--dwp-${scale.padding})`,
    '--dwp-lv-gap': `var(--dwp-${scale.gap})`,
    '--dwp-lv-font': `var(--dwp-${scale.font})`,
  };
}

/** Large and huge cards have room for the secondary details (description, port, timestamps). */
export const showsRichDetails = (size: ListSize): boolean => size === 'large' || size === 'huge';
/** Small cards drop everything but the identity line. */
export const isCompactSize = (size: ListSize): boolean => size === 'small';

// --- Pagination -----------------------------------------------------------------------------

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

export function clampPage(page: number, total: number, pageSize: number): number {
  return Math.min(Math.max(1, Math.trunc(page) || 1), pageCount(total, pageSize));
}

export type Paged<T> = {
  items: T[];
  page: number;
  pageCount: number;
  total: number;
  /** 1-based index of the first / last item shown (0 when empty). */
  from: number;
  to: number;
};

export function paginate<T>(items: readonly T[], page: number, pageSize: number): Paged<T> {
  const total = items.length;
  const current = clampPage(page, total, pageSize);
  const start = (current - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  return {
    items: slice,
    page: current,
    pageCount: pageCount(total, pageSize),
    total,
    from: slice.length === 0 ? 0 : start + 1,
    to: start + slice.length,
  };
}

// --- State transitions ----------------------------------------------------------------------

export type ListViewAction =
  | { type: 'mode'; mode: ViewMode }
  | { type: 'size'; size: ListSize }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'search'; search: string }
  | { type: 'filter'; name: string; value: string | null }
  | { type: 'filters'; patch: Record<string, string | null> }
  | { type: 'reset'; filters: ListFilters }
  | { type: 'replace'; state: ListViewState };

function withFilter(
  filters: ListFilters,
  name: string,
  value: string | null | undefined,
): ListFilters {
  const next = { ...filters };
  if (value === null || value === undefined || value === '') delete next[name];
  else next[name] = value;
  return next;
}

/** Any change of what is listed (search, filter, page size) goes back to the first page. */
export function listViewReducer(state: ListViewState, action: ListViewAction): ListViewState {
  switch (action.type) {
    case 'mode':
      return state.mode === action.mode ? state : { ...state, mode: action.mode };
    case 'size':
      return state.size === action.size ? state : { ...state, size: action.size };
    case 'page':
      return { ...state, page: normalizePage(action.page) };
    case 'pageSize':
      return state.pageSize === action.pageSize
        ? state
        : { ...state, pageSize: action.pageSize, page: 1 };
    case 'search':
      return state.search === action.search ? state : { ...state, search: action.search, page: 1 };
    case 'filter':
      return {
        ...state,
        filters: withFilter(state.filters, action.name, action.value),
        page: 1,
      };
    case 'filters': {
      let filters = state.filters;
      for (const [name, value] of Object.entries(action.patch)) {
        filters = withFilter(filters, name, value);
      }
      return { ...state, filters, page: 1 };
    }
    case 'reset':
      return { ...state, search: '', filters: { ...action.filters }, page: 1 };
    case 'replace':
      return action.state;
  }
}

/** Filters that differ from their default plus a non-empty search. */
export function activeFilterCount(state: ListViewState, defaults: ListViewDefaults): number {
  let count = state.search.trim() === '' ? 0 : 1;
  const names = new Set([...Object.keys(defaults.filters), ...Object.keys(state.filters)]);
  for (const name of names) {
    if (filterValue(state, defaults, name) !== (defaults.filters[name] ?? '')) count += 1;
  }
  return count;
}

export function filterValue(
  state: Pick<ListViewState, 'filters'>,
  defaults: Pick<ListViewDefaults, 'filters'>,
  name: string,
): string {
  return state.filters[name] ?? defaults.filters[name] ?? '';
}

// --- URL ----------------------------------------------------------------------------------

const FILTER_PREFIX = 'f_';
const URL_KEYS = ['view', 'size', 'page', 'pageSize', 'search'] as const;

/** True when the query string carries any list parameter (a deliberate, shareable link). */
export function hasListParams(search: string): boolean {
  const params = new URLSearchParams(search);
  return [...params.keys()].some(
    (key) => (URL_KEYS as readonly string[]).includes(key) || key.startsWith(FILTER_PREFIX),
  );
}

export type ParsedListUrl = {
  mode?: ViewMode;
  size?: ListSize;
  page?: number;
  pageSize?: number;
  search?: string;
  filters: Record<string, string>;
  hasParams: boolean;
};

export function parseListUrl(search: string): ParsedListUrl {
  const params = new URLSearchParams(search);
  const parsed: ParsedListUrl = { filters: {}, hasParams: hasListParams(search) };
  const view = params.get('view');
  if (isViewMode(view)) parsed.mode = view;
  const size = params.get('size');
  if (isListSize(size)) parsed.size = size;
  const page = params.get('page');
  if (page !== null) parsed.page = normalizePage(page);
  const pageSize = params.get('pageSize');
  if (pageSize !== null && (PAGE_SIZES as readonly number[]).includes(Number(pageSize))) {
    parsed.pageSize = Number(pageSize);
  }
  const text = params.get('search');
  if (text !== null) parsed.search = text;
  for (const [key, value] of params.entries()) {
    if (key.startsWith(FILTER_PREFIX) && value !== '') {
      parsed.filters[key.slice(FILTER_PREFIX.length)] = value;
    }
  }
  return parsed;
}

/**
 * Query string for `state` that keeps unrelated parameters (e.g. `pid`) and omits every value that
 * equals its default, so a pristine list has a clean URL. Returns '' or `?a=b`.
 */
export function buildListSearch(
  currentSearch: string,
  state: ListViewState,
  defaults: ListViewDefaults,
): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of [...params.keys()]) {
    if ((URL_KEYS as readonly string[]).includes(key) || key.startsWith(FILTER_PREFIX)) {
      params.delete(key);
    }
  }
  if (state.mode !== defaults.mode) params.set('view', state.mode);
  if (state.size !== defaults.size) params.set('size', state.size);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.pageSize !== defaults.pageSize) params.set('pageSize', String(state.pageSize));
  if (state.search.trim() !== '') params.set('search', state.search);
  for (const name of Object.keys(state.filters).sort()) {
    const value = state.filters[name] ?? '';
    if (value !== '' && value !== (defaults.filters[name] ?? '')) {
      params.set(`${FILTER_PREFIX}${name}`, value);
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

// --- Persistence ----------------------------------------------------------------------------

export type PersistedListView = {
  mode?: ViewMode;
  size?: ListSize;
  pageSize?: number;
  filters?: Record<string, string>;
};

export const STORAGE_PREFIX = 'dwp.list.';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readPersisted(
  key: string,
  storage: StorageLike | null = browserStorage(),
): PersistedListView {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_PREFIX + key);
    if (!raw) return {};
    const value = JSON.parse(raw) as Record<string, unknown>;
    const result: PersistedListView = {};
    if (isViewMode(value.mode)) result.mode = value.mode;
    if (isListSize(value.size)) result.size = value.size;
    if (typeof value.pageSize === 'number' && normalizePageSize(value.pageSize, 0) !== 0) {
      result.pageSize = value.pageSize;
    }
    if (value.filters && typeof value.filters === 'object') {
      const filters: Record<string, string> = {};
      for (const [name, item] of Object.entries(value.filters as Record<string, unknown>)) {
        if (typeof item === 'string' && item !== '') filters[name] = item;
      }
      result.filters = filters;
    }
    return result;
  } catch {
    return {};
  }
}

export function writePersisted(
  key: string,
  state: ListViewState,
  storage: StorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  const value: PersistedListView = {
    mode: state.mode,
    size: state.size,
    pageSize: state.pageSize,
    filters: { ...state.filters },
  };
  try {
    storage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Private windows or blocked storage: the list still works, it just forgets next time.
  }
}

/**
 * Starting state: the URL wins over what was stored, which wins over the screen defaults. Filters
 * come from the URL when it carries any list parameter, otherwise from the stored last filters.
 */
export function initialListState(
  defaults: ListViewDefaults,
  search: string,
  persisted: PersistedListView,
): ListViewState {
  const url = parseListUrl(search);
  const mode = url.mode ?? persisted.mode ?? defaults.mode;
  return {
    mode: defaults.modes.includes(mode) ? mode : defaults.mode,
    size: url.size ?? persisted.size ?? defaults.size,
    page: url.page ?? 1,
    pageSize: url.pageSize ?? persisted.pageSize ?? defaults.pageSize,
    search: url.search ?? '',
    filters: url.hasParams ? url.filters : { ...(persisted.filters ?? {}) },
  };
}
