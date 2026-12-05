import { describe, expect, it } from 'vitest';
import {
  columnPosition,
  columnsStorageKey,
  customPrefs,
  EMPTY_COLUMN_PREFS,
  fieldsForTier,
  fitColumns,
  moveColumn,
  moveColumnTo,
  parseColumnPrefs,
  readColumnPrefs,
  resolveColumns,
  sizeTier,
  toggleColumn,
  writeColumnPrefs,
  type ColumnPrefs,
  type ListField,
  type Tier,
} from '../../src/design-system/ListView/list-fields';

type Row = { id: string };

const field = (id: string, minTier: Tier, extra: Partial<ListField<Row>> = {}): ListField<Row> => ({
  id,
  label: id,
  minTier,
  priority: 3,
  render: () => id,
  ...extra,
});

// name (required), stack (2), tags (2), path (3), updated (3), notes (4), actions (required)
const registry = [
  field('name', 1, { required: true, priority: 5, width: 200 }),
  field('stack', 2, { width: 100 }),
  field('tags', 2, { width: 100 }),
  field('path', 3, { priority: 2, width: 200 }),
  field('updated', 3, { priority: 3, width: 100 }),
  field('notes', 4, { priority: 1, width: 200 }),
  field('actions', 1, { required: true, priority: 5, width: 100 }),
];

const ids = (columns: { field: { id: string }; visible: boolean }[]) =>
  columns.filter((column) => column.visible).map((column) => column.field.id);

