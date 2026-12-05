import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { Table, type TableColumnsType } from 'antd';
import { listSizeVars, type ListSize, type ViewMode } from './list-model';
import { DEFAULT_COLUMN_WIDTH, fitColumns, type FieldContext, type ListField } from './list-fields';
import { useListRegion } from './ListRegion';
import type { ListColumns } from './useListColumns';
import './table.css';
import './list-view.css';

export type ListItemContext = { size: ListSize; mode: ViewMode };

export type ListSort = {
  /** `sortKey` of the field the list is sorted by, or null. */
  key: string | null;
  direction: 'asc' | 'desc';
  /** A click on a sortable column header. */
  onChange: (key: string, direction: 'asc' | 'desc') => void;
};

/** A table with more rows than this on one page is virtualised (only the visible rows exist). */
export const VIRTUAL_MIN_ROWS = 60;
const HEADER_FALLBACK = 40;

export type ListViewProps<T> = {
  items: readonly T[];
  getKey: (item: T) => string | number;
  /** The mode to draw (already resolved for the viewport) and the density. */
  mode: ViewMode;
  size: ListSize;
  /** Accessible name of the list or table. */
  label: string;
  /**
   * The screen's field registry plus the user's column choice (`useListColumns`). When given, cards,
   * rows and table columns are all drawn from it and `renderCard`/`renderRow`/`columns` are unused.
   */
  fields?: ListColumns<T>;
  /** Sort state shown on the table header; header clicks report through `onChange`. */
  sort?: ListSort;
  /** false: never virtualise (several tables share one scroll area, e.g. grouped lists). */
  virtualize?: boolean;
  /** Content of one card (grid). Falls back to `renderRow` inside a card. */
  renderCard?: (item: T, context: ListItemContext) => ReactNode;
  /** Content of one compact row (list). */
  renderRow?: (item: T, context: ListItemContext) => ReactNode;
  /** Columns of the table (detail). */
  columns?: TableColumnsType<T>;
  /** Extra class of the `<li>` rows, e.g. an existing row style. */
  rowClassName?: string;
  /** Extra class of the element that wraps the table. */
  tableWrapClassName?: string;
  /** Per-item class and data attributes of the `<li>`. */
  itemProps?: (item: T) => HTMLAttributes<HTMLLIElement> & Record<`data-${string}`, string>;
  className?: string;
};

function hasContent(node: ReactNode): boolean {
  return node !== null && node !== undefined && node !== false && node !== '';
}

/** One field of one item, wrapped so the DOM says which field it is (`data-field`). */
function FieldSlot<T>({
  field,
  item,
  context,
}: {
  field: ListField<T>;
  item: T;
  context: FieldContext;
}) {
  const content = field.render(item, context);
  if (!hasContent(content)) return null;
  return (
    <span className="dwp-field" data-field={field.id}>
      {content}
    </span>
  );
}

function FieldLayout<T>({
  fields,
  item,
  context,
}: {
  fields: readonly ListField<T>[];
  item: T;
  context: FieldContext;
}) {
  const of = (role: ListField<T>['role']) =>
    fields.filter((field) => (field.role ?? 'meta') === role);
  const group = (role: NonNullable<ListField<T>['role']>, className: string) => {
    const list = of(role);
    if (list.length === 0) return null;
    return (
      <div className={className}>
        {list.map((field) => (
          <Fragment key={field.id}>
            <FieldSlot field={field} item={item} context={context} />
          </Fragment>
        ))}
      </div>
    );
  };
  const blocks = of('block');
  return (
    <>
      {group('primary', 'dwp-fl-primary')}
      {group('meta', 'dwp-fl-meta')}
      {blocks.map((field) => (
        <div key={field.id} className="dwp-fl-block">
          <FieldSlot field={field} item={item} context={context} />
        </div>
      ))}
      {group('fact', 'dwp-fl-facts')}
      {group('actions', 'dwp-fl-actions')}
    </>
  );
}

/**
 * Draws a page of items as cards, compact rows or a multi-column table. The density comes from CSS
 * variables made of design tokens, so every mode scales the same way; with `fields` the density
 * also decides how much information each item shows (docs/design/10 §C2).
 */
