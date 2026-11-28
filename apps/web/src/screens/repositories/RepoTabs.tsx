import type { ReactNode } from 'react';
import { TabStrip } from '../../design-system/layout';
import './repositories.css';

export type RepoTabDef = {
  key: string;
  label: ReactNode;
  render: () => ReactNode;
};

/**
 * The Git tabs: the shared `TabStrip` in `wrap` mode (the strip takes more rows instead of
 * scrolling sideways) until the Repository screen gets its one-row layout (LR-5a). A visited panel
 * stays mounted, so a half-written commit message survives a look at another tab.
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
  return (
    <TabStrip
      tabs={tabs}
      active={active}
      onChange={onChange}
      label={label}
      idPrefix={idPrefix}
      overflow="wrap"
      className="dwp-repo-tabs"
      panelClassName="dwp-repo-tabpanel"
    />
  );
}
