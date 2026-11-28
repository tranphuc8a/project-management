import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { getGitStatus, gitKeys } from '../../api/git';
import { getRepoState, gitAdvancedKeys } from '../../api/git-advanced';
import { refreshRepo, repoKeys } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { noteLocationReplaced } from '../../shell/navigation';
import { mergeTabKeys, useAdvancedTabs, type AdvancedRepositoryTab } from './advanced-tabs';
import { BranchesPanel } from './BranchesPanel';
import { ChangesPanel } from './ChangesPanel';
import { CommitPanel } from './CommitPanel';
import { DangerPanel } from './DangerPanel';
import { useDestructiveFlow } from './DestructiveDialog';
import { DiffPanel } from './DiffPanel';
import { GitFailureAlert } from './GitFailureAlert';
import { HistoryPanel } from './HistoryPanel';
import { RemotesPanel } from './RemotesPanel';
import { RepoTabs, type RepoTabDef } from './RepoTabs';
import { SyncPanel } from './SyncPanel';
import { TagsPanel } from './TagsPanel';
import { describeBranch, describeGitError, entryKey, groupStatus, syncText } from './git-model';
import { describeRepoState, repoTarget } from './repo-model';
import { useGitAction } from './useGitAction';
import './repositories.css';
import '../projects/projects.css';
import '../processes/processes.css';

const DEFAULT_TAB = 'changes';

function tabFromUrl(): string {
  return new URLSearchParams(window.location.search).get('tab') ?? DEFAULT_TAB;
}

