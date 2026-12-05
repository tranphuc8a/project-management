import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Popconfirm, Select, Tag, Typography } from 'antd';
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
import { renameGitBranch, setGitUpstream } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { describeGitError, type GitFailure } from './git-model';
import { GitFailureAlert } from './GitFailureAlert';
import { Field } from './RepoField';
import {
  branchOptions,
  branchSyncLabel,
  remoteBranchNames,
  repoTarget,
  validateRefName,
} from './repo-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  repoId: string;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

type Editing = { branch: string; mode: 'rename' | 'upstream' } | null;

function BranchRow({
  branch,
  busy,
  editing,
  onCheckout,
  onDelete,
  onDeleteForce,
  onEdit,
}: {
  branch: GitBranch;
  busy: boolean;
  editing: 'rename' | 'upstream' | null;
  onCheckout: () => void;
  onDelete: () => void;
  onDeleteForce: () => void;
  onEdit: (mode: 'rename' | 'upstream') => void;
}) {
  const { t } = useT();
  return (
    <>
      <span className="dwp-git-branch-name">
        <code>{branch.name}</code>
        {branch.current ? <Tag>{t('rr.br.current')}</Tag> : null}
        {branch.gone ? <Tag>{t('rr.br.gone')}</Tag> : null}
      </span>
      <span className="dwp-pp-meta">
        {branchSyncLabel(branch)}
        {branch.subject ? ` · ${branch.subject}` : ''}
      </span>
      <span className="dwp-pp-actions">
        {!branch.current ? (
          <Button
            size="small"
            disabled={busy}
            onClick={onCheckout}
            aria-label={t('rr.br.checkoutLabel', { name: branch.name })}
          >
            {'Checkout'}
          </Button>
        ) : null}
        <Button
          size="small"
          disabled={busy}
          aria-expanded={editing === 'rename'}
          onClick={() => onEdit('rename')}
          aria-label={t('rr.br.renameLabel', { name: branch.name })}
        >
          {t('rr.br.rename')}
        </Button>
        <Button
          size="small"
          disabled={busy}
          aria-expanded={editing === 'upstream'}
          onClick={() => onEdit('upstream')}
          aria-label={t('rr.br.upstreamLabel', { name: branch.name })}
        >
          {t('rr.br.upstream')}
        </Button>
        {!branch.current ? (
          <>
            <Popconfirm
              title={t('rr.br.del.title', { name: branch.name })}
              description={t('rr.br.del.desc')}
              okText={t('rr.br.del.ok')}
              cancelText={t('rr.br.del.keep')}
              onConfirm={onDelete}
            >
              <Button
                size="small"
                disabled={busy}
                aria-label={t('rr.br.del.label', { name: branch.name })}
              >
                {t('rr.br.del.button')}
              </Button>
            </Popconfirm>
            <Button
              size="small"
              danger
              disabled={busy}
              onClick={onDeleteForce}
              aria-label={t('rr.br.delForce.label', { name: branch.name })}
            >
              {t('rr.br.delForce.button')}
            </Button>
          </>
        ) : null}
      </span>
    </>
  );
}

