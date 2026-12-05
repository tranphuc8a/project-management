import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './layout.css';

export type TabDef = {
  key: string;
  label: ReactNode;
  /** Count or dot after the label (Conflicts 2, Tasks •). */
  badge?: ReactNode;
  disabled?: boolean;
  /** Content of the tab panel. A visited panel stays mounted (hidden) so half-typed input survives. */
  render?: () => ReactNode;
};

export type TabStripProps = {
  tabs: readonly TabDef[];
  active: string;
  onChange: (key: string) => void;
  /** Accessible name of the tablist. */
  label: string;
  idPrefix?: string;
  /**
   * For a caller that renders the one visible panel itself: the id of that panel, given to the
   * selected tab as `aria-controls` (unselected tabs control nothing that exists).
   */
  panelId?: (key: string) => string;
  /**
   * `scroll` keeps one row and scrolls sideways (the selected tab scrolls into view); `wrap`
   * lets the strip take more rows, for screens that have not been given a one-row layout yet.
   */
  overflow?: 'scroll' | 'wrap';
  className?: string;
  panelClassName?: string;
};

function nextEnabled(tabs: readonly TabDef[], from: number, step: 1 | -1): number {
  for (let offset = 1; offset <= tabs.length; offset += 1) {
    const index = (from + step * offset + tabs.length * 2) % tabs.length;
    if (!tabs[index]?.disabled) return index;
  }
  return from;
}

/**
 * The one tab control of the app (role=tablist). Arrow keys / Home / End move between tabs,
 * disabled tabs are skipped. With `render` on the tabs it also owns the panels.
 */
export function TabStrip({
  tabs,
  active,
  onChange,
  label,
  idPrefix = 'tab',
  panelId,
  overflow = 'scroll',
  className,
  panelClassName,
}: TabStripProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([active]));
  useEffect(() => {
    setVisited((current) => (current.has(active) ? current : new Set(current).add(active)));
  }, [active]);

  useEffect(() => {
    const selected = listRef.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    selected?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = nextEnabled(tabs, index, 1);
    else if (event.key === 'ArrowLeft') next = nextEnabled(tabs, index, -1);
    else if (event.key === 'Home') next = tabs[0]?.disabled ? nextEnabled(tabs, 0, 1) : 0;
    else if (event.key === 'End') {
      const last = tabs.length - 1;
      next = tabs[last]?.disabled ? nextEnabled(tabs, last, -1) : last;
    } else return;
    event.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.key);
    listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  const withPanels = tabs.some((tab) => tab.render);

  return (
    <div className={['dwp-tabs', className].filter(Boolean).join(' ')}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        className="dwp-tabs-strip"
        data-overflow={overflow}
      >
        {tabs.map((tab, index) => {
          const selected = tab.key === active;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`${idPrefix}-${tab.key}`}
              aria-selected={selected}
              {...(withPanels
                ? { 'aria-controls': `${idPrefix}-panel-${tab.key}` }
                : panelId && selected
                  ? { 'aria-controls': panelId(tab.key) }
                  : {})}
              tabIndex={selected ? 0 : -1}
              disabled={tab.disabled}
              className={`dwp-tab${selected ? ' is-active' : ''}`}
              onClick={() => onChange(tab.key)}
              onKeyDown={(event) => move(event, index)}
            >
              {tab.label}
              {tab.badge !== undefined && tab.badge !== null ? (
                <span className="dwp-tab-badge">{tab.badge}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {withPanels
        ? tabs.map((tab) =>
            tab.render && (visited.has(tab.key) || tab.key === active) ? (
              <div
                key={tab.key}
                role="tabpanel"
                id={`${idPrefix}-panel-${tab.key}`}
                aria-labelledby={`${idPrefix}-${tab.key}`}
                hidden={tab.key !== active}
                className={['dwp-tabpanel', panelClassName].filter(Boolean).join(' ')}
              >
                {tab.render()}
              </div>
            ) : null,
          )
        : null}
    </div>
  );
}