function writeTab(key: string): void {
  const url = new URL(window.location.href);
  if (key === DEFAULT_TAB) url.searchParams.delete('tab');
  else url.searchParams.set('tab', key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  noteLocationReplaced();
}

/** The selected tab, kept in `?tab=` so a link opens the same tab and a reload keeps it. */
function useTab(): [string, (key: string) => void] {
  const [tab, setTab] = useState(tabFromUrl);
  useEffect(() => {
    const onPop = () => setTab(tabFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const select = useCallback((key: string) => {
    setTab(key);
    writeTab(key);
  }, []);
  return [tab, select];
}

/** Everything about one repository's Git state. Mount it with `key={repo.id}`. */
export function RepositoryView({ repo }: { repo: RepoDto }) {
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const target = useMemo(() => repoTarget(repo.id), [repo.id]);
  const status = useQuery({
    queryKey: gitKeys.status(target),
    queryFn: () => getGitStatus(target),
  });
  const state = useQuery({
    queryKey: gitAdvancedKeys.state(target),
    queryFn: () => getRepoState(target),
    enabled: status.isSuccess,
    retry: false,
  });
  const actions = useGitAction(target);
  const advanced = useAdvancedTabs();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [requestedTab, selectTab] = useTab();
  const flow = useDestructiveFlow(target, async (result) => {
    await actions.complete(result);
    void message.success(result.summary || 'Đã thực hiện thao tác.');
  });

  if (status.isPending) return <LoadingState label="Đang đọc trạng thái repository" />;
  if (status.isError) {
    const failure = describeGitError(status.error);
    return failure.kind === 'not_repository' ? (
      <EmptyState
        compact
        title={failure.title}
        description={failure.description}
        action={
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            onClick={() =>
              void refreshRepo(repo.id).then(async () => {
                await queryClient.invalidateQueries({ queryKey: repoKeys.all });
                await queryClient.invalidateQueries({ queryKey: gitKeys.target(target) });
              })
            }
          >
            Làm mới trạng thái repository
          </Button>
        }
      />
    ) : (
      <ErrorState
        title="Không đọc được trạng thái repository"
        description={failure.description}
        onRetry={() => void status.refetch()}
      />
    );
  }

  const data = status.data;
  const grouped = groupStatus(data);
  const selected =
    [...grouped.conflict, ...grouped.staged, ...grouped.unstaged, ...grouped.untracked].find(
      (entry) => entryKey(entry) === selectedKey,
    ) ?? null;
  const branch = data.branch;
  const repoState = state.data ?? null;
  const inProgress = describeRepoState(repoState);

  const builtin: Array<RepoTabDef & { order: number }> = [
    {
      key: 'changes',
      label: 'Thay đổi',
      order: 10,
      render: () => (
        <div className="dwp-git-layout">
          <div className="dwp-git-column">
            <ChangesPanel
              target={target}
              status={data}
              selectedKey={selectedKey}
              onSelect={(entry) => setSelectedKey(entryKey(entry))}
              actions={actions}
              onDestructive={flow.start}
              onOpenConflicts={
                advanced.some((tab) => tab.key === 'conflicts')
                  ? () => selectTab('conflicts')
                  : undefined
              }
            />
            <CommitPanel
              target={target}
              status={data}
              actions={actions}
              onDestructive={flow.start}
            />
          </div>
          <div className="dwp-git-column">
            <DiffPanel target={target} entry={selected} />
          </div>
        </div>
      ),
    },
    {
      key: 'history',
      label: 'Lịch sử',
      order: 20,
      render: () => (
        <section className="dwp-project-panel" aria-label="Lịch sử">
          <HistoryPanel target={target} />
        </section>
      ),
    },
    {
      key: 'branches',
      label: 'Nhánh',
      order: 30,
      render: () => (
        <section className="dwp-project-panel" aria-label="Nhánh">
          <BranchesPanel repoId={repo.id} actions={actions} onDestructive={flow.start} />
        </section>
      ),
    },
    {
      key: 'remotes',
      label: 'Remote',
      order: 31,
      render: () => (
        <section className="dwp-project-panel" aria-label="Remote">
          <RemotesPanel repoId={repo.id} actions={actions} onDestructive={flow.start} />
        </section>
      ),
    },
    {
      key: 'tags',
      label: 'Tag',
      order: 32,
      render: () => (
        <section className="dwp-project-panel" aria-label="Tag">
          <TagsPanel repoId={repo.id} actions={actions} />
        </section>
      ),
    },
    {
      key: 'sync',
      label: 'Đồng bộ',
      order: 33,
      render: () => (
        <section className="dwp-project-panel" aria-label="Đồng bộ">
          <SyncPanel repoId={repo.id} status={data} actions={actions} onDestructive={flow.start} />
        </section>
      ),
    },
    {
      key: 'danger',
      label: 'Nguy hiểm',
      order: 90,
      render: () => (
        <section className="dwp-project-panel" aria-label="Nguy hiểm">
          <DangerPanel
            target={target}
            status={data}
            disabled={actions.busy}
            onDestructive={flow.start}
          />
        </section>
      ),
    },
  ];
  const context = {
    target,
    repo,
    status: data,
    repoState,
    actions,
    onDestructive: flow.start,
    openTab: selectTab,
  };
  const extra = advanced.map((tab: AdvancedRepositoryTab) => ({
    key: tab.key,
    label: tab.label,
    order: tab.order ?? Number.POSITIVE_INFINITY,
    render: () => tab.render(context),
  }));
  const tabs = mergeTabKeys(builtin, extra);
  const active = tabs.some((tab) => tab.key === requestedTab) ? requestedTab : DEFAULT_TAB;

  return (
    <div className="dwp-projects-screen">
      <section className="dwp-project-panel" aria-labelledby="git-status-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="git-status-heading" className="dwp-project-section-title">
            Trạng thái Git
          </Typography.Title>
          <span className="dwp-projects-toolbar-spacer" />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={status.isFetching}
            onClick={() => void actions.refresh()}
          >
            Làm mới
          </Button>
          <Button onClick={() => selectTab('sync')}>Đồng bộ…</Button>
        </div>
        <dl className="dwp-pp-facts">
          <dt>Nhánh</dt>
          <dd>
            <code>{describeBranch(branch)}</code>
          </dd>
          <dt>Đồng bộ</dt>
          <dd>
            {syncText(branch)}
            {branch.ahead > 0 ? <Tag className="dwp-git-chip">↑ {branch.ahead}</Tag> : null}
            {branch.behind > 0 ? <Tag className="dwp-git-chip">↓ {branch.behind}</Tag> : null}
          </dd>
          <dt>Thay đổi</dt>
          <dd>
            {data.clean
              ? 'Working tree sạch'
              : `${grouped.staged.length} đã stage · ${grouped.unstaged.length} chưa stage · ${grouped.untracked.length} chưa theo dõi · ${grouped.conflict.length} xung đột`}
          </dd>
        </dl>
        {inProgress ? (
          <Alert
            type="warning"
            showIcon
            role="alert"
            title={inProgress.title}
            description={inProgress.description}
            action={
              advanced.some((tab) => tab.key === 'conflicts') ? (
                <Button size="small" onClick={() => selectTab('conflicts')}>
                  {inProgress.conflicted ? 'Mở tab Xung đột' : 'Mở tab Xung đột / thao tác dở'}
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {actions.result ? (
          <Alert
            type="success"
            showIcon
            closable={{ onClose: actions.clear }}
            title={actions.result.summary || 'Đã thực hiện thao tác'}
            description={
              actions.result.output ? (
                <pre className="dwp-git-stderr">{actions.result.output}</pre>
              ) : undefined
            }
            role="status"
          />
        ) : null}
        {actions.failure ? (
          <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
        ) : null}
        {data.conflicts.length > 0 && !inProgress ? (
          <Alert
            type="warning"
            showIcon
            title={`${data.conflicts.length} file đang xung đột`}
            description="Giải quyết xung đột rồi stage lại; commit bị chặn cho đến lúc đó."
          />
        ) : null}
      </section>

      <RepoTabs tabs={tabs} active={active} onChange={selectTab} label={`Git của ${repo.name}`} />
      {flow.dialog}
    </div>
  );
}
