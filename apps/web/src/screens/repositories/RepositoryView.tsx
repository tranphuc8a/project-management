import { useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Tabs, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { fetchGit, getGitStatus, gitKeys, pullGit, pushGit } from '../../api/git';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { BranchesPanel } from './BranchesPanel';
import { ChangesPanel } from './ChangesPanel';
import { CommitPanel } from './CommitPanel';
import { DangerPanel } from './DangerPanel';
import { useDestructiveFlow } from './DestructiveDialog';
import { DiffPanel } from './DiffPanel';
import { GitFailureAlert } from './GitFailureAlert';
import { HistoryPanel } from './HistoryPanel';
import { describeBranch, describeGitError, entryKey, groupStatus, syncText } from './git-model';
import { useGitAction } from './useGitAction';
import './repositories.css';
import '../projects/projects.css';
import '../processes/processes.css';

/** Everything about one project's repository. Mount it with `key={projectId}`. */
export function RepositoryView({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const { message } = AntdApp.useApp();
  const status = useQuery({
    queryKey: gitKeys.status(projectId),
    queryFn: () => getGitStatus(projectId),
  });
  const actions = useGitAction(projectId);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const flow = useDestructiveFlow(projectId, async (result) => {
    await actions.complete(result);
    void message.success(result.summary || 'Đã thực hiện thao tác.');
  });

  if (status.isPending) return <LoadingState label="Đang đọc trạng thái repository" />;
  if (status.isError) {
    const failure = describeGitError(status.error);
    return failure.kind === 'not_repository' ? (
      <EmptyState compact title={failure.title} description={failure.description} />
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

  return (
    <div className="dwp-projects-screen">
      <section className="dwp-project-panel" aria-labelledby="git-status-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="git-status-heading" className="dwp-project-section-title">
            {projectName}
          </Typography.Title>
          <span className="dwp-projects-toolbar-spacer" />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={status.isFetching}
            onClick={() => void actions.refresh()}
          >
            Làm mới
          </Button>
          <Button
            disabled={actions.busy}
            loading={actions.pending === 'fetch'}
            onClick={() => void actions.run('fetch', () => fetchGit(projectId, { prune: false }))}
          >
            Fetch
          </Button>
          <Button
            disabled={actions.busy || branch.detached}
            loading={actions.pending === 'pull'}
            onClick={() => void actions.run('pull', () => pullGit(projectId, {}))}
          >
            Pull
          </Button>
          <Button
            disabled={actions.busy || branch.detached}
            loading={actions.pending === 'push'}
            onClick={() =>
              void actions.run('push', () =>
                pushGit(projectId, { setUpstream: branch.upstream === null }),
              )
            }
          >
            {branch.upstream === null ? 'Push (đặt upstream)' : 'Push'}
          </Button>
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
        {data.conflicts.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            title={`${data.conflicts.length} file đang xung đột`}
            description="Sửa xung đột ngoài portal rồi stage lại; commit bị chặn cho đến lúc đó."
          />
        ) : null}
      </section>

      <div className="dwp-git-layout">
        <div className="dwp-git-column">
          <ChangesPanel
            projectId={projectId}
            status={data}
            selectedKey={selectedKey}
            onSelect={(entry) => setSelectedKey(entryKey(entry))}
            actions={actions}
            onDestructive={flow.start}
          />
          <CommitPanel
            projectId={projectId}
            status={data}
            actions={actions}
            onDestructive={flow.start}
          />
        </div>
        <div className="dwp-git-column">
          <DiffPanel projectId={projectId} entry={selected} />
        </div>
      </div>

      <section className="dwp-project-panel">
        <Tabs
          className="dwp-git-tabs"
          items={[
            { key: 'history', label: 'Lịch sử', children: <HistoryPanel projectId={projectId} /> },
            {
              key: 'branches',
              label: 'Nhánh',
              children: (
                <BranchesPanel projectId={projectId} actions={actions} onDestructive={flow.start} />
              ),
            },
            {
              key: 'danger',
              label: 'Nguy hiểm',
              children: (
                <DangerPanel
                  projectId={projectId}
                  status={data}
                  disabled={actions.busy}
                  onDestructive={flow.start}
                />
              ),
            },
          ]}
        />
      </section>
      {flow.dialog}
    </div>
  );
}
