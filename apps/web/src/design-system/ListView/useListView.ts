import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { noteLocationReplaced } from '../../shell/navigation';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import {
  activeFilterCount,
  buildListSearch,
  clampPage,
  effectiveMode,
  filterValue,
  initialListState,
  listViewReducer,
  NARROW_MAX_WIDTH,
  paginate,
  readPersisted,
  resolveDefaults,
  writePersisted,
  type ListFilters,
  type ListSize,
  type ListViewDefaults,
  type ListViewDefaultsInput,
  type ListViewState,
  type Paged,
  type ViewMode,
} from './list-model';

export type UseListViewOptions = {
  /** Mirror the state into the URL query (default). Secondary lists on a page pass `false`. */
  url?: boolean;
};

export type ListViewController = {
  state: ListViewState;
  defaults: ListViewDefaults;
  /** What is really drawn (a wide table becomes rows on a narrow viewport). */
  mode: ViewMode;
  narrow: boolean;
  /** Number of search/filter inputs that differ from the defaults. */
  activeFilters: number;
  setMode: (mode: ViewMode) => void;
  setSize: (size: ListSize) => void;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  setSearch: (search: string) => void;
  /** `null` resets one filter to its default. */
  setFilter: (name: string, value: string | null) => void;
  setFilters: (patch: Record<string, string | null>) => void;
  /** Clears the search and returns every filter to its default. */
  reset: () => void;
  filter: (name: string) => string;
};

function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search;
}

/**
 * State of one list screen: view mode, density, page, search and filters. The choice of mode,
 * density, page size and last filters is remembered per `key` in localStorage; the whole state is
 * mirrored into the URL so a link shares the view and Back steps through pages.
 */
export function useListView(
  key: string,
  defaultsInput: ListViewDefaultsInput = {},
  options: UseListViewOptions = {},
): ListViewController {
  const useUrl = options.url !== false;
  // Screen defaults are constants; capture the first value so an inline object does not re-run effects.
  const [defaults] = useState<ListViewDefaults>(() => resolveDefaults(defaultsInput));
  // The URL belongs to this list only while its screen is showing: ignore navigation elsewhere.
  const [homePath] = useState(() =>
    typeof window === 'undefined' ? '' : window.location.pathname,
  );
  const narrow = useNarrowViewport(NARROW_MAX_WIDTH);

  const [state, dispatch] = useReducer(listViewReducer, undefined, () =>
    initialListState(defaults, useUrl ? currentSearch() : '', readPersisted(key)),
  );

  useEffect(() => {
    writePersisted(key, state);
  }, [key, state]);

  const lastWritten = useRef<ListViewState>(state);
  useEffect(() => {
    if (!useUrl || window.location.pathname !== homePath) return;
    const next = buildListSearch(window.location.search, state, defaults);
    const previous = lastWritten.current;
    lastWritten.current = state;
    if (next === window.location.search) return;
    const target = window.location.pathname + next + window.location.hash;
    // Changing only the page is a navigation step (Back returns to the previous page).
    const pageOnly =
      previous.page !== state.page &&
      previous.mode === state.mode &&
      previous.size === state.size &&
      previous.pageSize === state.pageSize &&
      previous.search === state.search &&
      JSON.stringify(previous.filters) === JSON.stringify(state.filters);
    if (pageOnly) window.history.pushState(window.history.state, '', target);
    else window.history.replaceState(window.history.state, '', target);
    noteLocationReplaced();
  }, [state, useUrl, defaults, homePath]);

  useEffect(() => {
    if (!useUrl) return;
    const onPop = () => {
      if (window.location.pathname !== homePath) return;
      const next = initialListState(defaults, window.location.search, readPersisted(key));
      lastWritten.current = next;
      dispatch({ type: 'replace', state: next });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [useUrl, defaults, key, homePath]);

  const setMode = useCallback((mode: ViewMode) => dispatch({ type: 'mode', mode }), []);
  const setSize = useCallback((size: ListSize) => dispatch({ type: 'size', size }), []);
  const setPage = useCallback((page: number) => dispatch({ type: 'page', page }), []);
  const setPageSize = useCallback(
    (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    [],
  );
  const setSearch = useCallback((search: string) => dispatch({ type: 'search', search }), []);
  const setFilter = useCallback(
    (name: string, value: string | null) => dispatch({ type: 'filter', name, value }),
    [],
  );
  const setFilters = useCallback(
    (patch: Record<string, string | null>) => dispatch({ type: 'filters', patch }),
    [],
  );
  const reset = useCallback(
    () => dispatch({ type: 'reset', filters: defaults.filters as ListFilters }),
    [defaults],
  );
  const filter = useCallback(
    (name: string) => filterValue(state, defaults, name),
    [state, defaults],
  );

  return useMemo(
    () => ({
      state,
      defaults,
      mode: effectiveMode(state.mode, narrow, defaults.modes),
      narrow,
      activeFilters: activeFilterCount(state, defaults),
      setMode,
      setSize,
      setPage,
      setPageSize,
      setSearch,
      setFilter,
      setFilters,
      reset,
      filter,
    }),
    [
      state,
      defaults,
      narrow,
      setMode,
      setSize,
      setPage,
      setPageSize,
      setSearch,
      setFilter,
      setFilters,
      reset,
      filter,
    ],
  );
}

/**
 * Slices a fully loaded list for the current page and pulls the page back into range when the list
 * shrinks (a filter, a deletion or a refresh) so the user never sees an empty "page 7 of 3".
 */
export function usePagedItems<T>(
  items: readonly T[],
  list: Pick<ListViewController, 'state' | 'setPage'>,
  /** False while the list is still loading: an empty placeholder must not reset `?page=3`. */
  ready = true,
): Paged<T> {
  const { page, pageSize } = list.state;
  const paged = useMemo(() => paginate(items, page, pageSize), [items, page, pageSize]);
  const { setPage } = list;
  const wanted = clampPage(page, items.length, pageSize);
  useEffect(() => {
    if (ready && wanted !== page) setPage(wanted);
  }, [ready, wanted, page, setPage]);
  return paged;
}
