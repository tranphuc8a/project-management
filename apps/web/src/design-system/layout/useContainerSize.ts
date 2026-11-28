import { useLayoutEffect, useState, type RefObject } from 'react';
import { containerTier, type ContainerTier } from './page-model';

export type ContainerSize = { width: number; height: number; tier: ContainerTier };

const EMPTY: ContainerSize = { width: 0, height: 0, tier: 'xs' };

/**
 * Size of an element (not of the viewport): the sidebar and the bottom panel make the real work
 * area narrower and shorter than the window. Updates through ResizeObserver; where that does not
 * exist (old browsers, jsdom) the size is read once on mount.
 */
export function useContainerSize<T extends Element>(ref: RefObject<T | null>): ContainerSize {
  const [size, setSize] = useState<ContainerSize>(EMPTY);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const apply = (width: number, height: number) => {
      const w = Math.round(width);
      const h = Math.round(height);
      setSize((current) =>
        current.width === w && current.height === h
          ? current
          : { width: w, height: h, tier: containerTier(w) },
      );
    };
    const rect = element.getBoundingClientRect();
    apply(rect.width, rect.height);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      apply(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}
