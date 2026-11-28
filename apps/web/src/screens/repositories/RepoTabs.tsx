import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './repositories.css';

export type RepoTabDef = {
  key: string;
  label: ReactNode;
  render: () => ReactNode;
};

/**
 * Tabs that stay real tabs at every width: the strip wraps instead of hiding tabs behind an
 * overflow menu, arrow keys / Home / End move between tabs, and a visited panel stays mounted (so
 * a half-written commit message survives a look at another tab).
 */
export function RepoTabs({
  tabs,
  active,
  onChange,
  label,
  idPrefix = 'repo-tab',
}: {
  tabs: readonly RepoTabDef[];
  active: string;
  onChange: (key: string) => void;
  label: string;
  idPrefix?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([active]));
  useEffect(() => {
    setVisited((current) => (current.has(active) ? current : new Set(current).add(active)));
  }, [active]);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.key);
    listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="dwp-repo-tabs">
      <div ref={listRef} role="tablist" aria-label={label} className="dwp-repo-tablist">
        {tabs.map((tab, index) => {
          const selected = tab.key === active;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`${idPrefix}-${tab.key}`}
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${tab.key}`}
              tabIndex={selected ? 0 : -1}
              className={`dwp-repo-tab${selected ? ' is-active' : ''}`}
              onClick={() => onChange(tab.key)}
              onKeyDown={(event) => move(event, index)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) =>
        visited.has(tab.key) || tab.key === active ? (
          <div
            key={tab.key}
            role="tabpanel"
            id={`${idPrefix}-panel-${tab.key}`}
            aria-labelledby={`${idPrefix}-${tab.key}`}
            hidden={tab.key !== active}
            className="dwp-repo-tabpanel"
          >
            {tab.render()}
          </div>
        ) : null,
      )}
    </div>
  );
}
