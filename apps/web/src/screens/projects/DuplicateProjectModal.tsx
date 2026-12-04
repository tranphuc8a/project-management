import { useState } from 'react';
import { Alert, App as AntdApp, Checkbox, Form, Input, Modal } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDto, ProjectDuplicateDto } from '@dwp/contracts';
import { duplicateProject, projectKeys } from '../../api/projects';
import { useFeature } from '../../api/features';
import { InlineError } from '../../design-system';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { describeDuplicateError, duplicateKindLabels, duplicateName } from './project-edit';

type Props = { project: Pick<ProjectDto, 'id' | 'name' | 'path'>; onClose: () => void };

/**
 * "Nhân bản record": `POST /projects/:id/duplicate` copies the project's configuration (record and,
 * on request, modules, actions, tags and the env-profile link) for another existing directory.
 * No file is copied. Whatever the server could not copy is listed before opening the new project.
 */
export function DuplicateProjectModal({ project, onClose }: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const feature = useFeature('projects.duplicate');
  const [name, setName] = useState(duplicateName(project.name));
  const [path, setPath] = useState('');
  const [includeModules, setIncludeModules] = useState(true);
  const [includeActions, setIncludeActions] = useState(true);
  const [includeTags, setIncludeTags] = useState(true);
  const [includeEnvProfileLink, setIncludeEnvProfileLink] = useState(false);
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<ProjectDuplicateDto | null>(null);

  const nameError = name.trim() === '' ? t('projects.dupm.nameRequired') : undefined;
  const pathError =
    path.trim() === ''
      ? t('projects.dupm.pathRequired')
      : path.trim() === project.path
        ? t('projects.dupm.pathSame')
        : undefined;

  const openCopy = (created: ProjectDuplicateDto) => {
    onClose();
    navigateTo(`/projects/${encodeURIComponent(created.project.id)}`);
  };

  const copy = useMutation({
    mutationFn: () =>
      duplicateProject(project.id, {
        name: name.trim(),
        path: path.trim(),
        includeModules,
        includeActions,
        includeTags,
        includeEnvProfileLink,
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(t('projects.dupm.done', { name: created.project.name }));
      if (created.skipped.length === 0) openCopy(created);
      else setResult(created);
    },
  });

  const submit = () => {
    setTouched(true);
    if (!nameError && !pathError && feature.supported) copy.mutate();
  };

  if (result) {
    return (
      <Modal
        open
        title={t('projects.dupm.doneTitle')}
        okText={t('projects.dupm.openNew')}
        cancelText={t('projects.dupm.stay')}
        onOk={() => openCopy(result)}
        onCancel={onClose}
        mask={{ closable: false }}
      >
        <p>
          {t('projects.dupm.created1')}
          <strong>{result.project.name}</strong>
          {t('projects.dupm.created2', {
            m: result.modules.length,
            a: result.actions.length,
          })}
        </p>
        <Alert
          type="warning"
          showIcon
          title={t('projects.dupm.skipped', { n: result.skipped.length })}
          description={
            <ul aria-label={t('projects.dupm.skippedAria')} className="dwp-import-warnings">
              {result.skipped.map((item, index) => (
                <li key={`${item.kind}-${item.name}-${index}`}>
                  <strong>
                    {duplicateKindLabels[item.kind]} {item.name}
                  </strong>
                  : {item.reason}
                </li>
              ))}
            </ul>
          }
        />
      </Modal>
    );
  }

  return (
    <Modal
      open
      title={t('projects.dupm.title', { name: project.name })}
      okText={t('projects.dupm.ok')}
      cancelText={t('projects.btn.cancel')}
      okButtonProps={{ loading: copy.isPending, disabled: !feature.supported }}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      {!feature.supported ? (
        <Alert
          type="info"
          showIcon
          title={t('projects.dupm.unsupportedTitle')}
          description={t('projects.dupm.unsupportedDesc')}
          style={{ marginBottom: 'var(--dwp-space-3)' }}
        />
      ) : null}
      <Form layout="vertical" onFinish={submit} requiredMark="optional">
        <Form.Item
          label={t('projects.dupm.nameLabel')}
          htmlFor="duplicate-name"
          required
          validateStatus={touched && nameError ? 'error' : ''}
          help={touched ? nameError : undefined}
        >
          <Input
            id="duplicate-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={t('projects.dupm.pathLabel')}
          htmlFor="duplicate-path"
          required
          extra={t('projects.dupm.pathExtra')}
          validateStatus={touched && pathError ? 'error' : ''}
          help={touched ? pathError : undefined}
        >
          <Input
            id="duplicate-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
        </Form.Item>
        <Form.Item>
          <Checkbox
            checked={includeModules}
            onChange={(event) => setIncludeModules(event.target.checked)}
          >
            {t('projects.dupm.modules')}
          </Checkbox>
          <br />
          <Checkbox
            checked={includeActions}
            onChange={(event) => setIncludeActions(event.target.checked)}
          >
            {t('projects.dupm.actions')}
          </Checkbox>
          <br />
          <Checkbox
            checked={includeTags}
            onChange={(event) => setIncludeTags(event.target.checked)}
          >
            {t('projects.dupm.tags')}
          </Checkbox>
          <br />
          <Checkbox
            checked={includeEnvProfileLink}
            onChange={(event) => setIncludeEnvProfileLink(event.target.checked)}
          >
            {t('projects.dupm.envLink')}
          </Checkbox>
        </Form.Item>
      </Form>
      {copy.isError ? (
        <InlineError
          title={t('projects.dupm.failed')}
          description={describeDuplicateError(copy.error)}
        />
      ) : null}
    </Modal>
  );
}
