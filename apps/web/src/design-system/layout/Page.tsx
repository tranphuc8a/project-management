import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { InfoCircleOutlined, ToolOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { useT } from '../../i18n';
import { KeyHint } from '../KeyHint';
import { type PageKind } from './page-model';
import { useTrayState } from './useLayoutPrefs';
import { useScrollFocusable } from './useScrollFocusable';
import './layout.css';

// --- Page kind override ----------------------------------------------------------------------

/** What a screen tells its Page about the Tray it puts into the PageBar's tools slot. */
export type PageTrayInfo = {
  /** Accessible name of the tools row. */
  label?: string;
  /** Applied filters/options, shown in the "Tools (n)" button. */
  count?: number;
  /** Remembers the open/closed state per screen (`dwp.layout.v1`). */
  stateKey?: string;
};

type PageContextValue = {
  setKind: (kind: PageKind | null) => void;
  setTray: (info: PageTrayInfo | null) => void;
  trayEl: HTMLElement | null;
  actionsEl: HTMLElement | null;
  summaryEl: HTMLElement | null;
};
const PageContext = createContext<PageContextValue | null>(null);

/**
 * A screen that lives under a `flow` route but needs panes of its own (Repository detail under
 * Repositories, a run under Workflows) declares it while it is mounted; the route default
 * returns when it unmounts.
 */
export function usePageKind(kind: PageKind): void {
  const context = useContext(PageContext);
  useLayoutEffect(() => {
    if (!context) return undefined;
    context.setKind(kind);
    return () => context.setKind(null);
  }, [context, kind]);
}

/**
 * Screens do not render the Page (the shell does), so they hand content to it through slots:
 * `PageTray` (the tools row), `PageActions` (right side of the bar) and `PageSummary` (muted line
 * after the title). The children are portalled into the bar, so they keep the screen's React
 * context and state while living in the Page's DOM.
 */
export function PageActions({ children }: { children: ReactNode }) {
  const context = useContext(PageContext);
  return context?.actionsEl ? createPortal(children, context.actionsEl) : null;
}

export function PageSummary({ children }: { children: ReactNode }) {
  const context = useContext(PageContext);
  return context?.summaryEl ? createPortal(children, context.summaryEl) : null;
}

export type PageTrayProps = PageTrayInfo & { children: ReactNode };

export function PageTray({ label, count, stateKey, children }: PageTrayProps) {
  const context = useContext(PageContext);
  const setTray = context?.setTray;
  useLayoutEffect(() => {
    if (!setTray) return undefined;
    setTray({
      ...(label !== undefined ? { label } : {}),
      ...(count !== undefined ? { count } : {}),
      ...(stateKey !== undefined ? { stateKey } : {}),
    });
    return () => setTray(null);
  }, [setTray, label, count, stateKey]);
  return context?.trayEl ? createPortal(children, context.trayEl) : null;
}

// --- PageBar -----------------------------------------------------------------------------------

export type PageBarTools = {
  open: boolean;
  onToggle: () => void;
  /** Number of filters/options currently applied, shown as "Tools (n)". */
  count?: number;
  /** id of the Tray this button controls. */
  controls?: string;
};

export type PageBarProps = {
  title: string;
  /** What the page is for: not a line of the page but a tooltip behind the "?" button. */
  description?: ReactNode;
  /** Muted one-line summary next to the title ("340 projects · 2 filters"). */
  summary?: ReactNode;
  /** Shown before the title (back link, breadcrumb). */
  leading?: ReactNode;
  /** Primary action(s) and Focus/menu buttons, right aligned. */
  actions?: ReactNode;
  tools?: PageBarTools;
};

/** The single 36px bar of a page: title once, summary, tools toggle and actions. */
export function PageBar({ title, description, summary, leading, actions, tools }: PageBarProps) {
  const descriptionId = useId();
  const { t } = useT();
  return (
    <header className="dwp-page-bar">
      {leading ? <div className="dwp-page-bar-leading">{leading}</div> : null}
      <h1
        className="dwp-page-title"
        {...(description ? { 'aria-describedby': descriptionId } : {})}
      >
        {title}
      </h1>
      {description ? (
        <>
          <span id={descriptionId} className="dwp-visually-hidden">
            {description}
          </span>
          <Tooltip title={description} placement="bottomLeft">
            <button type="button" className="dwp-page-hint" aria-label={t('page.hint')}>
              <InfoCircleOutlined aria-hidden="true" />
            </button>
          </Tooltip>
        </>
      ) : null}
      {summary ? <span className="dwp-page-summary">{summary}</span> : null}
      <div className="dwp-page-bar-actions">
        {tools ? (
          <Tooltip title={<KeyHint keys={['Ctrl', 'Shift', 'L']} />}>
            <Button
              type="text"
              className="dwp-tools-toggle"
              icon={<ToolOutlined aria-hidden="true" />}
              aria-expanded={tools.open}
              {...(tools.controls ? { 'aria-controls': tools.controls } : {})}
              onClick={tools.onToggle}
            >
              {tools.count ? t('page.toolsCount', { n: tools.count }) : t('page.tools')}
            </Button>
          </Tooltip>
        ) : null}
        {actions}
      </div>
    </header>
  );
}

// --- Tray --------------------------------------------------------------------------------------

export type TrayProps = {
  open: boolean;
  /** Receives the tools row element (its natural height is what the Tray takes when open). */
  rowRef?: Ref<HTMLDivElement>;
  /** Accessible name of the tools row. */
  label: string;
  id?: string;
  children: ReactNode;
};

/**
 * Collapsible tools row (search, filters, display options) under the PageBar. Closed it takes no
 * room and its controls leave the tab order; open it is one row, never a block of rows.
 */
export function Tray({ open, rowRef, label, id, children }: TrayProps) {
  return (
    <div className="dwp-tray" data-open={open} id={id}>
      <div className="dwp-tray-clip" inert={!open}>
        <div ref={rowRef} className="dwp-tray-row" role="toolbar" aria-label={label}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Reports the height of the open tools row, and 0 when it closes or goes away. */
function useTrayReserve(row: HTMLElement | null, report: ((height: number) => void) | undefined) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useLayoutEffect(() => {
    const emit = (height: number) => reportRef.current?.(height);
    if (!row) {
      emit(0);
      return undefined;
    }
    const measure = () => emit(Math.ceil(row.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') return () => emit(0);
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => {
      observer.disconnect();
      emit(0);
    };
  }, [row]);
}

// --- Page --------------------------------------------------------------------------------------

export type PageProps = {
  /** Route default; `usePageKind` overrides it while a screen with panes is mounted. */
  kind?: PageKind;
  title: string;
  description?: ReactNode;
  summary?: ReactNode;
  leading?: ReactNode;
  actions?: ReactNode;
  /** Content of the Tray. When given, the PageBar gets the "Tools (n)" toggle. */
  tray?: ReactNode;
  /** Remembers the tray state per screen (`dwp.layout.v1`). */
  trayKey?: string;
  trayLabel?: string;
  /** Applied filters/options, shown in the tools button. */
  trayCount?: number;
  /** false: no bar (design-system gallery, harnesses); the body still owns the scroll. */
  bar?: boolean;
  /** Scroll position returns to the top when this changes (the pathname). */
  scrollResetKey?: string;
  /** id of the body (the skip link target). `null` for a Page nested inside another one. */
  bodyId?: string | null;
  /**
   * Height the open tools row takes (0 when closed or absent), reported whenever it changes. The
   * shell subtracts it when it bounds the docked bottom panel, so the body keeps its minimum.
   */
  onTrayReserveChange?: (height: number) => void;
  children: ReactNode;
};

/**
 * The frame of a route inside the shell: PageBar (fixed), Tray (collapsible) and PageBody (the
 * only vertical scroll area of a `flow` page; a `workbench` body does not scroll and hands its
 * height to the panes). It fills the height the shell gives it and never grows past it, so the
 * document itself never scrolls and the bottom panel stays in the window.
 */
export function Page({
  kind = 'flow',
  title,
  description,
  summary,
  leading,
  actions,
  tray,
  trayKey = 'default',
  trayLabel,
  trayCount,
  bar = true,
  scrollResetKey,
  bodyId = 'main-content',
  onTrayReserveChange,
  children,
}: PageProps) {
  const { t } = useT();
  const [override, setOverride] = useState<PageKind | null>(null);
  const effectiveKind = override ?? kind;
  const [slotTray, setSlotTray] = useState<PageTrayInfo | null>(null);
  const [trayEl, setTrayEl] = useState<HTMLElement | null>(null);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [summaryEl, setSummaryEl] = useState<HTMLElement | null>(null);
  const context = useMemo<PageContextValue>(
    () => ({ setKind: setOverride, setTray: setSlotTray, trayEl, actionsEl, summaryEl }),
    [trayEl, actionsEl, summaryEl],
  );
  const trayId = useId();
  const [trayOpen, setTrayOpen] = useTrayState(slotTray?.stateKey ?? trayKey);
  const hasTray = (tray !== undefined && tray !== null) || slotTray !== null;
  const shownTrayCount = trayCount ?? slotTray?.count;
  const bodyRef = useRef<HTMLDivElement>(null);
  useScrollFocusable(bodyRef);
  const [trayRowEl, setTrayRowEl] = useState<HTMLDivElement | null>(null);
  useTrayReserve(trayOpen && hasTray ? trayRowEl : null, onTrayReserveChange);

  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [scrollResetKey]);

  const toggleTray = useCallback(() => setTrayOpen((current) => !current), [setTrayOpen]);

  useEffect(() => {
    if (!hasTray) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        toggleTray();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasTray, toggleTray]);

  return (
    <PageContext.Provider value={context}>
      <div className="dwp-page" data-kind={effectiveKind}>
        {bar ? (
          <PageBar
            title={title}
            description={description}
            summary={summary ?? <span ref={setSummaryEl} className="dwp-slot" />}
            leading={leading}
            actions={
              <>
                {actions}
                <span ref={setActionsEl} className="dwp-slot" />
              </>
            }
            {...(hasTray
              ? {
                  tools: {
                    open: trayOpen,
                    onToggle: toggleTray,
                    controls: trayId,
                    ...(shownTrayCount !== undefined ? { count: shownTrayCount } : {}),
                  },
                }
              : {})}
          />
        ) : null}
        {hasTray ? (
          <Tray
            open={trayOpen}
            label={trayLabel ?? slotTray?.label ?? t('page.trayLabel')}
            id={trayId}
            rowRef={setTrayRowEl}
          >
            {tray}
            <span ref={setTrayEl} className="dwp-slot" />
          </Tray>
        ) : null}
        <div
          ref={bodyRef}
          {...(bodyId ? { id: bodyId } : {})}
          tabIndex={-1}
          className="dwp-page-body dwp-scroll"
          data-kind={effectiveKind}
        >
          {effectiveKind === 'flow' ? <div className="dwp-page-content">{children}</div> : children}
        </div>
      </div>
    </PageContext.Provider>
  );
}
