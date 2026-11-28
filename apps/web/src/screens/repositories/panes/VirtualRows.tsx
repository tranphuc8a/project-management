import {
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type Ref,
} from 'react';
import { useWindowedList } from '../../../design-system';

export type RowProps = {
  style: CSSProperties;
  /** Only on rows of a `grid` (a plain list of lines has no row semantics). */
  'aria-rowindex'?: number;
  'data-index': number;
};

export type VirtualRowsApi = {
  scrollToIndex: (index: number) => void;
  element: HTMLDivElement | null;
  /** Index of the first row at the top of the viewport (for hunk navigation). */
  topIndex: () => number;
};

/**
 * Fixed-height rows in their own scroll area: only the visible rows (plus overscan, plus
 * `keepIndex` so a focused row never unmounts) are in the DOM. Rows are positioned absolutely by
 * index, so the caller spreads `RowProps` on its `role="row"` element and keeps it focusable.
 * `onNearEnd` fires when the last rows come into view (infinite loading).
 */
export function VirtualRows({
  count,
  rowHeight,
  renderRow,
  role = 'grid',
  label,
  className,
  keepIndex = -1,
  onNearEnd,
  nearEndRows = 10,
  contentMinWidth,
  apiRef,
  onKeyDown,
  tabIndex,
  children,
  overscan,
  labelledBy,
  ariaProps,
}: {
  count: number;
  rowHeight: number;
  renderRow: (index: number, props: RowProps) => ReactNode;
  role?: string;
  label?: string;
  labelledBy?: string;
  className?: string;
  keepIndex?: number;
  onNearEnd?: () => void;
  nearEndRows?: number;
  /** CSS width of the rows' parent when it must be wider than the viewport (horizontal scroll). */
  contentMinWidth?: string;
  apiRef?: MutableRefObject<VirtualRowsApi | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  tabIndex?: number;
  overscan?: number;
  children?: ReactNode;
  ariaProps?: Record<string, string | number | boolean | undefined>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const list = useWindowedList({
    containerRef: scrollRef,
    count,
    rowHeight,
    ...(overscan === undefined ? {} : { overscan }),
  });

  useEffect(() => {
    if (!apiRef) return undefined;
    apiRef.current = {
      scrollToIndex: list.scrollToIndex,
      element: scrollRef.current,
      topIndex: () => Math.floor((scrollRef.current?.scrollTop ?? 0) / rowHeight),
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef, list.scrollToIndex, rowHeight]);

  const nearEnd = onNearEnd !== undefined && count > 0 && list.end >= count - nearEndRows;
  useEffect(() => {
    if (nearEnd) onNearEnd?.();
    // `onNearEnd` is expected to guard itself (hasNextPage, isFetching); the window decides when.
  }, [nearEnd, list.end, count]);

  const indexes: number[] = [];
  for (let index = list.start; index < list.end; index += 1) indexes.push(index);
  if (keepIndex >= 0 && keepIndex < count && (keepIndex < list.start || keepIndex >= list.end)) {
    indexes.push(keepIndex);
  }

  return (
    <div
      ref={scrollRef as Ref<HTMLDivElement>}
      role={role}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-rowcount={role === 'grid' || role === 'treegrid' ? count : undefined}
      tabIndex={tabIndex}
      className={['dwp-vrows', 'dwp-scroll', className].filter(Boolean).join(' ')}
      onKeyDown={onKeyDown}
      {...ariaProps}
    >
      <div
        className="dwp-vrows-inner"
        role={role === 'grid' || role === 'treegrid' ? 'rowgroup' : undefined}
        style={{
          height: list.totalHeight,
          ...(contentMinWidth ? { minWidth: contentMinWidth } : {}),
        }}
      >
        {indexes.map((index) =>
          renderRow(index, {
            style: {
              position: 'absolute',
              top: index * rowHeight,
              left: 0,
              right: 0,
              height: rowHeight,
            },
            ...(role === 'grid' || role === 'treegrid' ? { 'aria-rowindex': index + 1 } : {}),
            'data-index': index,
          }),
        )}
      </div>
      {children}
    </div>
  );
}
