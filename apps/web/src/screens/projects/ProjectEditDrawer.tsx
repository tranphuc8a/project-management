import { useEffect, useMemo, useState } from 'react';
import {
  App as AntdApp,
  Alert,
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
} from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDto } from '@dwp/contracts';
import { projectKeys, updateProject } from '../../api/projects';
import { registerNavigationGuard } from '../../shell/navigation';
import {
  buildPatch,
  describeProjectError,
  descriptionMax,
  isDirty,
  normalizeTags,
  parsePort,
  toFormValues,
  validateProjectForm,
  type ProjectField,
  type ProjectFormValues,
} from './project-edit';

/** Asks before unsaved edits are thrown away; resolves true when leaving is fine. */
export function useDiscardConfirm(): () => Promise<boolean> {
  const { modal } = AntdApp.useApp();
  return () =>
    new Promise<boolean>((resolve) => {
      modal.confirm({
        title: 'Bỏ thay đổi chưa lưu?',
        content: 'Các chỉnh sửa trong biểu mẫu chưa được lưu và sẽ mất nếu bạn rời đi.',
        okText: 'Bỏ thay đổi',
        okButtonProps: { danger: true },
        cancelText: 'Tiếp tục chỉnh sửa',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
}

/**
 * While `dirty`, in-app navigation and a page reload ask before discarding the form
 * (uses the shell's navigation guard).
 */
export function useUnsavedGuard(dirty: boolean, confirm: () => Promise<boolean>): void {
  useEffect(() => {
    if (!dirty) return undefined;
    const release = registerNavigationGuard(confirm);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      release();
      window.removeEventListener('beforeunload', beforeUnload);
    };
    // `confirm` is recreated every render; the guard only needs the latest dirty flag.
  }, [dirty]);
}

type Props = { project: ProjectDto; open: boolean; onClose: () => void };

/** Edits every metadata field `PATCH /projects/:id` accepts, with inline and server errors. */
export function ProjectEditDrawer({ project, open, onClose }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const confirmDiscard = useDiscardConfirm();
  const [values, setValues] = useState<ProjectFormValues>(() => toFormValues(project));
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<{ message: string; field?: ProjectField } | null>(
    null,
  );

  // Re-open with the latest saved values.
  useEffect(() => {
    if (open) {
      setValues(toFormValues(project));
      setTouched(false);
      setServerError(null);
    }
  }, [open]);

  const errors = useMemo(() => validateProjectForm(values, project), [values, project]);
  const invalid = Object.keys(errors).length > 0;
  const dirty = open && isDirty(values, project);
  useUnsavedGuard(dirty, confirmDiscard);

  const save = useMutation({
    mutationFn: () => updateProject(project.id, buildPatch(values, project)),
    onSuccess: async (saved) => {
      queryClient.setQueryData(projectKeys.detail(project.id), saved);
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success('Đã lưu thông tin project.');
      onClose();
    },
    onError: (error) => setServerError(describeProjectError(error)),
  });

  const set = <K extends ProjectField>(field: K, value: ProjectFormValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    setServerError((current) => (current?.field === field ? null : current));
  };
  const show = (field: ProjectField) =>
    touched || serverError?.field === field ? errors[field] : undefined;
  const status = (field: ProjectField) =>
    show(field) || serverError?.field === field ? 'error' : '';
  const help = (field: ProjectField) =>
    show(field) ?? (serverError?.field === field ? serverError.message : undefined);

  const requestClose = async () => {
    if (!dirty || (await confirmDiscard())) onClose();
  };
  const submit = () => {
    setTouched(true);
    setServerError(null);
    if (!invalid && dirty) save.mutate();
  };

  return (
    <Drawer
      open={open}
      title="Chỉnh sửa project"
      size={480}
      onClose={() => void requestClose()}
      mask={{ closable: !dirty }}
      destroyOnHidden
      footer={
        <Space>
          <Button type="primary" loading={save.isPending} disabled={!dirty} onClick={submit}>
            Lưu thay đổi
          </Button>
          <Button onClick={() => void requestClose()}>Hủy</Button>
        </Space>
      }
    >
      <Form layout="vertical" onFinish={submit} requiredMark="optional">
        {serverError && !serverError.field ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title="Không lưu được thay đổi"
            description={serverError.message}
            style={{ marginBottom: 'var(--dwp-space-3)' }}
          />
        ) : null}
        <Form.Item
          label="Tên project"
          htmlFor="project-edit-name"
          required
          validateStatus={status('name')}
          help={help('name')}
        >
          <Input
            id="project-edit-name"
            value={values.name}
            maxLength={260}
            onChange={(event) => set('name', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="Mô tả"
          htmlFor="project-edit-description"
          validateStatus={status('description')}
          help={help('description')}
        >
          <Input.TextArea
            id="project-edit-description"
            rows={3}
            value={values.description}
            maxLength={descriptionMax + 100}
            onChange={(event) => set('description', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="Loại project"
          htmlFor="project-edit-type"
          validateStatus={status('projectType')}
          help={help('projectType')}
        >
          <Input
            id="project-edit-type"
            value={values.projectType}
            placeholder="Ví dụ: web-app, library"
            onChange={(event) => set('projectType', event.target.value)}
          />
        </Form.Item>
        <div className="dwp-project-form-pair">
          <Form.Item
            label="Ngôn ngữ"
            htmlFor="project-edit-language"
            validateStatus={status('language')}
            help={help('language')}
          >
            <Input
              id="project-edit-language"
              value={values.language}
              onChange={(event) => set('language', event.target.value)}
            />
          </Form.Item>
          <Form.Item
            label="Framework"
            htmlFor="project-edit-framework"
            validateStatus={status('framework')}
            help={help('framework')}
          >
            <Input
              id="project-edit-framework"
              value={values.framework}
              onChange={(event) => set('framework', event.target.value)}
            />
          </Form.Item>
        </div>
        <Form.Item
          label="Thư mục làm việc"
          htmlFor="project-edit-cwd"
          required
          extra={
            <span>
              Tính từ thư mục project <code>{project.path}</code>; không được nằm ngoài project.
            </span>
          }
          validateStatus={status('workingDirectory')}
          help={help('workingDirectory')}
        >
          <Input
            id="project-edit-cwd"
            value={values.workingDirectory}
            onChange={(event) => set('workingDirectory', event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="Cổng mặc định"
          htmlFor="project-edit-port"
          validateStatus={status('defaultPort')}
          help={help('defaultPort')}
        >
          <InputNumber<number>
            id="project-edit-port"
            min={1}
            max={65535}
            precision={0}
            controls={false}
            style={{ width: '100%' }}
            value={parsePort(values.defaultPort).value}
            placeholder="Không có"
            onChange={(value) => set('defaultPort', value === null ? '' : String(value))}
          />
        </Form.Item>
        <Form.Item
          label="Tags"
          htmlFor="project-edit-tags"
          validateStatus={status('tags')}
          help={help('tags')}
        >
          <Select
            id="project-edit-tags"
            mode="tags"
            tokenSeparators={[',']}
            value={values.tags}
            placeholder="Nhập tag rồi nhấn Enter"
            onChange={(next: string[]) => set('tags', normalizeTags(next))}
          />
        </Form.Item>
        <Alert
          type="info"
          showIcon
          title="Đường dẫn project không đổi ở đây"
          description="Đổi tên hoặc mô tả chỉ cập nhật record trong portal; file trong thư mục project không bị chạm tới."
        />
      </Form>
    </Drawer>
  );
}
