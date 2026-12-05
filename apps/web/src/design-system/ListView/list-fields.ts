// Pure logic of the field registry and the table-column preferences of the list frame
// (docs/design/10-layout-redesign.md §C2-C3). No React here so it is unit tested without a DOM.
//
// One registry of fields per screen feeds all three views: cards (grid), rows (list) and table
// columns. A field says from which density tier on it is shown; the four tiers are cumulative
// (small ⊂ normal ⊂ large ⊂ huge), so a bigger density shows MORE information, not just bigger text.

import type { ReactNode } from 'react';
import type { ListSize, ViewMode } from './list-model';

/** 1 = small … 4 = huge. */
export type Tier = 1 | 2 | 3 | 4;
export const TIERS = [1, 2, 3, 4] as const;

const SIZE_TIER: Record<ListSize, Tier> = { small: 1, normal: 2, large: 3, huge: 4 };

export const sizeTier = (size: ListSize): Tier => SIZE_TIER[size];

/** Where a field goes inside a card or a row (a table gives every field its own column). */
export type FieldRole =
  /** Identity: avatar, name, flags. First line, always. */
  | 'primary'
  /** Buttons: right side of a row, bottom of a card. */
  | 'actions'
  /** Short inline facts after the identity: stack, tags. */
  | 'meta'
  /** A line of its own: path, description. */
  | 'block'
  /** Small labelled values on one wrapping line: port, updated, counts. */
  | 'fact';

export type FieldContext = { tier: Tier; size: ListSize; mode: ViewMode };

export type ListField<T> = {
  /** Stable id: persisted column order and `data-field` in the DOM. */
  id: string;
  /** Column header and label in the column manager (already translated). */
  label: string;
  /** First tier (1-4) that shows this field. */
  minTier: Tier;
  /** 1 (drop first when the table is narrow) … 5 (drop last). */
  priority: 1 | 2 | 3 | 4 | 5;
  /** Column width in px; the table gives the rest to fields without one. */
  width?: number;
  /** Cannot be hidden in the column manager (name, actions). */
  required?: boolean;
  /** Key sent to the screen's sort when the column header is clicked. */
  sortKey?: string;
  role?: FieldRole;
  /** Accessible name of the column header when `label` is not enough (e.g. an icon column). */
  headerLabel?: string;
  render: (item: T, context: FieldContext) => ReactNode;
};

// --- Which fields are visible ---------------------------------------------------------------

/** Fields shown by default at a tier (cards, rows and the table before the user customises it). */
export function fieldsForTier<T>(fields: readonly ListField<T>[], tier: Tier): ListField<T>[] {
  return fields.filter((field) => field.required === true || field.minTier <= tier);
}

// --- Persisted column preferences -----------------------------------------------------------

/** `order` holds every field id in the user's order, `hidden` the ids the user switched off. */
export type ColumnPrefs = { order: string[]; hidden: string[]; custom: boolean };

export const EMPTY_COLUMN_PREFS: ColumnPrefs = { order: [], hidden: [], custom: false };

export const COLUMNS_STORAGE_SUFFIX = '.cols.v1';
export const columnsStorageKey = (key: string): string =>
  `dwp.list.${key}${COLUMNS_STORAGE_SUFFIX}`;

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>;

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Tolerant: anything unreadable gives the defaults (the table then follows the density). */
export function parseColumnPrefs(raw: string | null | undefined): ColumnPrefs {
  if (!raw) return EMPTY_COLUMN_PREFS;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return EMPTY_COLUMN_PREFS;
    }
    const record = value as Record<string, unknown>;
    if (record.custom !== true) return EMPTY_COLUMN_PREFS;
    return {
      order: isStringArray(record.order) ? [...new Set(record.order)] : [],
      hidden: isStringArray(record.hidden) ? [...new Set(record.hidden)] : [],
      custom: true,
    };
  } catch {
    return EMPTY_COLUMN_PREFS;
  }
}

export function readColumnPrefs(
  key: string,
  storage: ReadableStorage | null = browserStorage(),
): ColumnPrefs {
  if (!storage) return EMPTY_COLUMN_PREFS;
  try {
    return parseColumnPrefs(storage.getItem(columnsStorageKey(key)));
  } catch {
    return EMPTY_COLUMN_PREFS;
  }
}

/** Private windows and blocked storage must not break the list: the choice lasts for the visit. */
export function writeColumnPrefs(
  key: string,
  prefs: ColumnPrefs,
  storage: WritableStorage | null = browserStorage(),
): void {
  if (!storage) return;
  try {
    if (!prefs.custom) storage.removeItem(columnsStorageKey(key));
    else storage.setItem(columnsStorageKey(key), JSON.stringify(prefs));
  } catch {
    // Quota or privacy mode: nothing to do.
  }
}

// --- Resolving the table columns ------------------------------------------------------------

export type ResolvedColumn<T> = { field: ListField<T>; visible: boolean };

