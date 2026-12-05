import { useState } from 'react';
import { Alert, App as AntdApp, Button, Input, Modal } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { unregisterRepo, updateRepo } from '../../api/repos';
import { useT } from '../../i18n';
import { Field, RepoFailureAlert } from './RepoField';
import { describeRepoError, parseTagInput, type RepoFailure } from './repo-model';
import { useInvalidateRepos } from './useRepoMutations';
import './repositories.css';

/** Rename and describe a registered repository (the record only; the folder is untouched). */
export function EditRepositoryModal({ repo, onClose }: { repo: RepoDto; onClose: () => void }) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [name, setName] = useState(repo.name);
  const [description, setDescription] = useState(repo.description);
  const [tags, setTags] = useState(repo.tags.join(', '));
  const [failure, setFailure] = useState<RepoFailure | null>(null);
  const nameError = name.trim() === '' ? t('rr.edit.nameEmpty') : undefined;

  const save = useMutation({
    mutationFn: () =>
      updateRepo(repo.id, { name: name.trim(), description, tags: parseTagInput(tags) }),
    onSuccess: async (updated) => {
      await invalidate(updated.id);
      void message.success(t('rr.edit.saved', { name: updated.name }));
      onClose();
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  return (
    <Modal
      open
      title={t('rr.edit.title', { name: repo.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      width={520}
      footer={
        <>
          <Button disabled={save.isPending} onClick={onClose}>
            {t('rr.edit.cancel')}
          </Button>
          <Button
            type="primary"
            loading={save.isPending}
            disabled={nameError !== undefined}
            onClick={() => {
              setFailure(null);
              save.mutate();
            }}
          >
            {t('rr.edit.save')}
          </Button>
        </>
      }
    >
      <div className="dwp-repo-form">
        <Field id="repo-edit-name" label={t('rr.edit.name')} required error={nameError}>
          {(aria) => (
            <Input
              {...aria}
              autoFocus
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field id="repo-edit-description" label={t('rr.edit.description')}>
          {(aria) => (
            <Input.TextArea
              {...aria}
              rows={3}
              value={description}
              maxLength={4000}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </Field>
        <Field id="repo-edit-tags" label={t('rr.edit.tags')} help={t('rr.edit.tagsHelp')}>
          {(aria) => (
            <Input
              {...aria}
              value={tags}
              spellCheck={false}
              onChange={(event) => setTags(event.target.value)}
            />
          )}
        </Field>
        {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
      </div>
    </Modal>
  );
}

/**
 * Removing a repository from the list only deletes the portal's record. The dialog says so and
 * names the folder that stays on disk; the safe choice has the focus.
 */
export function UnregisterRepositoryModal({
  repo,
  onClose,
  onDone,
}: {
  repo: RepoDto;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [failure, setFailure] = useState<RepoFailure | null>(null);

  const remove = useMutation({
    mutationFn: () => unregisterRepo(repo.id),
    onSuccess: async () => {
      await invalidate();
      void message.success(t('rr.unreg.done', { name: repo.name }));
      onClose();
      onDone?.();
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  return (
    <Modal
      open
      title={t('rr.unreg.title', { name: repo.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      keyboard={!remove.isPending}
      closable={!remove.isPending}
      width={520}
      footer={
        <>
          <Button autoFocus disabled={remove.isPending} onClick={onClose}>
            {t('rr.unreg.keep')}
          </Button>
          <Button
            danger
            type="primary"
            loading={remove.isPending}
            onClick={() => {
              setFailure(null);
              remove.mutate();
            }}
          >
            {t('rr.unreg.confirm')}
          </Button>
        </>
      }
    >
      <div className="dwp-repo-confirm">
        <Alert
          type="info"
          showIcon
          title={t('rr.unreg.alert')}
          description={
            <ul className="dwp-repo-effects" aria-label={t('rr.unreg.effects')}>
              <li>{t('rr.unreg.effect.files', { path: repo.path })}</li>
              <li>{t('rr.unreg.effect.meta')}</li>
              <li>{t('rr.unreg.effect.projects')}</li>
              <li>{t('rr.unreg.effect.readd')}</li>
            </ul>
          }
        />
        {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
      </div>
    </Modal>
  );
}
