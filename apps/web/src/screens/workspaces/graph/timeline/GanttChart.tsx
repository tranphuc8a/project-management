import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Button } from 'antd';
import { ZoomInOutlined, ZoomOutOutlined, ExpandOutlined } from '@ant-design/icons';
import { statusTokens, useContainerSize, useDwpTheme } from '../../../../design-system';
import { useT, type TFunction } from '../../../../i18n';
import { formatDuration } from '../../../executions/execution-state';
import { memberStateDisplay } from '../../workspace-model';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  barBox,
  barStyleOf,
  clampZoom,
  formatOffset,
  pixelsPerMs,
  tickMarks,
  tickStep,
  type GanttModel,
  type GanttRow,
} from './gantt-model';

const LABEL_WIDTH = 176;
const LABEL_WIDTH_NARROW = 112;
const NARROW_BELOW = 520;
// Room after the last tick so its label (e.g. "2m05s") does not widen the scroll area at zoom 1.
const PAD_RIGHT = 56;

function stateColor(mode: 'dark' | 'light', row: GanttRow): string {
  const display = memberStateDisplay(row.state);
  const collection = statusTokens[mode][display.kind] as Record<string, { color: string }>;
  return (collection[display.state] ?? collection.Unknown)!.color;
}

/** One sentence per bar: what a screen reader (and the tooltip) says. */
export function barSentence(
  row: GanttRow,
  t: TFunction,
  labelOf: (memberId: string) => string,
): string[] {
  const parts = [
    t('wsdag.tl.bar.times', {
      start: formatOffset(row.startMs),
      end: row.open ? t('wsdag.tl.bar.now') : formatOffset(row.endMs),
      duration: formatDuration(row.durationMs),
    }),
  ];
  if (row.maxAttempts > 1 && row.attempt > 0) {
    parts.push(t('wsdag.tl.attempt', { n: row.attempt, max: row.maxAttempts }));
  }
  if (row.tolerated) parts.push(t('wsdag.tl.tolerated'));
  if (row.overridden) parts.push(t('wsdag.tl.overridden'));
  if (row.gatedBy && row.waitMs > 0) {
    parts.push(
      t('wsdag.tl.waited', { wait: formatDuration(row.waitMs), name: labelOf(row.gatedBy) }),
    );
  }
  if (row.critical) parts.push(t('wsdag.tl.criticalWord'));
  return parts;
}

export type GanttChartProps = {
  model: GanttModel;
  labelOf: (memberId: string) => string;
  selectedId: string | null;
  onSelect: (memberId: string) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
};

/**
 * The Gantt chart of one run, drawn with plain CSS boxes (no chart library): one row per node that
 * ran, a bar from its real start to its real end, a time axis and zoom. Every bar is a button
 * with the state in words and a line style besides its colour; rows move with the arrow keys.
 */
