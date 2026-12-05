import type { RefObject } from 'react';
import { useContainerSize } from '../design-system';
import {
  estimateColumnHeight,
  heightToRatio,
  panelBounds,
  ratioToHeight,
  type PanelBounds,
} from './panel-model';

export type PanelGeometry = {
  /** Height of the content column the panel and the page share. */
  columnHeight: number;
  bounds: PanelBounds;
  /** Docked height in px: the stored ratio, clamped so the page keeps its minimum. */
  height: number;
  /** Ratio to store for a height the user picked. */
  ratioFor: (height: number) => number;
};

/**
 * Pixel size of the docked panel from the stored ratio and the measured content column
 * (`columnRef`); until the column is measured the window height stands in for it. The page body
 * keeps its minimum below the bar and the open tools row, which `reservedHeight` accounts for.
 */
export function usePanelGeometry(
  columnRef: RefObject<Element | null>,
  ratio: number,
  viewportHeight: number,
  /** Height the page takes above its body besides its bar: the open tools row (Tray). */
  reservedHeight = 0,
): PanelGeometry {
  const measured = useContainerSize(columnRef).height;
  const columnHeight = measured > 0 ? measured : estimateColumnHeight(viewportHeight);
  const bounds = panelBounds(columnHeight, viewportHeight, undefined, reservedHeight);
  return {
    columnHeight,
    bounds,
    height: ratioToHeight(ratio, columnHeight, bounds),
    ratioFor: (height) => heightToRatio(height, columnHeight),
  };
}
