import { Tabs } from 'antd';
import { AuditPanel } from './AuditPanel';
import { EnvPreviewPanel } from './EnvPreviewPanel';
import { ProfilesPanel } from './ProfilesPanel';
import './environments.css';
import '../projects/projects.css';
import '../processes/processes.css';

/** /environments: profiles and variables, per-action resolution preview, secret audit. */
export function EnvironmentsScreen() {
  return (
    <div className="dwp-projects-screen">
      <Tabs
        className="dwp-env-tabs"
        defaultActiveKey="profiles"
        destroyOnHidden
        items={[
          { key: 'profiles', label: 'Profile', children: <ProfilesPanel /> },
          { key: 'preview', label: 'Giải biến', children: <EnvPreviewPanel /> },
          { key: 'audit', label: 'Nhật ký secret', children: <AuditPanel /> },
        ]}
      />
    </div>
  );
}
