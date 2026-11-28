import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { Table, type TableColumnsType } from 'antd';
import { listSizeVars, type ListSize, type ViewMode } from './list-model';
import './list-view.css';

export type ListItemContext = { size: ListSize; mode: ViewMode };

export type ListViewProps<T> = {
  items: readonly T[];
  getKey: (item: T) => string | number;
  /** The mode to draw (already resolved for the viewport) and the density. */
  mode: ViewMode;
  size: ListSize;
  /** Accessible name of the list or table. */
  label: string;
  /** Content of one card (grid). Falls back to `renderRow` inside a card. */
  renderCard?: (item: T, context: ListItemContext) => ReactNode;
  /** Content of one compact row (list). */
  renderRow: (item: T, context: ListItemContext) => ReactNode;
  /** Columns of the table (detail). */
  columns: TableColumnsType<T>;
  /** Extra class of the `<li>` rows, e.g. an existing row style. */
  rowClassName?: string;
  /** Extra class of the element that wraps the table. */
  tableWrapClassName?: string;
  /** Per-item class and data attributes of the `<li>`. */
  itemProps?: (item: T) => HTMLAttributes<HTMLLIElement> & Record<`data-${string}`, string>;
  className?: string;
};

/**
 * Draws a page of items as cards, compact rows or a multi-column table. The density comes from CSS
 * variables made of design tokens, so every mode scales the same way.
 */
export function ListView<T>({
  items,
  getKey,
  mode,
  size,
  label,
  renderCard,
  renderRow,
  columns,
  rowClassName,
  tableWrapClassName,
  itemProps,
  className,
}: ListViewProps<T>) {
  const context: ListItemContext = { size, mode };
  const style = listSizeVars(size) as CSSProperties;
  const root = ['dwp-lv', className].filter(Boolean).join(' ');

  if (mode === 'detail') {
    return (
      <div className={root} data-mode={mode} data-size={size} style={style}>
        <div className={tableWrapClassName ?? 'dwp-lv-table-wrap'}>
          <Table<T>
            size="small"
            tableLayout="fixed"
            rowKey={getKey}
            pagination={false}
            columns={columns}
            dataSource={items as T[]}
            aria-label={label}
          />
        </div>
      </div>
    );
  }

  const isGrid = mode === 'grid';
  const render = isGrid ? (renderCard ?? renderRow) : renderRow;
  return (
    <div className={root} data-mode={mode} data-size={size} style={style}>
      <ul className={isGrid ? 'dwp-lv-grid' : 'dwp-lv-list'} aria-label={label}>
        {items.map((item) => {
          const extra = itemProps?.(item) ?? {};
          const { className: itemClass, ...rest } = extra;
          const base = isGrid
            ? 'dwp-lv-card'
            : ['dwp-lv-row', rowClassName].filter(Boolean).join(' ');
          return (
            <li
              key={getKey(item)}
              {...rest}
              className={[base, itemClass].filter(Boolean).join(' ')}
            >
              {render(item, context)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
