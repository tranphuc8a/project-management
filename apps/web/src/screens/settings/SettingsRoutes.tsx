import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { AppLink } from '../../shell/AppLink';
import { AppearanceTab } from './AppearanceTab';
import { BackupTab } from './BackupTab';
import { EditorsTab } from './EditorsTab';
import { ProfilesTab } from './ProfilesTab';
import { SETTINGS_TABS, tabFromPath, tabPath, type SettingsTabKey } from './settings-model';
import '../projects/projects.css';
import '../executions/executions.css';
import './settings.css';

const panels: Record<SettingsTabKey, () => ReactNode> = {
  appearance: () => <AppearanceTab />,
  profiles: () => <ProfilesTab />,
  editors: () => <EditorsTab />,
  backup: () => <BackupTab />,
};

/**
 * `/settings/:tab`: one route per section, so each has its own link. The section list is a plain
 * wrapping list of links (no horizontal scroll or "more" menu at 390 px).
 */
export function SettingsRoutes({ pathname }: { pathname: string }) {
  const { t } = useT();
  const active = tabFromPath(pathname);
  return (
    <div className="dwp-projects-screen">
      <nav aria-label={t('settings.nav.aria')}>
        <ul className="dwp-set-nav">
          {SETTINGS_TABS.map((tab) => (
            <li key={tab.key}>
              <AppLink
                to={tabPath(tab.key)}
                className={`dwp-set-nav-link${tab.key === active ? ' is-active' : ''}`}
                {...(tab.key === active ? { 'aria-current': 'page' as const } : {})}
              >
                {tab.label}
              </AppLink>
            </li>
          ))}
        </ul>
      </nav>
      <div role="region" aria-label={SETTINGS_TABS.find((tab) => tab.key === active)?.label}>
        {panels[active]()}
      </div>
    </div>
  );
}
