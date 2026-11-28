import { useRef, type ReactNode } from 'react';
import { Splitter } from 'antd';
import { useSplitRatio } from './useLayoutPrefs';
import { useContainerSize } from './useContainerSize';
import './layout.css';

export type MasterDetailProps = {
  /** Remembers the split position per screen/tab (`dwp.layout.v1`). */
  storageKey: string;
  master: ReactNode;
  detail: ReactNode;
  /** Initial share of the master pane (0..1) until the user drags it. */
  defaultMaster?: number;
  /** Minimum widths (px) of each pane. */
  masterMin?: number;
  detailMin?: number;
  /** The master pane can be dragged shut (and re-opened) with the splitter buttons. */
  collapsible?: boolean;
  /** `auto` stacks the panes (master above) when the container is narrower than `stackBelow`. */
  orientation?: 'horizontal' | 'vertical' | 'auto';
  stackBelow?: number;
  masterLabel?: string;
  detailLabel?: string;
};

/**
 * Master-detail split (list | details) on antd `Splitter`: drag or use the arrow keys on the
 * divider to resize, collapse the master to give the detail the whole width. Every pane is its
 * own scroll area; the component fills the height of its parent and never grows past it.
 */
export function MasterDetail({
  storageKey,
  master,
  detail,
  defaultMaster = 0.3,
  masterMin = 240,
  detailMin = 320,
  collapsible = true,
  orientation = 'auto',
  stackBelow = 640,
  masterLabel,
  detailLabel,
}: MasterDetailProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { width } = useContainerSize(rootRef);
  const [stored, setStored] = useSplitRatio(storageKey);
  const vertical =
    orientation === 'vertical' || (orientation === 'auto' && width > 0 && width < stackBelow);
  const ratio = stored ?? defaultMaster;

  return (
    <div
      ref={rootRef}
      className="dwp-master-detail"
      data-orientation={vertical ? 'vertical' : 'horizontal'}
    >
      <Splitter
        key={vertical ? 'vertical' : 'horizontal'}
        orientation={vertical ? 'vertical' : 'horizontal'}
        onResizeEnd={(sizes) => {
          const [first = 0, second = 0] = sizes;
          // A collapsed pane (size 0) is a toggle, not a position worth remembering.
          if (first > 0 && second > 0) setStored(first / (first + second));
        }}
      >
        <Splitter.Panel
          className="dwp-pane dwp-scroll"
          defaultSize={`${Math.round(ratio * 1000) / 10}%`}
          {...(vertical ? {} : { min: masterMin })}
          collapsible={collapsible}
        >
          <div
            className="dwp-pane-content"
            {...(masterLabel ? { role: 'region', 'aria-label': masterLabel } : {})}
          >
            {master}
          </div>
        </Splitter.Panel>
        <Splitter.Panel className="dwp-pane dwp-scroll" {...(vertical ? {} : { min: detailMin })}>
          <div
            className="dwp-pane-content"
            {...(detailLabel ? { role: 'region', 'aria-label': detailLabel } : {})}
          >
            {detail}
          </div>
        </Splitter.Panel>
      </Splitter>
    </div>
  );
}
