import { useState } from 'react';
import { Alert, App as AntdApp, Button, Input, Modal, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { initRepo, registerRepo } from '../../api/repos';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { Field, RepoFailureAlert } from './RepoField';
import {
  describeRepoError,
  parseTagInput,
  repoPath,
  validateRefName,
  validateRepoPath,
  type RepoFailure,
} from './repo-model';
import { useInvalidateRepos } from './useRepoMutations';
import './repositories.css';

/**
 * `git init` of a registered folder. It says exactly what happens (a `.git` folder appears, no
 * file is touched, nothing is committed) and only runs after the explicit confirm button.
 */
export function InitGitConfirm({
  repo,
  onCancel,
  onDone,
  cancelLabel,
}: {
  repo: Pick<RepoDto, 'id' | 'name' | 'path'>;
  onCancel: () => void;
  onDone: (repo: RepoDto) => void;
  cancelLabel?: string;
}) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [branch, setBranch] = useState('');
  const [failure, setFailure] = useState<RepoFailure | null>(null);
  const branchCheck = branch.trim() === '' ? null : validateRefName(branch, 'branch');
  const branchError = branchCheck && !branchCheck.ok ? branchCheck.reason : undefined;

  const init = useMutation({
    mutationFn: () => initRepo(repo.id, branch.trim() ? { initialBranch: branch.trim() } : {}),
    onSuccess: async (updated) => {
      await invalidate(updated.id);
      void message.success(t('rr.init.done', { name: updated.name }));
      onDone(updated);
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  return (
    <div className="dwp-repo-confirm" role="group" aria-label={t('rr.init.groupLabel')}>
      <Alert
        type="info"
        showIcon
        title={t('rr.init.alertTitle')}
        description={
          <ul className="dwp-repo-effects" aria-label={t('rr.init.effectsLabel')}>
            <li>{t('rr.init.effect.create', { path: repo.path })}</li>
            <li>{t('rr.init.effect.untouched')}</li>
            <li>{t('rr.init.effect.existing')}</li>
          </ul>
        }
      />
      <Field
        id="repo-init-branch"
        label={t('rr.init.branch.label')}
        error={branchError}
        help={t('rr.init.branch.help')}
      >
        {(aria) => (
          <Input
            {...aria}
            value={branch}
            maxLength={255}
            spellCheck={false}
            placeholder={'main'}
            onChange={(event) => setBranch(event.target.value)}
          />
        )}
      </Field>
      {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
      <div className="dwp-project-form-row">
        <Button autoFocus disabled={init.isPending} onClick={onCancel}>
          {cancelLabel ?? t('rr.init.cancel')}
        </Button>
        <Button
          type="primary"
          loading={init.isPending}
          disabled={branchError !== undefined}
          onClick={() => {
            setFailure(null);
            init.mutate();
          }}
        >
          {t('rr.init.submit')}
        </Button>
      </div>
    </div>
  );
}

/** Stand-alone `git init` dialog for a registered folder (list row, detail page). */
export function InitRepositoryModal({
  repo,
  onClose,
}: {
  repo: Pick<RepoDto, 'id' | 'name' | 'path'>;
  onClose: () => void;
}) {
  const { t } = useT();
  return (
    <Modal
      open
      title={t('rr.init.title', { name: repo.name })}
      onCancel={onClose}
      footer={null}
      mask={{ closable: false }}
      width={560}
    >
      <InitGitConfirm
        repo={repo}
        onCancel={onClose}
        onDone={onClose}
        cancelLabel={t('rr.init.cancelKeep')}
      />
    </Modal>
  );
}

type Step = { kind: 'form' } | { kind: 'done'; repo: RepoDto } | { kind: 'init'; repo: RepoDto };

/**
 * "Thêm repository": registers an existing folder by its absolute path. A folder that is not a Git
 * repository is accepted; the next step offers `git init` (with its own confirmation).
 */
export function AddRepositoryModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<RepoFailure | null>(null);

  const pathCheck = validateRepoPath(path);
  const pathError = touched && !pathCheck.ok ? pathCheck.reason : undefined;

  const register = useMutation({
    mutationFn: () => {
      const tagList = parseTagInput(tags);
      return registerRepo({
        path: path.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(tagList.length > 0 ? { tags: tagList } : {}),
      });
    },
    onSuccess: async (repo) => {
      await invalidate(repo.id);
      void message.success(t('rr.add.added', { name: repo.name }));
      setStep({ kind: 'done', repo });
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  const submit = () => {
    setTouched(true);
    setFailure(null);
    if (!pathCheck.ok) return;
    register.mutate();
  };

  if (step.kind === 'init') {
    return (
      <Modal
        open
        title={t('rr.init.title', { name: step.repo.name })}
        onCancel={onClose}
        footer={null}
        mask={{ closable: false }}
        width={560}
      >
        <InitGitConfirm
          repo={step.repo}
          cancelLabel={t('rr.init.back')}
          onCancel={() => setStep({ kind: 'done', repo: step.repo })}
          onDone={(repo) => setStep({ kind: 'done', repo })}
        />
      </Modal>
    );
  }

  if (step.kind === 'done') {
    const { repo } = step;
    return (
      <Modal
        open
        title={t('rr.add.done.title')}
        onCancel={onClose}
        mask={{ closable: false }}
        width={560}
        footer={
          <>
            <Button onClick={onClose}>{t('rr.add.done.close')}</Button>
            <Button
              type="primary"
              autoFocus
              onClick={() => {
                onClose();
                navigateTo(repoPath(repo.id));
              }}
            >
              {t('rr.add.done.open')}
            </Button>
          </>
        }
      >
        <div className="dwp-repo-confirm">
          <Typography.Text strong>{repo.name}</Typography.Text>
          <Typography.Text type="secondary" className="dwp-project-path">
            {repo.path}
          </Typography.Text>
          {repo.isGit ? (
            <Alert
              type="success"
              showIcon
              title={t('rr.add.done.git.title')}
              description={t('rr.add.done.git.desc')}
              role="status"
            />
          ) : (
            <Alert
              type="info"
              showIcon
              role="status"
              title={t('rr.add.done.plain.title')}
              description={
                <>
                  <p className="dwp-git-alert-text">{t('rr.add.done.plain.desc')}</p>
                  <Button onClick={() => setStep({ kind: 'init', repo })}>
                    {t('rr.init.submitDots')}
                  </Button>
                </>
              }
            />
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title={t('rr.add.title')}
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
      footer={
        <>
          <Button disabled={register.isPending} onClick={onClose}>
            {t('rr.add.cancel')}
          </Button>
          <Button type="primary" loading={register.isPending} onClick={submit}>
            {t('rr.add.submit')}
          </Button>
        </>
      }
    >
      <form
        className="dwp-repo-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          id="repo-add-path"
          label={t('rr.add.path.label')}
          required
          error={pathError}
          help={t('rr.add.path.help')}
        >
          {(aria) => (
            <Input
              {...aria}
              autoFocus
              value={path}
              spellCheck={false}
              placeholder={'/home/dev/my-repo'}
              onChange={(event) => setPath(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          )}
        </Field>
        <Field id="repo-add-name" label={t('rr.add.name.label')} help={t('rr.add.name.help')}>
          {(aria) => (
            <Input
              {...aria}
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field id="repo-add-tags" label={t('rr.add.tags.label')} help={t('rr.add.tags.help')}>
          {(aria) => (
            <Input
              {...aria}
              value={tags}
              spellCheck={false}
              placeholder={'backend, internal'}
              onChange={(event) => setTags(event.target.value)}
            />
          )}
        </Field>
        {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}
