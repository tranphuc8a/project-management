import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  buildListSearch,
  clampPage,
  effectiveMode,
  initialListState,
  listSizeVars,
  listViewReducer,
  normalizePageSize,
  pageCount,
  paginate,
  parseListUrl,
  readPersisted,
  resolveDefaults,
  sizeScales,
  STORAGE_PREFIX,
  writePersisted,
  LIST_SIZES,
  type ListViewState,
} from '../../src/design-system/ListView/list-model';

const defaults = resolveDefaults({
  mode: 'detail',
  pageSize: 25,
  filters: { sortKey: 'name', status: 'all' },
});

function fresh(overrides: Partial<ListViewState> = {}): ListViewState {
  return { ...initialListState(defaults, '', {}), ...overrides };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('pagination', () => {
  it('counts pages and never drops below one', () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
    expect(pageCount(100, 10)).toBe(10);
  });

  it('clamps the page into range', () => {
    expect(clampPage(0, 30, 10)).toBe(1);
    expect(clampPage(9, 30, 10)).toBe(3);
    expect(clampPage(2.9, 30, 10)).toBe(2);
    expect(clampPage(Number.NaN, 30, 10)).toBe(1);
  });

  it('slices one page and reports the visible range', () => {
    const items = Array.from({ length: 23 }, (_, index) => index + 1);
    const second = paginate(items, 2, 10);
    expect(second.items).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(second).toMatchObject({ page: 2, pageCount: 3, total: 23, from: 11, to: 20 });
    const last = paginate(items, 3, 10);
    expect(last.items).toEqual([21, 22, 23]);
    expect(last).toMatchObject({ from: 21, to: 23 });
    // A page past the end (list shrank) lands on the last page.
    expect(paginate(items, 9, 10).page).toBe(3);
    expect(paginate([], 1, 10)).toMatchObject({ items: [], from: 0, to: 0, pageCount: 1 });
  });

  it('only accepts the supported page sizes', () => {
    expect(normalizePageSize('50')).toBe(50);
    expect(normalizePageSize(7)).toBe(25);
    expect(normalizePageSize(undefined, 10)).toBe(10);
  });
});

describe('view mode', () => {
  it('keeps the requested mode on wide viewports', () => {
    expect(effectiveMode('detail', false)).toBe('detail');
    expect(effectiveMode('grid', false)).toBe('grid');
  });

  it('turns the wide table into rows on narrow viewports', () => {
    expect(effectiveMode('detail', true)).toBe('list');
    expect(effectiveMode('grid', true)).toBe('grid');
    expect(effectiveMode('detail', true, ['detail', 'grid'])).toBe('grid');
  });

  it('falls back to the first allowed mode', () => {
    expect(effectiveMode('grid', false, ['list', 'detail'])).toBe('list');
  });
});

