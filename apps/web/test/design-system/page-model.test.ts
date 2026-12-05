import { describe, expect, it } from 'vitest';
import {
  CONTAINER_BREAKPOINTS,
  DEFAULT_LAYOUT_PREFS,
  LAYOUT_PREFS_KEY,
  PAGE_KINDS,
  clampSplitRatio,
  computeWindow,
  containerTier,
  defaultTrayOpen,
  isPageKind,
  parseLayoutPrefs,
  readLayoutPrefs,
  scrollTopForIndex,
  writeLayoutPrefs,
} from '../../src/design-system/layout/page-model';

describe('page kinds', () => {
  it('knows flow and workbench only', () => {
    expect([...PAGE_KINDS]).toEqual(['flow', 'workbench']);
    expect(isPageKind('flow')).toBe(true);
    expect(isPageKind('workbench')).toBe(true);
    expect(isPageKind('full')).toBe(false);
    expect(isPageKind(undefined)).toBe(false);
  });
});

describe('containerTier', () => {
  it('maps the container width onto the four tiers at their lower bounds', () => {
    expect(containerTier(0)).toBe('xs');
    expect(containerTier(CONTAINER_BREAKPOINTS.narrow - 1)).toBe('xs');
    expect(containerTier(CONTAINER_BREAKPOINTS.narrow)).toBe('narrow');
    expect(containerTier(CONTAINER_BREAKPOINTS.medium - 1)).toBe('narrow');
    expect(containerTier(CONTAINER_BREAKPOINTS.medium)).toBe('medium');
    expect(containerTier(CONTAINER_BREAKPOINTS.wide - 1)).toBe('medium');
    expect(containerTier(CONTAINER_BREAKPOINTS.wide)).toBe('wide');
  });

  it('treats a missing width as the smallest tier', () => {
    expect(containerTier(Number.NaN)).toBe('xs');
  });
});

describe('layout preferences', () => {
  it('opens trays from 1280px up and closes them below', () => {
    expect(defaultTrayOpen(1280)).toBe(true);
    expect(defaultTrayOpen(1920)).toBe(true);
    expect(defaultTrayOpen(1279)).toBe(false);
    expect(defaultTrayOpen(390)).toBe(false);
  });

  it('falls back to the defaults for missing or unreadable values', () => {
    expect(parseLayoutPrefs(null)).toBe(DEFAULT_LAYOUT_PREFS);
    expect(parseLayoutPrefs('')).toBe(DEFAULT_LAYOUT_PREFS);
    expect(parseLayoutPrefs('not json')).toBe(DEFAULT_LAYOUT_PREFS);
    expect(parseLayoutPrefs('[1]')).toBe(DEFAULT_LAYOUT_PREFS);
    expect(parseLayoutPrefs('{"tray":5,"split":"x"}')).toEqual({ tray: {}, split: {} });
  });

  it('keeps valid keys, drops the wrong types and clamps split ratios', () => {
    const parsed = parseLayoutPrefs(
      JSON.stringify({
        tray: { projects: true, files: 'yes', ports: false },
        split: { git: 0.35, wide: 4, bad: 'x', low: -1 },
      }),
    );
    expect(parsed.tray).toEqual({ projects: true, ports: false });
    expect(parsed.split).toEqual({ git: 0.35, wide: 0.9, low: 0.1 });
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);
  });

  it('round-trips through storage and survives a storage that throws', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
    writeLayoutPrefs({ tray: { projects: false }, split: { git: 0.4 } }, storage);
    expect(data.has(LAYOUT_PREFS_KEY)).toBe(true);
    expect(readLayoutPrefs(storage)).toEqual({ tray: { projects: false }, split: { git: 0.4 } });

    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readLayoutPrefs(broken)).toBe(DEFAULT_LAYOUT_PREFS);
    expect(() => writeLayoutPrefs(DEFAULT_LAYOUT_PREFS, broken)).not.toThrow();
  });
});

describe('computeWindow', () => {
  const base = { rowHeight: 28, viewportHeight: 280, overscan: 5 };

  it('renders nothing for an empty list', () => {
    expect(computeWindow({ ...base, count: 0, scrollTop: 0 })).toEqual({
      start: 0,
      end: 0,
      offsetTop: 0,
      totalHeight: 0,
    });
  });

  it('mounts the visible rows plus overscan at the top and keeps the full scroll height', () => {
    const window = computeWindow({ ...base, count: 10_000, scrollTop: 0 });
    expect(window.start).toBe(0);
    expect(window.end).toBe(10 + 1 + 5);
    expect(window.offsetTop).toBe(0);
    expect(window.totalHeight).toBe(280_000);
  });

  it('moves the window and its spacer with the scroll position', () => {
    const window = computeWindow({ ...base, count: 10_000, scrollTop: 28 * 1000 });
    expect(window.start).toBe(995);
    expect(window.end).toBe(1000 + 11 + 5);
    expect(window.offsetTop).toBe(995 * 28);
    expect(window.end - window.start).toBeLessThanOrEqual(25);
  });

  it('never goes past the last row, whatever the scroll position', () => {
    const window = computeWindow({ ...base, count: 100, scrollTop: 1_000_000 });
    expect(window.end).toBe(100);
    expect(window.start).toBeGreaterThan(80);
    const negative = computeWindow({ ...base, count: 100, scrollTop: -50 });
    expect(negative.start).toBe(0);
  });

  it('shows a short list entirely', () => {
    const window = computeWindow({ ...base, count: 3, scrollTop: 0 });
    expect([window.start, window.end]).toEqual([0, 3]);
  });
});

describe('scrollTopForIndex', () => {
  const input = { rowHeight: 28, viewportHeight: 280, count: 1000 };

  it('leaves the scroll position alone when the row is already visible', () => {
    expect(scrollTopForIndex({ ...input, index: 12, scrollTop: 280 })).toBe(280);
  });

  it('scrolls up to a row above the viewport and down to a row below it', () => {
    expect(scrollTopForIndex({ ...input, index: 3, scrollTop: 280 })).toBe(84);
    expect(scrollTopForIndex({ ...input, index: 40, scrollTop: 0 })).toBe(41 * 28 - 280);
  });

  it('works for a row that is not mounted (index x row height) and clamps the index', () => {
    expect(scrollTopForIndex({ ...input, index: 900, scrollTop: 0 })).toBe(901 * 28 - 280);
    expect(scrollTopForIndex({ ...input, index: 5000, scrollTop: 0 })).toBe(1000 * 28 - 280);
  });
});
