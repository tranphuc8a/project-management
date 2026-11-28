import { useCallback, useMemo, useState } from 'react';
import type { ListSize } from './list-model';
import {
  EMPTY_COLUMN_PREFS,
  fieldsForTier,
  moveColumn,
  moveColumnTo,
  readColumnPrefs,
  resolveColumns,
  sizeTier,
  toggleColumn,
  writeColumnPrefs,
  type ColumnPrefs,
  type ListField,
  type ResolvedColumn,
  type Tier,
} from './list-fields';

export type ListColumns<T> = {
  /** The registry the screen declared. */
  fields: readonly ListField<T>[];
  tier: Tier;
  /** Every field in display order with its visibility (what the column manager lists). */
  columns: ResolvedColumn<T>[];
  /** Fields a card or row shows at this tier (the user's column choice only affects the table). */
  tierFields: ListField<T>[];
  /** True once the user hid, showed or moved a column; their choice then wins over the density. */
  custom: boolean;
  setVisible: (id: string, visible: boolean) => void;
  /** Moves a column by `delta` places; returns its new 1-based position. */
  move: (id: string, delta: number) => number;
  moveTo: (id: string, index: number) => number;
  /** Back to the columns of the current density. */
  reset: () => void;
};

/**
 * Column preferences of one list: which table columns are shown and in which order. The choice is
 * remembered per `key` in `dwp.list.<key>.cols.v1`; without one the density decides.
 */
export function useListColumns<T>(
  key: string,
  fields: readonly ListField<T>[],
  size: ListSize,
): ListColumns<T> {
  const [prefs, setPrefs] = useState<ColumnPrefs>(() => readColumnPrefs(key));
  const tier = sizeTier(size);
  const columns = useMemo(() => resolveColumns(fields, tier, prefs), [fields, tier, prefs]);
  const tierFields = useMemo(() => fieldsForTier(fields, tier), [fields, tier]);

  const commit = useCallback(
    (next: ColumnPrefs) => {
      setPrefs(next);
      writeColumnPrefs(key, next);
    },
    [key],
  );

  const setVisible = useCallback(
    (id: string, visible: boolean) => commit(toggleColumn(columns, id, visible)),
    [columns, commit],
  );

  const positionAfter = (next: ColumnPrefs, id: string) => next.order.indexOf(id) + 1;

  const move = useCallback(
    (id: string, delta: number) => {
      const next = moveColumn(columns, id, delta);
      commit(next);
      return positionAfter(next, id);
    },
    [columns, commit],
  );

  const moveTo = useCallback(
    (id: string, index: number) => {
      const next = moveColumnTo(columns, id, index);
      commit(next);
      return positionAfter(next, id);
    },
    [columns, commit],
  );

  const reset = useCallback(() => commit(EMPTY_COLUMN_PREFS), [commit]);

  return {
    fields,
    tier,
    columns,
    tierFields,
    custom: prefs.custom,
    setVisible,
    move,
    moveTo,
    reset,
  };
}