export function ListView<T>({
  items,
  getKey,
  mode,
  size,
  label,
  fields,
  sort,
  virtualize = true,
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
  const region = useListRegion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(HEADER_FALLBACK);

  const fieldContext: FieldContext | null = fields ? { tier: fields.tier, size, mode } : null;
  const regionWidth = region?.size.width ?? 0;
  const regionHeight = region?.size.height ?? 0;
  const tableFields = fields ? fitColumns(fields.columns, regionWidth, fields.custom) : [];
  const virtual =
    virtualize &&
    mode === 'detail' &&
    region !== null &&
    regionHeight > 0 &&
    items.length > VIRTUAL_MIN_ROWS;

  // Measured, not guessed: the header's height depends on density and font.
  useLayoutEffect(() => {
    if (!virtual) return;
    const header = rootRef.current?.querySelector<HTMLElement>(
      '.ant-table-header, .ant-table-thead',
    );
    const measured = header?.getBoundingClientRect().height ?? 0;
    if (measured > 0 && Math.round(measured) !== headerHeight)
      setHeaderHeight(Math.round(measured));
  });

  if (mode === 'detail') {
    let tableColumns: TableColumnsType<T> | undefined = columns;
    let totalWidth = 0;
    if (fields && fieldContext) {
      const widths = tableFields.map((field) => field.width ?? DEFAULT_COLUMN_WIDTH);
      totalWidth = widths.reduce((sum, width) => sum + width, 0);
      // A virtual body needs a pixel width on every column; the first one takes what is left.
      const spare = virtual ? Math.max(0, regionWidth - totalWidth) : 0;
      tableColumns = tableFields.map((field, index): TableColumnsType<T>[number] => {
        const active = sort?.key != null && sort.key === field.sortKey;
        const width = widths[index]! + (index === 0 ? spare : 0);
        return {
          key: field.id,
          title: field.label,
          ...(virtual || index > 0 ? { width } : {}),
          ...(field.sortKey && sort
            ? {
                sorter: true,
                sortDirections: ['ascend', 'descend'] as const,
                sortOrder: active ? (sort.direction === 'asc' ? 'ascend' : 'descend') : null,
                showSorterTooltip: false,
              }
            : {}),
          render: (_value: unknown, item: T) => (
            <FieldSlot field={field} item={item} context={fieldContext} />
          ),
        };
      });
    }
    const scroll = {
      x: Math.max(totalWidth, regionWidth),
      y: Math.max(160, regionHeight - headerHeight - 2),
    };
    return (
      <div
        ref={rootRef}
        className={root}
        data-mode={mode}
        data-size={size}
        data-virtual={virtual ? 'true' : undefined}
        style={{ ...style, ['--dwp-lv-table-min' as string]: `${totalWidth}px` }}
      >
        <div className={tableWrapClassName ?? 'dwp-lv-table-wrap'}>
          <Table<T>
            size="small"
            tableLayout="fixed"
            rowKey={getKey}
            pagination={false}
            columns={tableColumns ?? []}
            dataSource={items as T[]}
            aria-label={label}
            onChange={(_pagination, _filters, sorter) => {
              const changed = Array.isArray(sorter) ? sorter[0] : sorter;
              const field = tableFields.find((item) => item.id === changed?.columnKey);
              if (field?.sortKey && sort && changed?.order) {
                sort.onChange(field.sortKey, changed.order === 'ascend' ? 'asc' : 'desc');
              }
            }}
            {...(itemProps
              ? {
                  // The table's `<tr>` carries the same class and data attributes as the `<li>`.
                  onRow: (item: T) => {
                    const { className: rowClass, ...rest } = itemProps(item);
                    return { ...rest, ...(rowClass ? { className: rowClass } : {}) };
                  },
                }
              : {})}
            {...(virtual ? { virtual: true, scroll } : {})}
          />
        </div>
      </div>
    );
  }

  const isGrid = mode === 'grid';
  const render = isGrid ? (renderCard ?? renderRow) : renderRow;
  return (
    <div ref={rootRef} className={root} data-mode={mode} data-size={size} style={style}>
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
              {fields && fieldContext ? (
                <FieldLayout fields={fields.tierFields} item={item} context={fieldContext} />
              ) : (
                render?.(item, context)
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
