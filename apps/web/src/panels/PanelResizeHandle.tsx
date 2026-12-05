import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '../i18n';
import { clampPanelHeight, heightAfterKey, type PanelBounds } from './panel-model';
import './panels.css';

type Props = {
  /** Current (already clamped) panel height in px. */
  height: number;
  /** Smallest and largest height the panel can have right now. */
  bounds: PanelBounds;
  onChange: (height: number) => void;
  /** Double click: back to the default size. */
  onReset: () => void;
  /** Id of the panel this handle resizes (aria-controls). */
  controls: string;
};

/**
 * Window splitter on the top edge of the panel: drag with the mouse/touch, or focus it and use
 * Up/Down (Shift for bigger steps), Home/End; double click restores the default height. The hit
 * area is 12px tall and shows a grip, so it can be found and grabbed without aiming at a hairline.
 */
export function PanelResizeHandle({ height, bounds, onChange, onReset, controls }: Props) {
  const { t } = useT();
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { startY: event.clientY, startHeight: height };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    onChange(clampPanelHeight(state.startHeight + (state.startY - event.clientY), bounds));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = heightAfterKey(height, event.key, bounds, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
  };

  return (
    <div
      className="dwp-panel-resize"
      data-dragging={dragging || undefined}
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('panel.resize.label')}
      aria-controls={controls}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={height}
      aria-valuetext={t('panel.resize.valueText', { n: height })}
      tabIndex={0}
      title={t('panel.resize.title')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
    >
      <span className="dwp-panel-resize-grip" aria-hidden="true" />
    </div>
  );
}
