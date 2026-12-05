import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { computeWindow, scrollTopForIndex, WINDOW_OVERSCAN, type WindowRange } from './page-model';
import { useContainerSize } from './useContainerSize';

export type WindowedList = WindowRange & {
  /** Scrolls so that row `index` is visible, also when that row is not mounted. */
  scrollToIndex: (index: number) => void;
  /** Visible slice length, for `aria-rowcount` style bookkeeping. */
  rendered: number;
};

/**
 * Virtualises a list of fixed-height rows inside a scroll container: only the visible rows (plus
 * `overscan`) are mounted, a spacer above them and a total height keep the scrollbar honest.
 *
 *   const list = useWindowedList({ containerRef, count: items.length, rowHeight: 28 });
 *   <div ref={containerRef} className="dwp-scroll" style={{ height: '100%' }}>
 *     <div style={{ height: list.totalHeight, position: 'relative' }}>
 *       <div style={{ transform: `translateY(${list.offsetTop}px)` }}>
 *         {items.slice(list.start, list.end).map(...)}
 *
 * Rows must keep `aria-rowindex = index + 1` (and the container `aria-rowcount`) because the rows
 * that are not mounted are absent from the accessibility tree.
 */
export function useWindowedList({
  containerRef,
  count,
  rowHeight,
  overscan = WINDOW_OVERSCAN,
}: {
  containerRef: RefObject<HTMLElement | null>;
  count: number;
  rowHeight: number;
  overscan?: number;
}): WindowedList {
  const { height: viewportHeight } = useContainerSize(containerRef);
  const [scrollTop, setScrollTop] = useState(0);
  const scrollTopRef = useRef(0);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    let frame = 0;
    const onScroll = () => {
      scrollTopRef.current = element.scrollTop;
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setScrollTop(scrollTopRef.current);
      });
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      element.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [containerRef]);

  const range = computeWindow({ count, rowHeight, scrollTop, viewportHeight, overscan });

  const scrollToIndex = useCallback(
    (index: number) => {
      const element = containerRef.current;
      if (!element) return;
      const next = scrollTopForIndex({
        index,
        rowHeight,
        count,
        scrollTop: element.scrollTop,
        viewportHeight: element.clientHeight,
      });
      if (next !== element.scrollTop) element.scrollTop = next;
    },
    [containerRef, count, rowHeight],
  );

  return { ...range, scrollToIndex, rendered: range.end - range.start };
}
