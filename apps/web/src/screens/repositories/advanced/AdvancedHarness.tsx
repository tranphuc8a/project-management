import { useMemo, useState } from 'react';
import { Tabs, Typography } from 'antd';
import { useT } from '../../../i18n';
import type { GitTarget } from '../../../api/git-target';
import { ConflictsTab } from './ConflictsTab';
import { HistoryGraphTab } from './HistoryGraphTab';
import { OperationsTab } from './OperationsTab';
import { ReflogTab } from './ReflogTab';
import { StashTab } from './StashTab';
import type { AdvancedTabKey } from './advanced-model';
import './advanced.css';

/** `?repo=ID` (independent repository) or `?project=ID` (legacy project route). */
export function targetFromSearch(search: string): GitTarget | null {
  const params = new URLSearchParams(search);
  const repo = params.get('repo');
  if (repo) return { kind: 'repo', id: repo };
  const project = params.get('project');
  return project ? { kind: 'project', id: project } : null;
}

/**
 * Development and e2e page (`/_git-advanced?repo=ID`) that mounts the five advanced tabs without
 * depending on the repository detail screen. Enabled like the design-system gallery.
 */
export function AdvancedHarness({ search }: { search: string }) {
  const { t } = useT();
  const target = useMemo(() => targetFromSearch(search), [search]);
  const [active, setActive] = useState<AdvancedTabKey>('graph');
  if (!target) {
    return (
      <Typography.Paragraph role="alert">
        {t('adv.harness.missingTarget', { repo: '?repo=ID', project: '?project=ID' })}
      </Typography.Paragraph>
    );
  }
  const common = { target, onOpenTab: setActive };
  return (
    <div className="dwp-adv-harness">
      <Typography.Title level={1} className="dwp-adv-harness-title">
        {t('adv.harness.title', { id: target.id })}
      </Typography.Title>
      <Tabs
        className="dwp-git-tabs"
        destroyOnHidden
        activeKey={active}
        onChange={(key) => setActive(key as AdvancedTabKey)}
        items={[
          { key: 'graph', label: t('adv.tab.graph'), children: <HistoryGraphTab {...common} /> },
          {
            key: 'operations',
            label: t('adv.tab.operations'),
            children: <OperationsTab {...common} />,
          },
          { key: 'stash', label: t('adv.tab.stash'), children: <StashTab {...common} /> },
          { key: 'reflog', label: t('adv.tab.reflog'), children: <ReflogTab {...common} /> },
          {
            key: 'conflicts',
            label: t('adv.tab.conflicts'),
            children: <ConflictsTab {...common} />,
          },
        ]}
      />
    </div>
  );
}
