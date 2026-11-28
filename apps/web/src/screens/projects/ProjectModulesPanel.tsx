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
import { EmptyState, InlineError, LoadingState } from '../../design-system';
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
      void message.success(module ? 'Đã lưu module.' : 'Đã thêm module.');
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
      title={module ? `Sửa module ${module.name}` : 'Thêm module'}
      okText={module ? 'Lưu module' : 'Thêm module'}
      cancelText="Hủy"
      okButtonProps={{ loading: save.isPending }}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <Form layout="vertical" onFinish={submit} requiredMark="optional">
        <Form.Item
          label="Tên module"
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
          label="Thư mục module"
          htmlFor="module-path"
          required
          extra="Thư mục có thật, tính từ thư mục project (ví dụ apps/web)."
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
          label="Loại"
          htmlFor="module-kind"
          required
          validateStatus={error('kind') ? 'error' : ''}
          help={error('kind')}
        >
          <Input
            id="module-kind"
            value={values.kind}
            placeholder="service, library, app…"
            onChange={(event) => set('kind', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="Cổng mặc định"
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
          <InlineError title="Không lưu được module" description={serverError} />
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
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteModule(projectId, module.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.modules(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      void message.success(`Đã xóa module ${module.name}.`);
      onClose();
    },
  });
  return (
    <Modal
      open
      title={`Xóa module ${module.name}?`}
      okText="Xóa module"
      cancelText="Hủy"
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        Record module <strong>{module.name}</strong> ({module.path}) bị xóa khỏi portal. Thư mục và
        file của module <strong>không bị xóa</strong>; action gắn với module vẫn thuộc project.
      </Typography.Paragraph>
      {remove.isError ? (
        <InlineError title="Không xóa được module" description={remove.error.message} />
      ) : null}
    </Modal>
  );
}

/** Modules of a project: list plus add, edit and (confirmed) delete. */
export function ProjectModulesPanel({ project }: { project: ProjectDto }) {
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
          Modules ({modules.data?.length ?? 0})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<PlusOutlined aria-hidden="true" />} onClick={() => setEditing('new')}>
          Thêm module
        </Button>
      </div>
      {modules.isPending ? (
        <LoadingState label="Đang tải modules" />
      ) : modules.isError ? (
        <InlineError
          title="Không tải được modules"
          description={modules.error.message}
          onRetry={() => void modules.refetch()}
        />
      ) : modules.data.length === 0 ? (
        <EmptyState
          compact
          title="Project này chưa có module"
          description="Module là một thư mục con có thể có cổng và action riêng."
        />
      ) : (
        <ul className="dwp-project-action-list" aria-label="Danh sách module">
          {modules.data.map((module) => (
            <li key={module.id} className="dwp-project-action-item">
              <span>
                <strong>{module.name}</strong> <Tag>{module.kind}</Tag> <code>{module.path}</code>
                {module.defaultPort !== null ? <span> · cổng {module.defaultPort}</span> : null}
              </span>
              <span className="dwp-project-module-actions">
                <Button
                  size="small"
                  icon={<EditOutlined aria-hidden="true" />}
                  aria-label={`Sửa module ${module.name}`}
                  onClick={() => setEditing(module)}
                >
                  Sửa
                </Button>
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined aria-hidden="true" />}
                  aria-label={`Xóa module ${module.name}`}
                  onClick={() => setDeleting(module)}
                >
                  Xóa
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
