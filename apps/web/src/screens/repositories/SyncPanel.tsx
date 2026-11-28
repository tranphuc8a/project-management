import { useState } from 'react';
import { Alert, Button, Checkbox, Radio, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { gitKeys, listGitBranches, listGitRemotes } from '../../api/git';
import { fetchRepo, pullRepo, pushRepo } from '../../api/repos';
import { EmptyState, LoadingState } from '../../design-system';
import { describeGitError, syncText } from './git-model';
import {
  branchOptions,
  buildSyncRequest,
  emptySyncSelection,
  localBranchNames,
  pullModeLabels,
  remoteBranchNames,
  repoTarget,
  syncBlocker,
  type SyncKind,
  type SyncSelection,
} from './repo-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  repoId: string;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

/**
 * Fetch, pull and push with an explicit remote (and branch). Nothing is chosen for the user: there
 * is no "fetch all", no bare pull or push, and the buttons stay disabled until the choices are
 * made. Pull by rebase and force push rewrite history, so they only start the confirmation flow.
 */
export function SyncPanel({ repoId, status, actions, onDestructive }: Props) {
  const target = repoTarget(repoId);
  const remotes = useQuery({
    queryKey: gitKeys.remotes(target),
    queryFn: () => listGitRemotes(target),
  });
  const branches = useQuery({
    queryKey: gitKeys.branches(target),
    queryFn: () => listGitBranches(target),
  });
  // Each operation keeps its own choices: picking a branch to pull must not change the one to push.
  const [forms, setForms] = useState<Record<SyncKind, SyncSelection>>({
    fetch: emptySyncSelection,
    pull: emptySyncSelection,
    push: emptySyncSelection,
  });
  const [typed, setTyped] = useState<Record<SyncKind, string>>({ fetch: '', pull: '', push: '' });
  const [remote, setRemote] = useState<string | null>(null);
  const update = (kind: SyncKind, patch: Partial<SyncSelection>) =>
    setForms((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
  /** The choices of one operation, with the shared remote. */
  const sel = (kind: SyncKind): SyncSelection => ({ ...forms[kind], remote });

  if (remotes.isPending || branches.isPending)
    return <LoadingState label="Đang tải remote và nhánh" />;
  if (remotes.isError || branches.isError) {
    return (
      <Alert
        type="error"
        showIcon
        role="alert"
        title="Không tải được remote hoặc nhánh"
        description={describeGitError(remotes.error ?? branches.error).description}
        action={
          <Button
            size="small"
            onClick={() => {
              void remotes.refetch();
              void branches.refetch();
            }}
          >
            Thử lại
          </Button>
        }
      />
    );
  }
  if (remotes.data.length === 0) {
    return (
      <EmptyState
        compact
        title="Chưa có remote để đồng bộ"
        description="Fetch, pull và push cần một remote cụ thể. Thêm remote ở tab Remote."
      />
    );
  }

  const all = branches.data.branches;
  const remoteNames = remoteBranchNames(all, remote);
  const localNames = localBranchNames(all);
  const branch = status.branch;
  const busy = actions.busy;

  const branchSelect = (kind: SyncKind, known: string[], id: string, label: string) => (
    <Select
      id={id}
      className="dwp-git-select"
      aria-label={label}
      placeholder={kind === 'fetch' ? 'Mọi nhánh của remote (tùy chọn)' : 'Chọn nhánh'}
      showSearch
      allowClear={kind === 'fetch'}
      searchValue={typed[kind]}
      onSearch={(text) => setTyped((current) => ({ ...current, [kind]: text }))}
      value={forms[kind].branch}
      disabled={remote === null}
      options={branchOptions(known, typed[kind])}
      onChange={(value: string | undefined) => {
        update(kind, { branch: value ?? null });
        setTyped((current) => ({ ...current, [kind]: '' }));
      }}
    />
  );

  const run = (kind: SyncKind) => {
    const request = buildSyncRequest(kind, sel(kind));
    if (!request) return;
    if (request.kind === 'fetch') {
      void actions.run('fetch', () => fetchRepo(repoId, request.input));
    } else if (request.kind === 'pull') {
      if (request.input.mode === 'rebase') {
        onDestructive({
          operation: 'pull',
          remote: request.input.remote,
          branch: request.input.branch,
          mode: 'rebase',
        });
        return;
      }
      void actions.run('pull', () => pullRepo(repoId, request.input));
    } else {
      void actions.run('push', () => pushRepo(repoId, request.input));
    }
  };

  const blocker = (kind: SyncKind) => syncBlocker(kind, sel(kind));

  return (
    <div className="dwp-git-tab">
      <Alert
        type="info"
        showIcon
        title="Chọn remote và nhánh trước khi chạy"
        description="Portal không có “fetch tất cả” hay pull/push mặc định: mỗi thao tác mạng chỉ chạy với remote (và nhánh) bạn chọn rõ ràng."
      />
      <dl className="dwp-pp-facts">
        <dt>Nhánh hiện tại</dt>
        <dd>
          <code>{branch.name ?? 'HEAD tách rời'}</code>
        </dd>
        <dt>So với upstream</dt>
        <dd>{syncText(branch)}</dd>
      </dl>

      <div className="dwp-project-form-row">
        <label htmlFor="sync-remote" className="dwp-git-label">
          Remote
        </label>
        <Select
          id="sync-remote"
          className="dwp-git-select"
          placeholder="Chọn remote"
          aria-required
          value={remote}
          options={remotes.data.map((item) => ({ value: item.name, label: item.name }))}
          onChange={(value: string) => {
            setRemote(value);
            // A branch of another remote means nothing here.
            setForms((current) => ({
              fetch: { ...current.fetch, branch: null },
              pull: { ...current.pull, branch: null },
              push: current.push,
            }));
          }}
        />
      </div>

      <section className="dwp-repo-sync-card" aria-labelledby="sync-fetch-heading">
        <Typography.Title level={3} id="sync-fetch-heading" className="dwp-git-group-title">
          Fetch
        </Typography.Title>
        <Typography.Text type="secondary">
          Lấy dữ liệu mới từ remote đã chọn, không đụng tới working tree.
        </Typography.Text>
        <div className="dwp-project-form-row">
          <label htmlFor="sync-fetch-branch" className="dwp-git-label">
            Nhánh
          </label>
          {branchSelect('fetch', remoteNames, 'sync-fetch-branch', 'Nhánh để fetch')}
          <Checkbox
            checked={forms.fetch.tags}
            onChange={(e) => update('fetch', { tags: e.target.checked })}
          >
            Kèm tag
          </Checkbox>
          <Checkbox
            checked={forms.fetch.prune}
            onChange={(e) => update('fetch', { prune: e.target.checked })}
          >
            Dọn tracking branch đã bị xóa (prune)
          </Checkbox>
        </div>
        <div className="dwp-project-form-row">
          <Button
            type="primary"
            disabled={busy || blocker('fetch') !== null}
            loading={actions.pending === 'fetch'}
            onClick={() => run('fetch')}
          >
            Fetch
          </Button>
          {blocker('fetch') ? (
            <Typography.Text type="secondary">{blocker('fetch')}</Typography.Text>
          ) : null}
        </div>
      </section>

      <section className="dwp-repo-sync-card" aria-labelledby="sync-pull-heading">
        <Typography.Title level={3} id="sync-pull-heading" className="dwp-git-group-title">
          Pull
        </Typography.Title>
        <Typography.Text type="secondary">
          Đưa nhánh của remote vào nhánh hiện tại. Nhánh phải có trên remote.
        </Typography.Text>
        <div className="dwp-project-form-row">
          <label htmlFor="sync-pull-branch" className="dwp-git-label">
            Nhánh remote
          </label>
          {branchSelect('pull', remoteNames, 'sync-pull-branch', 'Nhánh để pull')}
        </div>
        <Radio.Group
          aria-label="Cách pull"
          value={forms.pull.pullMode}
          onChange={(event) => update('pull', { pullMode: event.target.value })}
          className="dwp-repo-radios"
        >
          {(['ff-only', 'merge', 'rebase'] as const).map((mode) => (
            <Radio key={mode} value={mode}>
              {pullModeLabels[mode]}
            </Radio>
          ))}
        </Radio.Group>
        <div className="dwp-project-form-row">
          <Button
            type="primary"
            danger={forms.pull.pullMode === 'rebase'}
            disabled={busy || blocker('pull') !== null || branch.detached}
            loading={actions.pending === 'pull'}
            onClick={() => run('pull')}
          >
            {forms.pull.pullMode === 'rebase' ? 'Pull (rebase)…' : 'Pull'}
          </Button>
          {blocker('pull') ? (
            <Typography.Text type="secondary">{blocker('pull')}</Typography.Text>
          ) : null}
        </div>
      </section>

      <section className="dwp-repo-sync-card" aria-labelledby="sync-push-heading">
        <Typography.Title level={3} id="sync-push-heading" className="dwp-git-group-title">
          Push
        </Typography.Title>
        <Typography.Text type="secondary">
          Đẩy một nhánh local lên remote đã chọn, không ghi đè lịch sử.
        </Typography.Text>
        <div className="dwp-project-form-row">
          <label htmlFor="sync-push-branch" className="dwp-git-label">
            Nhánh local
          </label>
          {branchSelect('push', localNames, 'sync-push-branch', 'Nhánh để push')}
          <Checkbox
            checked={forms.push.setUpstream}
            onChange={(e) => update('push', { setUpstream: e.target.checked })}
          >
            Đặt upstream
          </Checkbox>
          <Checkbox
            checked={forms.push.tags}
            onChange={(e) => update('push', { tags: e.target.checked })}
          >
            Kèm tag
          </Checkbox>
        </div>
        <div className="dwp-project-form-row">
          <Button
            type="primary"
            disabled={busy || blocker('push') !== null}
            loading={actions.pending === 'push'}
            onClick={() => run('push')}
          >
            Push
          </Button>
          <Button
            danger
            disabled={busy || blocker('push') !== null}
            onClick={() =>
              remote &&
              forms.push.branch &&
              onDestructive({
                operation: 'forcePush',
                remote,
                branch: forms.push.branch,
              })
            }
          >
            Force push…
          </Button>
          {blocker('push') ? (
            <Typography.Text type="secondary">{blocker('push')}</Typography.Text>
          ) : null}
        </div>
      </section>
    </div>
  );
}
