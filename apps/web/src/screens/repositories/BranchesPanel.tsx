import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitBranch, GitOperationRequest } from '@dwp/contracts';
import {
  checkoutGit,
  createGitBranch,
  executeGitOperation,
  gitKeys,
  listGitBranches,
  listGitRemotes,
} from '../../api/git';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { describeGitError, maskRemoteUrl, type GitFailure } from './git-model';
import { GitFailureAlert } from './GitFailureAlert';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  projectId: string;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

function BranchRow({
  branch,
  busy,
  onCheckout,
  onDelete,
  onDeleteForce,
}: {
  branch: GitBranch;
  busy: boolean;
  onCheckout: () => void;
  onDelete: () => void;
  onDeleteForce: () => void;
}) {
  return (
    <li className="dwp-git-branch">
      <span className="dwp-git-branch-name">
        <code>{branch.name}</code>
        {branch.current ? <Tag>nhánh hiện tại</Tag> : null}
        {branch.gone ? <Tag>upstream đã mất</Tag> : null}
      </span>
      <span className="dwp-pp-meta">
        {branch.upstream ? `${branch.upstream}` : 'chưa có upstream'}
        {branch.ahead > 0 ? ` · đi trước ${branch.ahead}` : ''}
        {branch.behind > 0 ? ` · phía sau ${branch.behind}` : ''}
        {branch.subject ? ` · ${branch.subject}` : ''}
      </span>
      {branch.kind === 'local' && !branch.current ? (
        <span className="dwp-pp-actions">
          <Button
            size="small"
            disabled={busy}
            onClick={onCheckout}
            aria-label={`Checkout ${branch.name}`}
          >
            Checkout
          </Button>
          <Button
            size="small"
            disabled={busy}
            onClick={onDelete}
            aria-label={`Xóa nhánh ${branch.name}`}
          >
            Xóa
          </Button>
          <Button
            size="small"
            danger
            disabled={busy}
            onClick={onDeleteForce}
            aria-label={`Xóa nhánh ${branch.name} (force)`}
          >
            Xóa (force)…
          </Button>
        </span>
      ) : null}
    </li>
  );
}

/** Branches (create, checkout, delete) and remotes with credentials masked. */
export function BranchesPanel({ projectId, actions, onDestructive }: Props) {
  const branches = useQuery({
    queryKey: gitKeys.branches(projectId),
    queryFn: () => listGitBranches(projectId),
  });
  const remotes = useQuery({
    queryKey: gitKeys.remotes(projectId),
    queryFn: () => listGitRemotes(projectId),
  });
  const [name, setName] = useState('');
  const [switchTo, setSwitchTo] = useState(true);
  const [dirty, setDirty] = useState<{ ref: string; failure: GitFailure } | null>(null);

  if (branches.isPending) return <LoadingState label="Đang tải nhánh" />;
  if (branches.isError) {
    return (
      <ErrorState
        title="Không tải được danh sách nhánh"
        description={describeGitError(branches.error).description}
        onRetry={() => void branches.refetch()}
      />
    );
  }
  const local = branches.data.branches.filter((branch) => branch.kind === 'local');
  const remote = branches.data.branches.filter((branch) => branch.kind === 'remote');

  const checkout = (ref: string) => {
    setDirty(null);
    void actions.run('checkout', () => checkoutGit(projectId, { ref, force: false }), {
      onError: (error) => {
        const failure = describeGitError(error);
        if (failure.kind !== 'dirty') return false;
        setDirty({ ref, failure });
        return true;
      },
    });
  };

  const create = async () => {
    const done = await actions.run('create-branch', () =>
      createGitBranch(projectId, { name: name.trim(), checkout: switchTo }),
    );
    if (done) setName('');
  };

  return (
    <div className="dwp-git-tab">
      <div className="dwp-git-create">
        <label htmlFor="git-branch-name" className="dwp-git-label">
          Tạo nhánh mới từ HEAD
        </label>
        <div className="dwp-project-form-row">
          <Input
            id="git-branch-name"
            value={name}
            maxLength={255}
            spellCheck={false}
            placeholder="feature/ten-nhanh"
            onChange={(event) => setName(event.target.value)}
            onPressEnter={() => name.trim() && void create()}
          />
          <Checkbox checked={switchTo} onChange={(event) => setSwitchTo(event.target.checked)}>
            Chuyển sang nhánh mới
          </Checkbox>
          <Button
            disabled={!name.trim() || actions.busy}
            loading={actions.pending === 'create-branch'}
            onClick={() => void create()}
          >
            Tạo nhánh
          </Button>
        </div>
      </div>

      {dirty ? (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={`Không thể chuyển sang ${dirty.ref}: working tree chưa sạch`}
          description={
            <>
              <GitFailureAlert failure={dirty.failure} />
              <Button
                danger
                style={{ marginTop: 8 }}
                onClick={() => onDestructive({ operation: 'checkoutForce', ref: dirty.ref })}
              >
                Checkout {dirty.ref} và bỏ thay đổi…
              </Button>
            </>
          }
        />
      ) : null}

      <Typography.Title level={3} className="dwp-git-group-title" id="git-local-branches">
        Nhánh local ({local.length})
      </Typography.Title>
      {local.length === 0 ? (
        <EmptyState compact title="Chưa có nhánh local nào" />
      ) : (
        <ul className="dwp-git-branches" aria-labelledby="git-local-branches">
          {local.map((branch) => (
            <BranchRow
              key={branch.fullName}
              branch={branch}
              busy={actions.busy}
              onCheckout={() => checkout(branch.name)}
              onDelete={() =>
                void actions.run('delete-branch', () =>
                  executeGitOperation(projectId, {
                    operation: 'deleteBranch',
                    branch: branch.name,
                  }),
                )
              }
              onDeleteForce={() =>
                onDestructive({ operation: 'deleteBranchForce', branch: branch.name })
              }
            />
          ))}
        </ul>
      )}

      {remote.length > 0 ? (
        <details className="dwp-git-remote-branches">
          <summary>Nhánh remote ({remote.length})</summary>
          <ul className="dwp-git-branches" aria-label="Nhánh remote">
            {remote.map((branch) => (
              <li key={branch.fullName} className="dwp-git-branch">
                <code>{branch.name}</code>
                <span className="dwp-pp-meta">{branch.subject}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <Typography.Title level={3} className="dwp-git-group-title" id="git-remotes">
        Remote
      </Typography.Title>
      {remotes.isPending ? (
        <LoadingState label="Đang tải remote" />
      ) : remotes.isError ? (
        <ErrorState
          title="Không tải được remote"
          description={describeGitError(remotes.error).description}
          onRetry={() => void remotes.refetch()}
        />
      ) : remotes.data.length === 0 ? (
        <EmptyState
          compact
          title="Chưa cấu hình remote"
          description="Fetch, pull và push cần ít nhất một remote."
        />
      ) : (
        <ul className="dwp-git-branches" aria-labelledby="git-remotes">
          {remotes.data.map((remoteItem) => (
            <li key={remoteItem.name} className="dwp-git-branch">
              <code>{remoteItem.name}</code>
              <span className="dwp-pp-meta">
                fetch: {maskRemoteUrl(remoteItem.fetchUrl)} · push:{' '}
                {maskRemoteUrl(remoteItem.pushUrl)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
