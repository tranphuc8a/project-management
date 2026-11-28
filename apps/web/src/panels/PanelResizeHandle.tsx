import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import {
  clampPanelHeight,
  heightAfterKey,
  PANEL_DEFAULT_HEIGHT,
  PANEL_MIN_HEIGHT,
  panelMaxHeight,
} from './panel-model';
import './panels.css';

type Props = {
  /** Current (already clamped) panel height in px. */
  height: number;
  viewportHeight: number;
  onChange: (height: number) => void;
  /** Id of the panel this handle resizes (aria-controls). */
  controls: string;
};

/**
 * Window splitter on the top edge of the panel: drag with the mouse/touch, or focus it and use
 * Up/Down (Shift for bigger steps), Home/End; double click restores the default height.
 */
export function PanelResizeHandle({ height, viewportHeight, onChange, controls }: Props) {
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);
  const max = panelMaxHeight(viewportHeight);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { startY: event.clientY, startHeight: height };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    onChange(clampPanelHeight(state.startHeight + (state.startY - event.clientY), viewportHeight));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = heightAfterKey(height, event.key, viewportHeight, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
  };

  return (
    <div
      className="dwp-panel-resize"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Đổi chiều cao bảng công cụ"
      aria-controls={controls}
      aria-valuemin={PANEL_MIN_HEIGHT}
      aria-valuemax={max}
      aria-valuenow={height}
      aria-valuetext={`${height} điểm ảnh`}
      tabIndex={0}
      title="Kéo hoặc dùng phím mũi tên lên/xuống để đổi chiều cao; nhấp đúp để đặt lại"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onChange(clampPanelHeight(PANEL_DEFAULT_HEIGHT, viewportHeight))}
    />
  );
}
