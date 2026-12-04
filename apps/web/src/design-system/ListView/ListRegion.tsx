import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useContainerSize, type ContainerSize } from '../layout/useContainerSize';
import { useScrollFocusable } from '../layout/useScrollFocusable';
import './list-view.css';

type RegionValue = { element: HTMLElement | null; size: ContainerSize };
const RegionContext = createContext<RegionValue | null>(null);

/** The scroll area a `ListView` lives in (or null in a plain page): its size drives virtualisation. */
export function useListRegion(): RegionValue | null {
  return useContext(RegionContext);
}

export type ListRegionProps = {
  children: ReactNode;
  /** Fixed strip above the list (a notice such as "list truncated"); it never scrolls away. */
  top?: ReactNode;
  /** Fixed strip under the list (pagination); it never scrolls away. */
  footer?: ReactNode;
  className?: string;
};

/**
 * Fills the height of a `workbench` page: ONE scroll area for the list (the table header sticks
 * to its top) and a footer that stays at the bottom of the region instead of the end of the page.
 */
export function ListRegion({ children, top, footer, className }: ListRegionProps) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const ref = useMemo(() => ({ current: element }), [element]);
  const size = useContainerSize(ref);
  // A list that holds only text (an empty state, a message) still has to be reachable by keyboard.
  useScrollFocusable(ref);
  const value = useMemo(() => ({ element, size }), [element, size]);
  return (
    <div className={['dwp-region', className].filter(Boolean).join(' ')}>
      {top ? <div className="dwp-region-top">{top}</div> : null}
      <RegionContext.Provider value={value}>
        <div ref={setElement} className="dwp-region-scroll dwp-scroll">
          {children}
        </div>
      </RegionContext.Provider>
      {footer}
    </div>
  );
}