export function GanttChart({
  model,
  labelOf,
  selectedId,
  onSelect,
  zoom,
  onZoom,
}: GanttChartProps) {
  const { t } = useT();
  const { mode } = useDwpTheme();
  const scrollRef = useRef<HTMLDivElement>(null);
  const size = useContainerSize(scrollRef);
  const tipId = useId();
  const barRefs = useRef(new Map<string, HTMLButtonElement>());
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const pendingCenter = useRef<number | null>(null);

  const narrow = size.width > 0 && size.width < NARROW_BELOW;
  const labelWidth = narrow ? LABEL_WIDTH_NARROW : LABEL_WIDTH;
  const trackFit = Math.max(120, size.width - labelWidth - PAD_RIGHT);
  const pxPerMs = pixelsPerMs(trackFit, model.durationMs, zoom);
  const trackWidth = Math.ceil(model.durationMs * pxPerMs);
  const step = tickStep(pxPerMs);
  const ticks = useMemo(() => tickMarks(model.durationMs, step), [model.durationMs, step]);

  const ids = useMemo(() => model.rows.map((row) => row.memberId), [model.rows]);
  const roving =
    active !== null && ids.includes(active)
      ? active
      : selectedId !== null && ids.includes(selectedId)
        ? selectedId
        : (ids[0] ?? null);

  // Keep the centre of the view where it was when the zoom changes.
  const changeZoom = useCallback(
    (next: number) => {
      const element = scrollRef.current;
      if (element && trackWidth > 0) {
        pendingCenter.current =
          (element.scrollLeft + element.clientWidth / 2) / (labelWidth + trackWidth);
      }
      onZoom(clampZoom(next));
    },
    [onZoom, trackWidth, labelWidth],
  );
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const center = pendingCenter.current;
    if (!element || center === null) return;
    pendingCenter.current = null;
    element.scrollLeft = Math.max(0, center * (labelWidth + trackWidth) - element.clientWidth / 2);
  }, [trackWidth, labelWidth]);

  // Ctrl + wheel zooms (a plain wheel keeps scrolling); the listener must not be passive.
  const zoomRef = useRef({ zoom, changeZoom });
  zoomRef.current = { zoom, changeZoom };
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const { zoom: current, changeZoom: change } = zoomRef.current;
      change(event.deltaY < 0 ? current * ZOOM_STEP : current / ZOOM_STEP);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const move = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      changeZoom(zoom * ZOOM_STEP);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      changeZoom(zoom / ZOOM_STEP);
      return;
    }
    if (event.key === '0') {
      event.preventDefault();
      changeZoom(MIN_ZOOM);
      return;
    }
    if (event.key === 'Escape') {
      setDismissed(true);
      return;
    }
    if (roving === null) return;
    const index = ids.indexOf(roving);
    let next = index;
    if (event.key === 'ArrowDown') next = Math.min(ids.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    else return;
    event.preventDefault();
    const id = ids[next];
    if (id === undefined) return;
    setActive(id);
    barRefs.current.get(id)?.focus();
  };

  const tipTarget = hover ?? focused;
  const tipRow =
    !dismissed && tipTarget !== null ? model.rows.find((r) => r.memberId === tipTarget) : undefined;
  useEffect(() => setDismissed(false), [hover, focused]);
  // Escape hides the hint even when the pointer, not the keyboard, put it there (WCAG 1.4.13).
  const tipShown = tipRow !== undefined;
  useEffect(() => {
    if (!tipShown) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setDismissed(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tipShown]);
  const ROW = 44;
  const tipIndex = tipRow ? model.rows.indexOf(tipRow) : -1;
  const tipBox = tipRow ? barBox(tipRow, pxPerMs) : null;
  const trackStyle = { width: trackWidth } as CSSProperties;

  return (
    <div className="dwp-tl-chart" data-testid="tl-chart">
      <div className="dwp-tl-zoombar" role="group" aria-label={t('wsdag.tl.zoom.group')}>
        <Button
          size="small"
          icon={<ZoomOutOutlined aria-hidden="true" />}
          aria-label={t('wsdag.tl.zoom.out')}
          disabled={zoom <= MIN_ZOOM}
          onClick={() => changeZoom(zoom / ZOOM_STEP)}
          data-testid="tl-zoom-out"
        />
        <Button
          size="small"
          icon={<ZoomInOutlined aria-hidden="true" />}
          aria-label={t('wsdag.tl.zoom.in')}
          disabled={zoom >= MAX_ZOOM}
          onClick={() => changeZoom(zoom * ZOOM_STEP)}
          data-testid="tl-zoom-in"
        />
        <Button
          size="small"
          icon={<ExpandOutlined aria-hidden="true" />}
          disabled={zoom === MIN_ZOOM}
          onClick={() => changeZoom(MIN_ZOOM)}
          data-testid="tl-zoom-fit"
        >
          {t('wsdag.tl.zoom.fit')}
        </Button>
        <span
          className="dwp-tl-zoomlevel"
          role="status"
          aria-live="polite"
          data-testid="tl-zoom-level"
        >
          {t('wsdag.tl.zoom.level', { z: Math.round(zoom * 10) / 10 })}
        </span>
      </div>
      <div
        ref={scrollRef}
        className="dwp-tl-scroll"
        role="group"
        aria-label={t('wsdag.tl.chart.label')}
        aria-describedby={`${tipId}-keys`}
        onKeyDown={move}
        data-testid="tl-scroll"
      >
        <div className="dwp-tl-canvas" style={{ width: labelWidth + trackWidth + PAD_RIGHT }}>
          <div className="dwp-tl-axis" style={{ height: 28 }} aria-hidden="true">
            <div className="dwp-tl-corner" style={{ width: labelWidth }} />
            <div className="dwp-tl-axis-track" style={{ width: trackWidth + PAD_RIGHT }}>
              {ticks.map((at) => (
                <span key={at} className="dwp-tl-tick" style={{ left: at * pxPerMs }}>
                  {formatOffset(at)}
                </span>
              ))}
            </div>
          </div>
          {model.rows.map((row) => {
            const box = barBox(row, pxPerMs);
            const style = barStyleOf(row.state, row.tolerated);
            const display = memberStateDisplay(row.state);
            const name = labelOf(row.memberId);
            const sentence = barSentence(row, t, labelOf).join('. ');
            const selected = selectedId === row.memberId;
            return (
              <div
                key={row.memberId}
                className="dwp-tl-row"
                style={{ height: ROW }}
                data-critical={row.critical ? 'true' : undefined}
              >
                <div className="dwp-tl-label" style={{ width: labelWidth }}>
                  <span className="dwp-tl-name" title={name}>
                    {name}
                  </span>
                  <span className="dwp-tl-state">
                    {display.label}
                    {row.critical ? ` · ${t('wsdag.tl.criticalWord')}` : ''}
                  </span>
                </div>
                <div className="dwp-tl-track" style={trackStyle}>
                  {ticks.map((at) => (
                    <span
                      key={at}
                      className="dwp-tl-grid"
                      style={{ left: at * pxPerMs }}
                      aria-hidden="true"
                    />
                  ))}
                  <button
                    type="button"
                    ref={(element) => {
                      if (element) barRefs.current.set(row.memberId, element);
                      else barRefs.current.delete(row.memberId);
                    }}
                    className="dwp-tl-bar"
                    style={
                      {
                        left: box.left,
                        width: box.width,
                        '--dwp-dag-state': stateColor(mode, row),
                      } as CSSProperties
                    }
                    data-testid={`tl-bar-${row.memberId}`}
                    data-state={row.state}
                    data-line={style}
                    data-critical={row.critical ? 'true' : undefined}
                    data-open={row.open ? 'true' : undefined}
                    aria-pressed={selected}
                    aria-describedby={tipRow?.memberId === row.memberId ? tipId : undefined}
                    tabIndex={roving === row.memberId ? 0 : -1}
                    onClick={() => {
                      setActive(row.memberId);
                      onSelect(row.memberId);
                    }}
                    onMouseEnter={() => setHover(row.memberId)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => {
                      setActive(row.memberId);
                      setFocused(row.memberId);
                    }}
                    onBlur={() => setFocused(null)}
                  >
                    <span className="dwp-visually-hidden">{name}: </span>
                    <span className="dwp-tl-bar-text">
                      {display.label} · {formatDuration(row.durationMs)}
                      {row.maxAttempts > 1 && row.attempt > 0
                        ? ` · ${t('wsdag.tl.attemptShort', { n: row.attempt, max: row.maxAttempts })}`
                        : ''}
                    </span>
                    <span className="dwp-visually-hidden">. {sentence}</span>
                  </button>
                </div>
              </div>
            );
          })}
          {tipRow && tipBox ? (
            <div
              id={tipId}
              role="tooltip"
              className="dwp-tl-tip"
              style={{
                left: Math.min(labelWidth + tipBox.left, labelWidth + trackWidth - 220),
                top: 28 + (tipIndex + 1) * ROW + 2,
              }}
              data-testid="tl-tip"
            >
              <strong>{labelOf(tipRow.memberId)}</strong>
              <span>{memberStateDisplay(tipRow.state).label}</span>
              {barSentence(tipRow, t, labelOf).map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <p id={`${tipId}-keys`} className="dwp-dag-keys">
        {t('wsdag.tl.chart.keys')}
      </p>
    </div>
  );
}
