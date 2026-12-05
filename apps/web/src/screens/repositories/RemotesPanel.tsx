import { useState } from 'react';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitOperationRequest, GitRemote } from '@dwp/contracts';
import { gitKeys, listGitRemotes } from '../../api/git';
import { addGitRemote, renameGitRemote, setGitRemoteUrl } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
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
  const { t } = useT();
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
  const label = t(
    mode === 'rename'
      ? 'rr.rm.edit.rename'
      : mode === 'fetch-url'
        ? 'rr.rm.edit.fetchUrl'
        : 'rr.rm.edit.pushUrl',
  );
  const save = async () => {
    const done = await actions.run('remote-edit', () =>
      mode === 'rename'
        ? renameGitRemote(repoId, remote.name, value.trim())
        : setGitRemoteUrl(repoId, remote.name, value.trim(), mode === 'push-url'),
    );
    if (done) onClose();
  };
  return (
    <div
      className="dwp-repo-inline-editor"
      role="group"
      aria-label={t('rr.rm.edit.group', { label, name: remote.name })}
    >
      <Field
        id={id}
        label={label}
        error={error}
        help={mode === 'rename' ? t('rr.rm.edit.renameHelp') : t('rr.rm.edit.urlHelp')}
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
          {t('rr.rm.edit.save')}
        </Button>
        <Button onClick={onClose}>{t('rr.rm.edit.cancel')}</Button>
      </div>
    </div>
  );
}

/** Remotes: list with credential-masked URLs, add, rename, change URL, remove (confirmed). */
export function RemotesPanel({ repoId, actions, onDestructive }: Props) {
  const { t } = useT();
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
        ? t('rr.rm.exists')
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
        aria-label={t('rr.rm.add.title')}
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Typography.Title level={3} className="dwp-git-group-title">
          {t('rr.rm.add.title')}
        </Typography.Title>
        <div className="dwp-repo-form-pair">
          <Field id="remote-add-name" label={t('rr.rm.add.name')} required error={nameError}>
            {(aria) => (
              <Input
                {...aria}
                value={name}
                maxLength={255}
                spellCheck={false}
                placeholder={'origin'}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Field id="remote-add-url" label={t('rr.rm.add.url')} required error={urlError}>
            {(aria) => (
              <Input
                {...aria}
                value={url}
                spellCheck={false}
                placeholder={'git@github.com:acme/app.git'}
                onChange={(event) => setUrl(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field
          id="remote-add-push-url"
          label={t('rr.rm.add.pushUrl')}
          error={pushError}
          help={t('rr.rm.add.pushUrlHelp')}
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
            {t('rr.rm.add.title')}
          </Button>
        </div>
      </form>

      <Typography.Title level={3} className="dwp-git-group-title" id="git-remotes">
        {t('rr.rm.list.title')}
      </Typography.Title>
      {remotes.isPending ? (
        <LoadingState label={t('rr.rm.list.loading')} />
      ) : remotes.isError ? (
        <ErrorState
          title={t('rr.rm.list.error')}
          description={describeGitError(remotes.error).description}
          onRetry={() => void remotes.refetch()}
        />
      ) : remotes.data.length === 0 ? (
        <EmptyState
          compact
          title={t('rr.rm.list.empty.title')}
          description={t('rr.rm.list.empty.desc')}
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
                  <span>{t('rr.rm.list.fetch', { url: maskRemoteUrl(remote.fetchUrl) })}</span>
                  <span>{t('rr.rm.list.push', { url: maskRemoteUrl(remote.pushUrl) })}</span>
                </span>
                <span className="dwp-pp-actions">
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'rename'}
                    aria-label={t('rr.rm.act.renameLabel', { name: remote.name })}
                    onClick={() => toggle('rename')}
                  >
                    {t('rr.rm.act.rename')}
                  </Button>
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'fetch-url'}
                    aria-label={t('rr.rm.act.fetchUrlLabel', { name: remote.name })}
                    onClick={() => toggle('fetch-url')}
                  >
                    {t('rr.rm.act.fetchUrl')}
                  </Button>
                  <Button
                    size="small"
                    disabled={actions.busy}
                    aria-expanded={mode === 'push-url'}
                    aria-label={t('rr.rm.act.pushUrlLabel', { name: remote.name })}
                    onClick={() => toggle('push-url')}
                  >
                    {t('rr.rm.act.pushUrl')}
                  </Button>
                  <Button
                    size="small"
                    danger
                    disabled={actions.busy}
                    aria-label={t('rr.rm.act.removeLabel', { name: remote.name })}
                    onClick={() => onDestructive({ operation: 'remoteRemove', name: remote.name })}
                  >
                    {t('rr.rm.act.remove')}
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
        title={t('rr.rm.auth.title')}
        description={t('rr.rm.auth.desc')}
      />
    </div>
  );
}
