import type { ReactNode } from 'react';
import { Radio } from 'antd';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { useT } from '../../i18n';
import { BranchesPanel } from './BranchesPanel';
import { DangerPanel } from './DangerPanel';
import { RemotesPanel } from './RemotesPanel';
import { TagsPanel } from './TagsPanel';
import { OperationsTab } from './advanced/OperationsTab';
import { ReflogTab } from './advanced/ReflogTab';
import type { AdvancedTabKey } from './advanced/advanced-model';
import type { GitTarget } from '../../api/git-target';
import { ADVANCED_SECTIONS, BRANCH_SECTIONS } from './repo-tabs-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

/** The body of a tab that reads top to bottom: its own single scroll area. */
export function FlowBody({ children }: { children: ReactNode }) {
  return <div className="dwp-repo-flow dwp-scroll">{children}</div>;
}

function SectionSwitch<K extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: K;
  options: ReadonlyArray<{ value: K; label: string }>;
  onChange: (value: K) => void;
}) {
  return (
    <Radio.Group
      className="dwp-repo-sections"
      optionType="button"
      buttonStyle="solid"
      size="small"
      aria-label={label}
      value={value}
      options={options.map((option) => ({ value: option.value, label: option.label }))}
      onChange={(event) => onChange(event.target.value as K)}
    />
  );
}

/** Tab "Nhánh": branches, remotes and tags are sections of one tab; each keeps its own panel. */
export function BranchesTab({
  section,
  onSection,
  repoId,
  actions,
  onDestructive,
}: {
  section: string;
  onSection: (section: string) => void;
  repoId: string;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
}) {
  const { t } = useT();
  const labels: Record<(typeof BRANCH_SECTIONS)[number], string> = {
    branch: t('repo.tab.branches'),
    remote: t('repo.section.remote'),
    tag: t('repo.section.tag'),
  };
  const active = (BRANCH_SECTIONS as readonly string[]).includes(section) ? section : 'branch';
  return (
    <FlowBody>
      <SectionSwitch
        label={t('repo.section.branchesLabel')}
        value={active as (typeof BRANCH_SECTIONS)[number]}
        options={BRANCH_SECTIONS.map((value) => ({ value, label: labels[value] }))}
        onChange={onSection}
      />
      {active === 'branch' ? (
        <section className="dwp-project-panel" aria-label={labels.branch}>
          <BranchesPanel repoId={repoId} actions={actions} onDestructive={onDestructive} />
        </section>
      ) : null}
      {active === 'remote' ? (
        <section className="dwp-project-panel" aria-label={labels.remote}>
          <RemotesPanel repoId={repoId} actions={actions} onDestructive={onDestructive} />
        </section>
      ) : null}
      {active === 'tag' ? (
        <section className="dwp-project-panel" aria-label={labels.tag}>
          <TagsPanel repoId={repoId} actions={actions} />
        </section>
      ) : null}
    </FlowBody>
  );
}

/** Tab "Nâng cao": operations, reflog and the dangerous actions as sections. */
export function AdvancedTab({
  section,
  onSection,
  target,
  status,
  actions,
  onDestructive,
  openTab,
}: {
  section: string;
  onSection: (section: string) => void;
  target: GitTarget;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
  openTab: (key: AdvancedTabKey) => void;
}) {
  const { t } = useT();
  const labels: Record<(typeof ADVANCED_SECTIONS)[number], string> = {
    operations: t('repo.section.operations'),
    reflog: t('repo.section.reflog'),
    danger: t('repo.section.danger'),
  };
  const active = (ADVANCED_SECTIONS as readonly string[]).includes(section)
    ? section
    : 'operations';
  return (
    <FlowBody>
      <SectionSwitch
        label={t('repo.section.advancedLabel')}
        value={active as (typeof ADVANCED_SECTIONS)[number]}
        options={ADVANCED_SECTIONS.map((value) => ({ value, label: labels[value] }))}
        onChange={onSection}
      />
      {active === 'operations' ? <OperationsTab target={target} onOpenTab={openTab} /> : null}
      {active === 'reflog' ? <ReflogTab target={target} onOpenTab={openTab} /> : null}
      {active === 'danger' ? (
        <section className="dwp-project-panel" aria-label={labels.danger}>
          <DangerPanel
            target={target}
            status={status}
            disabled={actions.busy}
            onDestructive={onDestructive}
          />
        </section>
      ) : null}
    </FlowBody>
  );
}
