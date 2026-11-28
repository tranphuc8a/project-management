import { useState } from 'react';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitOperationRequest, GitRemote } from '@dwp/contracts';
import { gitKeys, listGitRemotes } from '../../api/git';
import { addGitRemote, renameGitRemote, setGitRemoteUrl } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { describeGitError, maskRemoteUrl } from './git-model';
import { Field } from './RepoField';
import {
  repoTarget,
  validateOptionalGitUrl,
  validateGitUrl,
  validateRemoteName,
} from './repo-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  repoId: string;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

type Editing = { name: string; mode: 'rename' | 'fetch-url' | 'push-url' } | null;

function RemoteEditor({
  remote,
  mode,
  actions,
  repoId,
  onClose,
}: {
  remote: GitRemote;
  mode: 'rename' | 'fetch-url' | 'push-url';
  actions: GitActions;
  repoId: string;
  onClose: () => void;
}) {
  const [value, setValue] = useState(mode === 'rename' ? remote.name : '');
  const check =
    mode === 'rename'
      ? validateRemoteName(value)
      : (() => {
          const result = validateGitUrl(value);
          return result.ok ? { ok: true as const } : { ok: false as const, reason: result.reason };
        })();
  const unchanged = mode === 'rename' && value.trim() === remote.name;
  const error = value.trim() !== '' && !check.ok ? check.reason : undefined;
  const id = `remote-edit-${remote.name}-${mode}`;
  const label =
    mode === 'rename' ? 'Tên mới' : mode === 'fetch-url' ? 'URL fetch mới' : 'URL push mới';
  const save = async () => {
    const done = await actions.run('remote-edit', () =>
      mode === 'rename'
        ? renameGitRemote(repoId, remote.name, value.trim())
        : setGitRemoteUrl(repoId, remote.name, value.trim(), mode === 'push-url'),
    );
    if (done) onClose();
  };
  return (
    <div className="dwp-repo-inline-editor" role="group" aria-label={`${label} của ${remote.name}`}>
      <Field
        id={id}
        label={label}
        error={error}
        help={
          mode === 'rename'
            ? 'Các nhánh theo dõi (tracking) của remote đi theo tên mới.'
            : 'Không nhập mật khẩu/token vào URL: xác thực dùng ssh key hoặc credential helper của máy.'
        }
      >
        {(aria) => (
          <Input
            {...aria}
            autoFocus
            value={value}
            spellCheck={false}
            placeholder={mode === 'rename' ? undefined : 'https://github.com/acme/app.git'}
            onChange={(event) => setValue(event.target.value)}
            onPressEnter={() => check.ok && !unchanged && void save()}
          />
        )}
      </Field>
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          disabled={!check.ok || unchanged || actions.busy}
          loading={actions.pending === 'remote-edit'}
          onClick={() => void save()}
        >
          Lưu
        </Button>
        <Button onClick={onClose}>Hủy</Button>
      </div>
    </div>
  );
}

