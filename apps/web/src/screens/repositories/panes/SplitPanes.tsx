import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useSplitRatio } from '../../../design-system';
import { useT } from '../../../i18n';
import './panes.css';

export type PaneSpec = {
  id: string;
  /** Names the pane for the divider's accessible name. */
  label: string;
  node: ReactNode;
  hidden?: boolean;
  /** Minimum size in px along the split direction. */
  min?: number;
  /** Share of the container (0..1) until the user drags the divider. */
  initial?: number;
  /** Accessible name of the pane region. */
  region?: string;
};

const MAX_SHARE = 0.75;
const KEY_STEP = 0.02;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * A row (or column) of panes with draggable dividers. Every pane but the last keeps a share of the
 * container remembered per `storageKey`; the last one takes the rest. A hidden pane takes no room
 * and its divider goes with it. Up to three panes (two resizable shares).
 */
export function SplitPanes({
  storageKey,
  panes,
  orientation = 'horizontal',
  className,
}: {
  storageKey: string;
  panes: readonly PaneSpec[];
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [firstShare, setFirstShare] = useSplitRatio(`${storageKey}.${panes[0]?.id ?? 'a'}`);
  const [secondShare, setSecondShare] = useSplitRatio(`${storageKey}.${panes[1]?.id ?? 'b'}`);
  const shares = [firstShare, secondShare];
  const setters = [setFirstShare, setSecondShare];
  const vertical = orientation === 'vertical';
  const visible = panes
    .map((pane, index) => ({ pane, index }))
    .filter((entry) => entry.pane.hidden !== true);

  const containerSize = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    return (vertical ? rect?.height : rect?.width) ?? 0;
  };

  const shareOf = (pane: PaneSpec, index: number) => shares[index] ?? pane.initial ?? 0.3;

  const resize = (index: number, share: number) => {
    const size = containerSize();
    const minShare = size > 0 ? (panes[index]?.min ?? 0) / size : 0.1;
    setters[index]?.(clamp(share, Math.min(minShare, MAX_SHARE), MAX_SHARE));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>, index: number) => {
    const element = paneRefs.current[panes[index]?.id ?? ''];
    const size = containerSize();
    if (!element || size <= 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const start = element.getBoundingClientRect();
    const move = (next: globalThis.PointerEvent) => {
      const edge = vertical ? start.top : start.left;
      const position = vertical ? next.clientY : next.clientX;
      resize(index, (position - edge) / size);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    const pane = panes[index];
    if (!pane) return;
    const grow = vertical ? 'ArrowDown' : 'ArrowRight';
    const shrink = vertical ? 'ArrowUp' : 'ArrowLeft';
    const step = event.shiftKey ? KEY_STEP * 5 : KEY_STEP;
    const current = shareOf(pane, index);
    if (event.key === grow) resize(index, current + step);
    else if (event.key === shrink) resize(index, current - step);
    else if (event.key === 'Home') resize(index, 0);
    else if (event.key === 'End') resize(index, MAX_SHARE);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={rootRef}
      className={['dwp-split', className].filter(Boolean).join(' ')}
      data-orientation={orientation}
    >
      {visible.map(({ pane, index }, position) => {
        const last = position === visible.length - 1;
        const share = shareOf(pane, index);
        const sizeProp = vertical ? 'minHeight' : 'minWidth';
        return (
          <div
            key={pane.id}
            className="dwp-split-item"
            data-last={last}
            style={last ? undefined : { flex: `0 1 ${Math.round(share * 1000) / 10}%` }}
          >
            <div
              ref={(element) => {
                paneRefs.current[pane.id] = element;
              }}
              className="dwp-split-pane"
              data-pane={pane.id}
              style={pane.min ? { [sizeProp]: `min(${pane.min}px, 100%)` } : undefined}
              {...(pane.region ? { role: 'region', 'aria-label': pane.region } : {})}
            >
              {pane.node}
            </div>
            {last ? null : (
              <div
                role="separator"
                tabIndex={0}
                aria-orientation={vertical ? 'horizontal' : 'vertical'}
                aria-label={t('repo.split.resize', { name: pane.label })}
                aria-valuemin={0}
                aria-valuemax={Math.round(MAX_SHARE * 100)}
                aria-valuenow={Math.round(share * 100)}
                className="dwp-split-handle"
                onPointerDown={(event) => onPointerDown(event, index)}
                onKeyDown={(event) => onKeyDown(event, index)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