function RenameEditor({
  branch,
  actions,
  repoId,
  onClose,
}: {
  branch: GitBranch;
  actions: GitActions;
  repoId: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState(branch.name);
  const check = validateRefName(name, 'branch');
  const unchanged = name.trim() === branch.name;
  const error = !check.ok && name !== branch.name ? check.reason : undefined;
  const id = `branch-rename-${branch.name}`;
  const save = async () => {
    const done = await actions.run('rename-branch', () =>
      renameGitBranch(repoId, branch.name, name.trim()),
    );
    if (done) onClose();
  };
  return (
    <div
      className="dwp-repo-inline-editor"
      role="group"
      aria-label={t('rr.br.renameLabel', { name: branch.name })}
    >
      <Field id={id} label={t('rr.br.renameNew')} error={error}>
        {(aria) => (
          <Input
            {...aria}
            autoFocus
            value={name}
            maxLength={255}
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
            onPressEnter={() => check.ok && !unchanged && void save()}
          />
        )}
      </Field>
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          disabled={!check.ok || unchanged || actions.busy}
          loading={actions.pending === 'rename-branch'}
          onClick={() => void save()}
        >
          {t('rr.br.rename')}
        </Button>
        <Button onClick={onClose}>{t('rr.br.renameCancel')}</Button>
      </div>
    </div>
  );
}

function UpstreamEditor({
  branch,
  allBranches,
  remotes,
  actions,
  repoId,
  onClose,
}: {
  branch: GitBranch;
  allBranches: GitBranch[];
  remotes: string[];
  actions: GitActions;
  repoId: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const [remote, setRemote] = useState<string | null>(null);
  const [remoteBranch, setRemoteBranch] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const known = remoteBranchNames(allBranches, remote);
  const ready = remote !== null && remoteBranch !== null;
  const run = async (label: string, input: { remote?: string; remoteBranch?: string }) => {
    const done = await actions.run(label, () =>
      setGitUpstream(repoId, { branch: branch.name, ...input }),
    );
    if (done) onClose();
  };
  return (
    <div
      className="dwp-repo-inline-editor"
      role="group"
      aria-label={t('rr.br.up.group', { name: branch.name })}
    >
      <Typography.Text type="secondary">
        {t('rr.br.up.current', { upstream: branch.upstream ?? t('rr.br.up.none') })}
      </Typography.Text>
      <div className="dwp-project-form-row">
        <Select
          className="dwp-git-select"
          aria-label={t('rr.br.up.remoteLabel')}
          placeholder={t('rr.br.up.pickRemote')}
          value={remote}
          options={remotes.map((name) => ({ value: name, label: name }))}
          onChange={(value: string) => {
            setRemote(value);
            setRemoteBranch(null);
          }}
        />
        <Select
          className="dwp-git-select"
          aria-label={t('rr.br.up.branchLabel')}
          placeholder={t('rr.br.up.pickBranch')}
          showSearch
          searchValue={typed}
          onSearch={setTyped}
          value={remoteBranch}
          disabled={remote === null}
          options={branchOptions(known, typed)}
          onChange={(value: string) => {
            setRemoteBranch(value);
            setTyped('');
          }}
        />
      </div>
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          disabled={!ready || actions.busy}
          loading={actions.pending === 'set-upstream'}
          onClick={() =>
            remote && remoteBranch && void run('set-upstream', { remote, remoteBranch })
          }
        >
          {t('rr.br.up.set')}
        </Button>
        {branch.upstream ? (
          <Button
            disabled={actions.busy}
            loading={actions.pending === 'unset-upstream'}
            onClick={() => void run('unset-upstream', {})}
          >
            {t('rr.br.up.unset')}
          </Button>
        ) : null}
        <Button onClick={onClose}>{t('rr.br.up.cancel')}</Button>
      </div>
    </div>
  );
}

/** Branches: create, checkout, rename, set upstream, delete (force goes through confirmation). */
export function BranchesPanel({ repoId, actions, onDestructive }: Props) {
  const { t } = useT();
  const target = repoTarget(repoId);
  const branches = useQuery({
    queryKey: gitKeys.branches(target),
    queryFn: () => listGitBranches(target),
  });
  const remotes = useQuery({
    queryKey: gitKeys.remotes(target),
    queryFn: () => listGitRemotes(target),
  });
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [switchTo, setSwitchTo] = useState(true);
  const [dirty, setDirty] = useState<{ ref: string; failure: GitFailure } | null>(null);
  const [editing, setEditing] = useState<Editing>(null);

  if (branches.isPending) return <LoadingState label={t('rr.br.loading')} />;
  if (branches.isError) {
    return (
      <ErrorState
        title={t('rr.br.error')}
        description={describeGitError(branches.error).description}
        onRetry={() => void branches.refetch()}
      />
    );
  }
  const local = branches.data.branches.filter((branch) => branch.kind === 'local');
  const remote = branches.data.branches.filter((branch) => branch.kind === 'remote');
  const nameCheck = name.trim() === '' ? null : validateRefName(name, 'branch');
  const nameError = nameCheck && !nameCheck.ok ? nameCheck.reason : undefined;
  const fromCheck = from.trim() === '' ? null : validateRefName(from, 'start');
  const fromError = fromCheck && !fromCheck.ok ? fromCheck.reason : undefined;

  const checkout = (ref: string) => {
    setDirty(null);
    void actions.run('checkout', () => checkoutGit(target, { ref, force: false }), {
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
      createGitBranch(target, {
        name: name.trim(),
        checkout: switchTo,
        ...(from.trim() ? { from: from.trim() } : {}),
      }),
    );
    if (done) {
      setName('');
      setFrom('');
    }
  };

  return (
    <div className="dwp-git-tab">
      <div className="dwp-git-create">
        <label htmlFor="git-branch-name" className="dwp-git-label">
          {t('rr.br.create.label')}
        </label>
        <div className="dwp-project-form-row">
          <Input
            id="git-branch-name"
            value={name}
            maxLength={255}
            spellCheck={false}
            placeholder={t('rr.br.create.placeholder')}
            aria-invalid={nameError !== undefined}
            aria-describedby={nameError ? 'git-branch-name-error' : undefined}
            onChange={(event) => setName(event.target.value)}
            onPressEnter={() => name.trim() && !nameError && void create()}
          />
          <Input
            id="git-branch-from"
            aria-label={t('rr.br.create.fromLabel')}
            value={from}
            maxLength={255}
            spellCheck={false}
            placeholder={t('rr.br.create.fromPlaceholder')}
            aria-invalid={fromError !== undefined}
            onChange={(event) => setFrom(event.target.value)}
          />
          <Checkbox checked={switchTo} onChange={(event) => setSwitchTo(event.target.checked)}>
            {t('rr.br.create.switch')}
          </Checkbox>
          <Button
            disabled={
              !name.trim() || nameError !== undefined || fromError !== undefined || actions.busy
            }
            loading={actions.pending === 'create-branch'}
            onClick={() => void create()}
          >
            {t('rr.br.create.button')}
          </Button>
        </div>
        {nameError || fromError ? (
          <Typography.Text type="danger" id="git-branch-name-error">
            {nameError ?? fromError}
          </Typography.Text>
        ) : null}
      </div>

      {dirty ? (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={t('rr.br.dirty.title', { ref: dirty.ref })}
          description={
            <>
              <GitFailureAlert failure={dirty.failure} />
              <Button
                danger
                style={{ marginTop: 8 }}
                onClick={() => onDestructive({ operation: 'checkoutForce', ref: dirty.ref })}
              >
                {t('rr.br.dirty.force', { ref: dirty.ref })}
              </Button>
            </>
          }
        />
      ) : null}

      <Typography.Title level={3} className="dwp-git-group-title" id="git-local-branches">
        {t('rr.br.local.heading', { n: local.length })}
      </Typography.Title>
      {local.length === 0 ? (
        <EmptyState compact title={t('rr.br.local.empty')} />
      ) : (
        <ul className="dwp-git-branches" aria-labelledby="git-local-branches">
          {local.map((branch) => {
            const mode = editing?.branch === branch.name ? editing.mode : null;
            return (
              <li key={branch.fullName} className="dwp-git-branch">
                <BranchRow
                  branch={branch}
                  busy={actions.busy}
                  editing={mode}
                  onEdit={(next) =>
                    setEditing(mode === next ? null : { branch: branch.name, mode: next })
                  }
                  onCheckout={() => checkout(branch.name)}
                  onDelete={() =>
                    void actions.run('delete-branch', () =>
                      executeGitOperation(target, {
                        operation: 'deleteBranch',
                        branch: branch.name,
                      }),
                    )
                  }
                  onDeleteForce={() =>
                    onDestructive({ operation: 'deleteBranchForce', branch: branch.name })
                  }
                />
                {mode === 'rename' ? (
                  <RenameEditor
                    key={branch.name}
                    branch={branch}
                    actions={actions}
                    repoId={repoId}
                    onClose={() => setEditing(null)}
                  />
                ) : null}
                {mode === 'upstream' ? (
                  <UpstreamEditor
                    key={branch.name}
                    branch={branch}
                    allBranches={branches.data.branches}
                    remotes={(remotes.data ?? []).map((item) => item.name)}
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

      {remote.length > 0 ? (
        <details className="dwp-git-remote-branches">
          <summary>{t('rr.br.remote.summary', { n: remote.length })}</summary>
          <ul className="dwp-git-branches" aria-label={t('rr.br.remote.label')}>
            {remote.map((branch) => (
              <li key={branch.fullName} className="dwp-git-branch">
                <code>{branch.name}</code>
                <span className="dwp-pp-meta">{branch.subject}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