/** Remotes: list with credential-masked URLs, add, rename, change URL, remove (confirmed). */
export function RemotesPanel({ repoId, actions, onDestructive }: Props) {
  const target = repoTarget(repoId);
  const remotes = useQuery({
    queryKey: gitKeys.remotes(target),
    queryFn: () => listGitRemotes(target),
  });
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [pushUrl, setPushUrl] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [touched, setTouched] = useState(false);

  const nameCheck = validateRemoteName(name);
  const urlCheck = validateGitUrl(url);
  const pushCheck = validateOptionalGitUrl(pushUrl);
  const exists = (remotes.data ?? []).some((remote) => remote.name === name.trim());
  const nameError = touched
    ? !nameCheck.ok
      ? nameCheck.reason
      : exists
        ? 'Đã có remote tên này.'
        : undefined
    : undefined;
  const urlError = touched && !urlCheck.ok ? urlCheck.reason : undefined;
  const pushError = pushCheck.ok ? undefined : pushCheck.reason;

  const add = async () => {
    setTouched(true);
    if (!nameCheck.ok || exists || !urlCheck.ok || !pushCheck.ok) return;
    const done = await actions.run('remote-add', () =>
      addGitRemote(repoId, {
        name: name.trim(),
        url: url.trim(),
        ...(pushUrl.trim() ? { pushUrl: pushUrl.trim() } : {}),
      }),
    );
    if (done) {
      setName('');
      setUrl('');
      setPushUrl('');
      setTouched(false);
    }
  };

  return (
    <div className="dwp-git-tab">
      <form
        className="dwp-git-create"
        aria-label="Thêm remote"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Typography.Title level={3} className="dwp-git-group-title">
          Thêm remote
        </Typography.Title>
        <div className="dwp-repo-form-pair">
          <Field id="remote-add-name" label="Tên remote" required error={nameError}>
            {(aria) => (
              <Input
                {...aria}
                value={name}
                maxLength={255}
                spellCheck={false}
                placeholder="origin"
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Field id="remote-add-url" label="URL" required error={urlError}>
            {(aria) => (
              <Input
                {...aria}
                value={url}
                spellCheck={false}
                placeholder="git@github.com:acme/app.git"
                onChange={(event) => setUrl(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field
          id="remote-add-push-url"
          label="URL push (tùy chọn)"
          error={pushError}
          help="Chỉ cần khi push dùng địa chỉ khác với fetch."
        >
          {(aria) => (
            <Input
              {...aria}
              value={pushUrl}
              spellCheck={false}
              onChange={(event) => setPushUrl(event.target.value)}
            />
          )}
        </Field>
        <div className="dwp-project-form-row">
          <Button
            type="primary"
            htmlType="submit"
            disabled={actions.busy}
            loading={actions.pending === 'remote-add'}
          >
            Thêm remote
          </Button>
        </div>
      </form>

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
          description="Fetch, pull và push cần ít nhất một remote. Thêm remote ở biểu mẫu trên."
        />
      ) : (
        <ul className="dwp-git-branches" aria-labelledby="git-remotes">
          {remotes.data.map((remote) => {
            const mode = editing?.name === remote.name ? editing.mode : null;
            const toggle = (next: 'rename' | 'fetch-url' | 'push-url') =>
              setEditing(mode === next ? null : { name: remote.name, mode: next });
            return (
              <li key={remote.name} className="dwp-git-branch">
                <code>{remote.name}</code>
                <span className="dwp-pp-meta dwp-repo-urls">
                  <span>fetch: {maskRemoteUrl(remote.fetchUrl)}</span>
                  <span>push: {maskRemoteUrl(remote.pushUrl)}</span>
                </span>
                <span className="dwp-pp-actions">
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'rename'}
                    aria-label={`Đổi tên remote ${remote.name}`}
                    onClick={() => toggle('rename')}
                  >
                    Đổi tên
                  </Button>
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'fetch-url'}
                    aria-label={`Đổi URL fetch của ${remote.name}`}
                    onClick={() => toggle('fetch-url')}
                  >
                    Đổi URL
                  </Button>
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'push-url'}
                    aria-label={`Đổi URL push của ${remote.name}`}
                    onClick={() => toggle('push-url')}
                  >
                    Đổi URL push
                  </Button>
                  <Button
                    size="small"
                    danger
                    disabled={actions.busy}
                    aria-label={`Xóa remote ${remote.name}`}
                    onClick={() => onDestructive({ operation: 'remoteRemove', name: remote.name })}
                  >
                    Xóa…
                  </Button>
                </span>
                {mode ? (
                  <RemoteEditor
                    key={`${remote.name}:${mode}`}
                    remote={remote}
                    mode={mode}
                    actions={actions}
                    repoId={repoId}
                    onClose={() => setEditing(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Alert
        type="info"
        showIcon
        title="Thông tin xác thực"
        description="URL luôn hiển thị đã che thông tin đăng nhập. Portal không lưu mật khẩu hay token: xác thực dùng ssh key hoặc credential helper của máy."
      />
    </div>
  );
}
