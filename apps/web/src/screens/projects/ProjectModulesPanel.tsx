import { useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Form, Input, Modal, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectDto, ProjectModuleDto } from '@dwp/contracts';
import {
  createModule,
  deleteModule,
  listModules,
  projectKeys,
  updateModule,
} from '../../api/projects';
import { EmptyState, InlineError, LoadingState, TruncatedText } from '../../design-system';
import { describeError, useT } from '../../i18n';
import {
  describeProjectError,
  emptyModuleForm,
  toModuleInput,
  validateModuleForm,
  type ModuleField,
  type ModuleFormValues,
} from './project-edit';

function ModuleFormModal({
  project,
  module,
  onClose,
}: {
  project: ProjectDto;
  module?: ProjectModuleDto;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [values, setValues] = useState<ModuleFormValues>(
    module
      ? {
          name: module.name,
          path: module.path,
          kind: module.kind,
          defaultPort: module.defaultPort === null ? '' : String(module.defaultPort),
        }
      : emptyModuleForm,
  );
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const errors = validateModuleForm(values, project);
  const set = (field: ModuleField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setServerError(null);
  };
  const error = (field: ModuleField) => (touched ? errors[field] : undefined);

  const save = useMutation({
    mutationFn: () =>
      module
        ? updateModule(project.id, module.id, toModuleInput(values))
        : createModule(project.id, toModuleInput(values)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.modules(project.id) });
      void message.success(t(module ? 'projects.modules.saved' : 'projects.modules.added'));
      onClose();
    },
    onError: (failure) => setServerError(describeProjectError(failure).message),
  });
  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };

  return (
    <Modal
      open
      title={
        module
          ? t('projects.modules.editTitle', { name: module.name })
          : t('projects.modules.addTitle')
      }
      okText={module ? t('projects.modules.saveOk') : t('projects.modules.addOk')}
      cancelText={t('projects.btn.cancel')}
      okButtonProps={{ loading: save.isPending }}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <Form layout="vertical" onFinish={submit} requiredMark="optional">
        <Form.Item
          label={t('projects.modules.nameLabel')}
          htmlFor="module-name"
          required
          validateStatus={error('name') ? 'error' : ''}
          help={error('name')}
        >
          <Input
            id="module-name"
            value={values.name}
            onChange={(event) => set('name', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={t('projects.modules.pathLabel')}
          htmlFor="module-path"
          required
          extra={t('projects.modules.pathExtra')}
          validateStatus={error('path') ? 'error' : ''}
          help={error('path')}
        >
          <Input
            id="module-path"
            value={values.path}
            onChange={(event) => set('path', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={t('projects.modules.kindLabel')}
          htmlFor="module-kind"
          required
          validateStatus={error('kind') ? 'error' : ''}
          help={error('kind')}
        >
          <Input
            id="module-kind"
            value={values.kind}
            placeholder={t('projects.modules.kindPlaceholder')}
            onChange={(event) => set('kind', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={t('projects.label.port')}
          htmlFor="module-port"
          validateStatus={error('defaultPort') ? 'error' : ''}
          help={error('defaultPort')}
        >
          <Input
            id="module-port"
            inputMode="numeric"
            value={values.defaultPort}
            onChange={(event) => set('defaultPort', event.target.value)}
          />
        </Form.Item>
        {serverError ? (
          <InlineError title={t('projects.modules.saveFailed')} description={serverError} />
        ) : null}
      </Form>
    </Modal>
  );
}

function DeleteModuleModal({
  projectId,
  module,
  onClose,
}: {
  projectId: string;
  module: ProjectModuleDto;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteModule(projectId, module.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.modules(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      void message.success(t('projects.modules.deleted', { name: module.name }));
      onClose();
    },
  });
  return (
    <Modal
      open
      title={t('projects.modules.delTitle', { name: module.name })}
      okText={t('projects.modules.delOk')}
      cancelText={t('projects.btn.cancel')}
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        {t('projects.modules.delBody1')}
        <strong>{module.name}</strong> ({module.path}){t('projects.modules.delBody2')}
        <strong>{t('projects.modules.delBody3')}</strong>
        {t('projects.modules.delBody4')}
      </Typography.Paragraph>
      {remove.isError ? (
        <InlineError
          title={t('projects.modules.delFailed')}
          description={describeError(remove.error).description}
        />
      ) : null}
    </Modal>
  );
}

/** Modules of a project: list plus add, edit and (confirmed) delete. */
export function ProjectModulesPanel({ project }: { project: ProjectDto }) {
  const { t } = useT();
  const [editing, setEditing] = useState<ProjectModuleDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ProjectModuleDto | null>(null);
  const modules = useQuery({
    queryKey: projectKeys.modules(project.id),
    queryFn: () => listModules(project.id),
  });

  return (
    <section className="dwp-project-panel" aria-labelledby="modules-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="modules-heading" className="dwp-project-section-title">
          {t('projects.modules.heading', { n: modules.data?.length ?? 0 })}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<PlusOutlined aria-hidden="true" />} onClick={() => setEditing('new')}>
          {t('projects.modules.add')}
        </Button>
      </div>
      {modules.isPending ? (
        <LoadingState label={t('projects.modules.loading')} />
      ) : modules.isError ? (
        <InlineError
          title={t('projects.modules.loadError')}
          description={describeError(modules.error).description}
          onRetry={() => void modules.refetch()}
        />
      ) : modules.data.length === 0 ? (
        <EmptyState
          compact
          title={t('projects.modules.empty')}
          description={t('projects.modules.emptyHint')}
        />
      ) : (
        <ul className="dwp-project-action-list" aria-label={t('projects.modules.listAria')}>
          {modules.data.map((module) => (
            <li key={module.id} className="dwp-project-action-item">
              <span className="dwp-project-module-main">
                <span>
                  <strong>{module.name}</strong> <Tag>{module.kind}</Tag>
                </span>
                <TruncatedText text={module.path} mono secondary />
                {module.defaultPort !== null ? (
                  <span>{t('projects.modules.port', { port: module.defaultPort })}</span>
                ) : null}
              </span>
              <span className="dwp-project-module-actions">
                <Button
                  size="small"
                  icon={<EditOutlined aria-hidden="true" />}
                  aria-label={t('projects.modules.editAria', { name: module.name })}
                  onClick={() => setEditing(module)}
                >
                  {t('projects.btn.edit')}
                </Button>
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined aria-hidden="true" />}
                  aria-label={t('projects.modules.deleteAria', { name: module.name })}
                  onClick={() => setDeleting(module)}
                >
                  {t('projects.btn.delete')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <ModuleFormModal
          key={editing === 'new' ? 'new' : editing.id}
          project={project}
          {...(editing === 'new' ? {} : { module: editing })}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <DeleteModuleModal
          projectId={project.id}
          module={deleting}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
