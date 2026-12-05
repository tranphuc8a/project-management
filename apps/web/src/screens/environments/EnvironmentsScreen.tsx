import { Tabs } from 'antd';
import { useT } from '../../i18n';
import { AuditPanel } from './AuditPanel';
import { EnvPreviewPanel } from './EnvPreviewPanel';
import { ProfilesPanel } from './ProfilesPanel';
import './environments.css';
import '../projects/projects.css';
import '../processes/processes.css';

/** /environments: profiles and variables, per-action resolution preview, secret audit. */
export function EnvironmentsScreen() {
  const { t } = useT();
  return (
    <div className="dwp-projects-screen">
      <Tabs
        className="dwp-env-tabs"
        defaultActiveKey="profiles"
        destroyOnHidden
        items={[
          { key: 'profiles', label: t('env.screen.tabProfiles'), children: <ProfilesPanel /> },
          { key: 'preview', label: t('env.screen.tabPreview'), children: <EnvPreviewPanel /> },
          { key: 'audit', label: t('env.screen.tabAudit'), children: <AuditPanel /> },
        ]}
      />
    </div>
  );
}