describe('density tokens', () => {
  it('builds every size only from design tokens', () => {
    for (const size of LIST_SIZES) {
      const vars = listSizeVars(size);
      for (const value of Object.values(vars)) {
        expect(value).toMatch(/var\(--dwp-/);
        // No literal pixel values: all lengths come from tokens.
        expect(value).not.toMatch(/\d+px/);
      }
      expect(Object.keys(vars).sort()).toEqual([
        '--dwp-lv-card-min',
        '--dwp-lv-font',
        '--dwp-lv-gap',
        '--dwp-lv-icon',
        '--dwp-lv-pad',
        '--dwp-lv-row-height',
      ]);
    }
  });

  it('grows monotonically from small to huge', () => {
    const order = LIST_SIZES.map((size) => sizeScales[size]);
    for (let index = 1; index < order.length; index += 1) {
      const previous = order[index - 1]!;
      const current = order[index]!;
      expect(current.cardUnits).toBeGreaterThan(previous.cardUnits);
      expect(current.rowUnits).toBeGreaterThan(previous.rowUnits);
      expect(current.iconUnits).toBeGreaterThan(previous.iconUnits);
    }
    expect(listSizeVars('small')['--dwp-lv-card-min']).toBe('calc(var(--dwp-space-8) * 5)');
    expect(listSizeVars('huge')['--dwp-lv-pad']).toBe('var(--dwp-space-6)');
  });
});

describe('reducer', () => {
  it('goes back to page one when what is listed changes', () => {
    const onPageThree = fresh({ page: 3 });
    expect(listViewReducer(onPageThree, { type: 'search', search: 'api' }).page).toBe(1);
    expect(listViewReducer(onPageThree, { type: 'pageSize', pageSize: 50 })).toMatchObject({
      page: 1,
      pageSize: 50,
    });
    expect(
      listViewReducer(onPageThree, { type: 'filter', name: 'status', value: 'pinned' }),
    ).toMatchObject({ page: 1, filters: { status: 'pinned' } });
  });

  it('keeps the page when only the presentation changes', () => {
    const onPageThree = fresh({ page: 3 });
    expect(listViewReducer(onPageThree, { type: 'mode', mode: 'grid' })).toMatchObject({
      page: 3,
      mode: 'grid',
    });
    expect(listViewReducer(onPageThree, { type: 'size', size: 'huge' }).page).toBe(3);
  });

  it('removes a filter set to null and resets to the defaults', () => {
    const filtered = listViewReducer(fresh(), { type: 'filter', name: 'tag', value: 'web' });
    expect(filtered.filters).toEqual({ tag: 'web' });
    expect(listViewReducer(filtered, { type: 'filter', name: 'tag', value: null }).filters).toEqual(
      {},
    );
    const cleared = listViewReducer(
      { ...filtered, search: 'x' },
      { type: 'reset', filters: defaults.filters },
    );
    expect(cleared).toMatchObject({ search: '', filters: { sortKey: 'name', status: 'all' } });
  });

  it('counts only what differs from the defaults', () => {
    expect(activeFilterCount(fresh(), defaults)).toBe(0);
    const state = fresh({
      search: ' a ',
      filters: { status: 'all', tag: 'web', sortKey: 'updatedAt' },
    });
    expect(activeFilterCount(state, defaults)).toBe(3);
  });
});

describe('URL serialization', () => {
  it('leaves a pristine list with a clean URL', () => {
    expect(buildListSearch('', fresh(), defaults)).toBe('');
  });

  it('writes only the values that differ from the defaults', () => {
    const state = fresh({
      mode: 'grid',
      size: 'large',
      page: 3,
      pageSize: 50,
      search: 'api',
      filters: { language: 'Python', status: 'all' },
    });
    const search = buildListSearch('', state, defaults);
    const params = new URLSearchParams(search);
    expect(Object.fromEntries(params)).toEqual({
      view: 'grid',
      size: 'large',
      page: '3',
      pageSize: '50',
      search: 'api',
      f_language: 'Python',
    });
  });

  it('keeps unrelated query parameters and replaces stale list ones', () => {
    const search = buildListSearch('?pid=42&page=9&f_old=1', fresh({ page: 2 }), defaults);
    expect(new URLSearchParams(search).get('pid')).toBe('42');
    expect(new URLSearchParams(search).get('page')).toBe('2');
    expect(new URLSearchParams(search).has('f_old')).toBe(false);
  });

  it('round-trips through parse and initial state', () => {
    const state = fresh({
      mode: 'list',
      size: 'small',
      page: 2,
      pageSize: 10,
      search: 'a b&c',
      filters: { tag: 'web', status: 'favorite' },
    });
    const restored = initialListState(defaults, buildListSearch('', state, defaults), {});
    expect(restored).toEqual(state);
  });

  it('ignores invalid parameters instead of throwing', () => {
    const parsed = parseListUrl('?view=cube&size=gigantic&page=-4&pageSize=7&f_x=');
    expect(parsed).toMatchObject({ hasParams: true, filters: {} });
    expect(parsed.mode).toBeUndefined();
    expect(parsed.size).toBeUndefined();
    expect(parsed.pageSize).toBeUndefined();
    expect(parsed.page).toBe(1);
  });
});

describe('persistence', () => {
  it('stores mode, size, page size and filters but not search or page', () => {
    const storage = memoryStorage();
    writePersisted(
      'projects',
      fresh({
        mode: 'grid',
        size: 'huge',
        pageSize: 100,
        page: 4,
        search: 'secret',
        filters: { tag: 'web' },
      }),
      storage,
    );
    const raw = JSON.parse(storage.data.get(`${STORAGE_PREFIX}projects`) as string) as object;
    expect(raw).toEqual({ mode: 'grid', size: 'huge', pageSize: 100, filters: { tag: 'web' } });
  });

  it('reads back only valid values', () => {
    const storage = memoryStorage({
      [`${STORAGE_PREFIX}a`]: JSON.stringify({
        mode: 'cube',
        size: 'large',
        pageSize: 33,
        filters: { t: 'x', u: 5 },
      }),
      [`${STORAGE_PREFIX}broken`]: '{not json',
    });
    expect(readPersisted('a', storage)).toEqual({ size: 'large', filters: { t: 'x' } });
    expect(readPersisted('broken', storage)).toEqual({});
    expect(readPersisted('missing', storage)).toEqual({});
  });

  it('survives blocked storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readPersisted('a', blocked)).toEqual({});
    expect(() => writePersisted('a', fresh(), blocked)).not.toThrow();
    expect(readPersisted('a', null)).toEqual({});
  });

  it('prefers the URL, then the stored choice, then the defaults', () => {
    const persisted = {
      mode: 'grid' as const,
      size: 'large' as const,
      pageSize: 50,
      filters: { tag: 'web' },
    };
    // Nothing in the URL: stored values apply, including the last filters.
    expect(initialListState(defaults, '', persisted)).toMatchObject({
      mode: 'grid',
      size: 'large',
      pageSize: 50,
      filters: { tag: 'web' },
    });
    // A deliberate link overrides the stored mode and brings its own (complete) filter set.
    expect(initialListState(defaults, '?view=list&f_language=Go', persisted)).toMatchObject({
      mode: 'list',
      size: 'large',
      filters: { language: 'Go' },
    });
    // Without anything stored the defaults apply.
    expect(initialListState(defaults, '', {})).toMatchObject({
      mode: 'detail',
      size: 'normal',
      pageSize: 25,
    });
  });

  it('ignores a stored mode the screen cannot draw', () => {
    const onlyRows = resolveDefaults({ modes: ['list', 'detail'] });
    expect(initialListState(onlyRows, '', { mode: 'grid' }).mode).toBe('list');
  });
});