describe('tiers', () => {
  it('maps the four list sizes onto cumulative tiers', () => {
    expect(['small', 'normal', 'large', 'huge'].map((size) => sizeTier(size as 'small'))).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it('each tier shows every field of the smaller ones and more (small ⊂ normal ⊂ large ⊂ huge)', () => {
    const shown = ([1, 2, 3, 4] as const).map((tier) =>
      fieldsForTier(registry, tier).map((item) => item.id),
    );
    expect(shown[0]).toEqual(['name', 'actions']);
    expect(shown[1]).toEqual(['name', 'stack', 'tags', 'actions']);
    expect(shown[2]).toEqual(['name', 'stack', 'tags', 'path', 'updated', 'actions']);
    expect(shown[3]).toHaveLength(registry.length);
    for (let index = 1; index < shown.length; index += 1) {
      expect(shown[index]).toEqual(expect.arrayContaining(shown[index - 1]!));
      expect(shown[index]!.length).toBeGreaterThan(shown[index - 1]!.length);
    }
  });

  it('a required field is shown at every tier even if declared for a larger one', () => {
    const late = [field('name', 3, { required: true })];
    expect(fieldsForTier(late, 1)).toHaveLength(1);
  });
});

describe('resolveColumns', () => {
  it('follows the density until the user customises', () => {
    expect(ids(resolveColumns(registry, 1, EMPTY_COLUMN_PREFS))).toEqual(['name', 'actions']);
    expect(ids(resolveColumns(registry, 4, EMPTY_COLUMN_PREFS))).toHaveLength(registry.length);
  });

  it('the user choice wins over the density, in the user order', () => {
    const prefs: ColumnPrefs = {
      order: ['actions', 'name', 'tags', 'stack', 'path', 'updated', 'notes'],
      hidden: ['stack', 'path', 'updated', 'notes'],
      custom: true,
    };
    // At the smallest tier the user still sees the tags column they asked for.
    expect(ids(resolveColumns(registry, 1, prefs))).toEqual(['actions', 'name', 'tags']);
    expect(ids(resolveColumns(registry, 4, prefs))).toEqual(['actions', 'name', 'tags']);
  });

  it('drops ids that no longer exist and never hides a required column', () => {
    const prefs: ColumnPrefs = {
      order: ['gone', 'name', 'stack', 'actions'],
      hidden: ['name', 'actions', 'stack'],
      custom: true,
    };
    const columns = resolveColumns(registry, 2, prefs);
    expect(columns.map((column) => column.field.id)).not.toContain('gone');
    expect(columns.find((column) => column.field.id === 'name')?.visible).toBe(true);
    expect(columns.find((column) => column.field.id === 'actions')?.visible).toBe(true);
    expect(columns.find((column) => column.field.id === 'stack')?.visible).toBe(false);
  });

  it('puts a new field next to its registry neighbour, visible when its tier allows', () => {
    const saved: ColumnPrefs = {
      order: ['actions', 'name', 'stack'],
      hidden: ['stack'],
      custom: true,
    };
    const columns = resolveColumns(registry, 3, saved);
    expect(columns.map((column) => column.field.id)).toEqual([
      'actions',
      'name',
      'stack',
      'tags',
      'path',
      'updated',
      'notes',
    ]);
    // tags (tier 2) and path/updated (tier 3) appear at tier 3; notes (tier 4) does not.
    expect(ids(columns)).toEqual(['actions', 'name', 'tags', 'path', 'updated']);
  });
});

describe('toggle and move', () => {
  const base = resolveColumns(registry, 2, EMPTY_COLUMN_PREFS);

  it('hiding a column snapshots the tier columns as the user choice', () => {
    const prefs = toggleColumn(base, 'tags', false);
    expect(prefs.custom).toBe(true);
    expect(ids(resolveColumns(registry, 2, prefs))).toEqual(['name', 'stack', 'actions']);
    // A bigger size no longer changes a customised table.
    expect(ids(resolveColumns(registry, 4, prefs))).toEqual(['name', 'stack', 'actions']);
  });

  it('refuses to hide a required column', () => {
    const prefs = toggleColumn(base, 'name', false);
    expect(ids(resolveColumns(registry, 2, prefs))).toContain('name');
  });

  it('moves a column by one place and not past either end', () => {
    const up = moveColumn(base, 'tags', -1);
    expect(up.order.slice(0, 4)).toEqual(['name', 'tags', 'stack', 'path']);
    expect(moveColumn(base, 'name', -1).order[0]).toBe('name');
    expect(moveColumn(base, 'actions', 1).order.at(-1)).toBe('actions');
  });

  it('moves a column to an absolute index (drag and drop)', () => {
    const prefs = moveColumnTo(base, 'actions', 0);
    expect(prefs.order[0]).toBe('actions');
    expect(prefs.order).toHaveLength(registry.length);
    expect(new Set(prefs.order).size).toBe(registry.length);
  });

  it('reports the 1-based position', () => {
    expect(columnPosition(base, 'stack')).toBe(2);
    const moved = resolveColumns(registry, 2, moveColumn(base, 'stack', 1));
    expect(columnPosition(moved, 'stack')).toBe(3);
  });

  it('customPrefs reproduces what is shown', () => {
    const prefs = customPrefs(base);
    expect(ids(resolveColumns(registry, 4, prefs))).toEqual(ids(base));
  });
});

describe('fitColumns (narrow containers)', () => {
  const all = resolveColumns(registry, 4, EMPTY_COLUMN_PREFS);
  const fit = (width: number, custom = false) =>
    fitColumns(all, width, custom).map((item) => item.id);

  it('keeps everything while it fits', () => {
    expect(fit(2000)).toHaveLength(registry.length);
  });

  it('drops the lowest priority first and keeps required columns', () => {
    // total 1000; the notes column (priority 1) goes first, then path (2).
    expect(fit(800)).not.toContain('notes');
    expect(fit(800)).toContain('path');
    const narrow = fit(450);
    expect(narrow).toEqual(expect.arrayContaining(['name', 'actions']));
    expect(narrow).not.toContain('path');
  });

  it('among equal priority drops what a bigger density added, so size never shows fewer columns', () => {
    const tied = [
      field('name', 1, { required: true, priority: 5, width: 100 }),
      field('small-extra', 2, { priority: 3, width: 100 }),
      field('big-extra', 4, { priority: 3, width: 100 }),
    ];
    const columns = resolveColumns(tied, 4, EMPTY_COLUMN_PREFS);
    expect(fitColumns(columns, 250, false).map((item) => item.id)).toEqual(['name', 'small-extra']);
  });

  it('a customised table is not trimmed (it scrolls instead)', () => {
    expect(fit(100, true)).toHaveLength(registry.length);
  });

  it('ignores a width of 0 (not measured yet)', () => {
    expect(fit(0)).toHaveLength(registry.length);
  });
});

describe('persistence (dwp.list.<key>.cols.v1)', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
  };

  it('uses the documented key', () => {
    expect(columnsStorageKey('projects')).toBe('dwp.list.projects.cols.v1');
  });

  it('round-trips a customised choice', () => {
    const storage = memory();
    const prefs = moveColumn(resolveColumns(registry, 2, EMPTY_COLUMN_PREFS), 'tags', -1);
    writeColumnPrefs('projects', prefs, storage);
    expect(readColumnPrefs('projects', storage)).toEqual(prefs);
  });

  it('writing the defaults removes the entry', () => {
    const storage = memory();
    writeColumnPrefs('p', customPrefs(resolveColumns(registry, 2, EMPTY_COLUMN_PREFS)), storage);
    expect(storage.data.size).toBe(1);
    writeColumnPrefs('p', EMPTY_COLUMN_PREFS, storage);
    expect(storage.data.size).toBe(0);
  });

  it.each([
    ['nothing stored', null],
    ['not JSON', '{oops'],
    ['an array', '[1,2]'],
    ['not customised', '{"order":["a"],"hidden":[],"custom":false}'],
  ])('falls back to the defaults for %s', (_name, raw) => {
    expect(parseColumnPrefs(raw)).toEqual(EMPTY_COLUMN_PREFS);
  });

  it('ignores wrongly typed members and duplicates', () => {
    expect(parseColumnPrefs('{"custom":true,"order":["a","a",1],"hidden":"x"}')).toEqual({
      order: [],
      hidden: [],
      custom: true,
    });
    expect(parseColumnPrefs('{"custom":true,"order":["a","b","a"],"hidden":["b","b"]}')).toEqual({
      order: ['a', 'b'],
      hidden: ['b'],
      custom: true,
    });
  });

  it('survives storage that throws or is missing', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readColumnPrefs('p', broken)).toEqual(EMPTY_COLUMN_PREFS);
    expect(() => writeColumnPrefs('p', customPrefs([]), broken)).not.toThrow();
    expect(readColumnPrefs('p', null)).toEqual(EMPTY_COLUMN_PREFS);
    expect(() => writeColumnPrefs('p', customPrefs([]), null)).not.toThrow();
  });
});