/**
 * Every field in display order with its visibility. Without customisation the order is the
 * registry's and the visible ones are those of the tier. Once the user customised (`custom`) their
 * order and hidden list win over the tier; ids that no longer exist are dropped and new fields are
 * inserted after the field that precedes them in the registry (visible when their tier allows).
 */
export function resolveColumns<T>(
  fields: readonly ListField<T>[],
  tier: Tier,
  prefs: ColumnPrefs,
): ResolvedColumn<T>[] {
  if (!prefs.custom) {
    return fields.map((field) => ({
      field,
      visible: field.required === true || field.minTier <= tier,
    }));
  }
  const byId = new Map(fields.map((field) => [field.id, field] as const));
  const ordered: ListField<T>[] = [];
  const placed = new Set<string>();
  for (const id of prefs.order) {
    const field = byId.get(id);
    if (field && !placed.has(id)) {
      ordered.push(field);
      placed.add(id);
    }
  }
  // Fields the saved order has never seen: keep them next to their registry neighbour.
  fields.forEach((field, index) => {
    if (placed.has(field.id)) return;
    let anchor = -1;
    for (let before = index - 1; before >= 0 && anchor < 0; before -= 1) {
      anchor = ordered.findIndex((item) => item.id === fields[before]!.id);
    }
    ordered.splice(anchor + 1, 0, field);
    placed.add(field.id);
  });
  const hidden = new Set(prefs.hidden);
  const known = new Set(prefs.order);
  return ordered.map((field) => ({
    field,
    visible:
      field.required === true ||
      (known.has(field.id) ? !hidden.has(field.id) : field.minTier <= tier),
  }));
}

/** Prefs that reproduce `columns` exactly, marked as the user's choice. */
export function customPrefs<T>(columns: readonly ResolvedColumn<T>[]): ColumnPrefs {
  return {
    order: columns.map((column) => column.field.id),
    hidden: columns.filter((column) => !column.visible).map((column) => column.field.id),
    custom: true,
  };
}

/** Switch a column on or off; required columns refuse. */
export function toggleColumn<T>(
  columns: readonly ResolvedColumn<T>[],
  id: string,
  visible: boolean,
): ColumnPrefs {
  return customPrefs(
    columns.map((column) =>
      column.field.id === id && column.field.required !== true ? { ...column, visible } : column,
    ),
  );
}

/** Move a column by `delta` places (-1 = up/left). A move past either end changes nothing. */
export function moveColumn<T>(
  columns: readonly ResolvedColumn<T>[],
  id: string,
  delta: number,
): ColumnPrefs {
  const from = columns.findIndex((column) => column.field.id === id);
  const to = Math.min(columns.length - 1, Math.max(0, from + delta));
  if (from < 0 || from === to) return customPrefs(columns);
  const next = [...columns];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return customPrefs(next);
}

/** Move a column to an absolute index (drag and drop). */
export function moveColumnTo<T>(
  columns: readonly ResolvedColumn<T>[],
  id: string,
  index: number,
): ColumnPrefs {
  const from = columns.findIndex((column) => column.field.id === id);
  if (from < 0) return customPrefs(columns);
  return moveColumn(columns, id, Math.min(columns.length - 1, Math.max(0, index)) - from);
}

// --- Narrow containers ----------------------------------------------------------------------

export const DEFAULT_COLUMN_WIDTH = 140;

/**
 * Drops the lowest-priority columns until the rest fit in `available` px, but only while the user
 * has not customised the table (their choice scrolls horizontally instead). Required columns and
 * the very first visible one are never dropped. Returns the ids that remain visible, in order.
 */
export function fitColumns<T>(
  columns: readonly ResolvedColumn<T>[],
  available: number,
  custom: boolean,
): ListField<T>[] {
  const visible = columns.filter((column) => column.visible).map((column) => column.field);
  if (custom || !Number.isFinite(available) || available <= 0) return visible;
  const widthOf = (field: ListField<T>) => field.width ?? DEFAULT_COLUMN_WIDTH;
  let total = visible.reduce((sum, field) => sum + widthOf(field), 0);
  const kept = [...visible];
  // Lowest priority goes first; among equals the field a bigger density added goes before one
  // a smaller density already showed, so a larger size never shows fewer columns than a smaller one.
  const worse = (field: ListField<T>, than: ListField<T>) =>
    field.priority !== than.priority
      ? field.priority < than.priority
      : field.minTier > than.minTier;
  while (total > available) {
    let drop = -1;
    kept.forEach((field, index) => {
      if (field.required === true || index === 0) return;
      if (drop < 0 || worse(field, kept[drop]!)) drop = index;
    });
    if (drop < 0) break;
    total -= widthOf(kept[drop]!);
    kept.splice(drop, 1);
  }
  return kept;
}

/** Position (1-based) of a field among all columns, for "moved to position 3". */
export function columnPosition<T>(columns: readonly ResolvedColumn<T>[], id: string): number {
  return columns.findIndex((column) => column.field.id === id) + 1;
}
