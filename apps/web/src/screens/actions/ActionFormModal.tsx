import { useState } from 'react';
import { Alert, App as AntdApp, Form, Input, InputNumber, Modal, Switch, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiClientError } from '../../api/client';
import { createAction, executionKeys, updateAction, type ActionDto } from '../../api/executions';
import { projectKeys } from '../../api/projects';
import {
  emptyActionForm,
  formFromAction,
  previewCommand,
  SHELL_WARNING_TEXT,
  SHELL_WARNING_TITLE,
  toCreateRequest,
  toUpdateRequest,
  validateActionForm,
  type ActionFormErrors,
  type ActionFormField,
  type ActionFormValues,
} from './action-form';
import '../executions/executions.css';

type Props = {
  projectId: string;
  projectWorkingDirectory: string;
  /** Present when editing; omitted when creating. */
  action?: ActionDto | undefined;
  onClose: () => void;
};

const fieldNames: ActionFormField[] = [
  'name',
  'category',
  'description',
  'executable',
  'argsText',
  'useShell',
  'workingDirectory',
  'timeoutMs',
  'maxAttempts',
];

/** Create/edit one action. Mount it only while open so every open starts from fresh values. */
export function ActionFormModal({ projectId, projectWorkingDirectory, action, onClose }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<ActionFormValues>();
  const values = Form.useWatch([], form) as ActionFormValues | undefined;
  const [formError, setFormError] = useState<string | null>(null);
  const editing = action !== undefined;

  const showErrors = (errors: ActionFormErrors) =>
    form.setFields(
      fieldNames.map((name) => ({
        name,
        errors: errors[name] ? [errors[name] as string] : [],
      })),
    );

  const save = useMutation({
    mutationFn: async (input: ActionFormValues) => {
      if (!action) return createAction(projectId, toCreateRequest(input));
      const patch = toUpdateRequest(input, action);
      return patch ? updateAction(action.id, patch) : action;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      // Listing rows show action summaries.
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      await queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void message.success(editing ? 'Đã lưu action.' : 'Đã thêm action.');
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'PATH_NOT_ALLOWED') {
        showErrors({
          workingDirectory:
            'Thư mục làm việc phải nằm trong thư mục project (kể cả khi đi qua symlink).',
        });
        setFormError(null);
        return;
      }
      setFormError(error.message);
    },
  });

  const submit = () => {
    const current = { ...emptyActionForm, ...form.getFieldsValue(true) } as ActionFormValues;
    const errors = validateActionForm(current);
    showErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length === 0) save.mutate(current);
  };

  const preview = values ? previewCommand({ ...emptyActionForm, ...values }) : '';
  const cwd = values?.workingDirectory?.trim() || projectWorkingDirectory;

  return (
    <Modal
      open
      title={editing ? `Sửa action ${action.name}` : 'Thêm action'}
      okText={editing ? 'Lưu action' : 'Thêm action'}
      cancelText="Hủy"
      confirmLoading={save.isPending}
      onOk={submit}
      onCancel={onClose}
      maskClosable={false}
      width={640}
    >
      <Form<ActionFormValues>
        form={form}
        layout="vertical"
        requiredMark="optional"
        initialValues={action ? formFromAction(action) : emptyActionForm}
        onFinish={submit}
        autoComplete="off"
      >
        <Form.Item name="name" label="Tên" required>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item
          name="category"
          label="Nhóm"
          required
          extra="Ví dụ build, run, test. Nút Build/Run trong danh sách project dùng nhóm build và run."
        >
          <Input maxLength={50} />
        </Form.Item>
        <Form.Item name="executable" label="Lệnh thực thi" required>
          <Input maxLength={4096} spellCheck={false} placeholder="npm" />
        </Form.Item>
        <Form.Item
          name="argsText"
          label="Tham số"
          extra="Mỗi dòng là một tham số; dòng trống bị bỏ qua."
        >
          <Input.TextArea rows={3} spellCheck={false} placeholder={'run\nbuild'} />
        </Form.Item>
        <Form.Item name="useShell" label="Chạy qua shell" valuePropName="checked">
          <Switch />
        </Form.Item>
        {values?.useShell ? (
          <Alert
            className="dwp-action-warning"
            type="warning"
            showIcon
            title={SHELL_WARNING_TITLE}
            description={SHELL_WARNING_TEXT}
            role="alert"
          />
        ) : null}
        <Form.Item
          name="workingDirectory"
          label="Thư mục làm việc"
          extra={`Để trống để dùng thư mục của project: ${projectWorkingDirectory}`}
        >
          <Input spellCheck={false} maxLength={4096} />
        </Form.Item>
        <Form.Item
          name="timeoutMs"
          label="Timeout (ms)"
          extra="Để trống nếu không giới hạn; quá hạn thì execution chuyển sang “Quá thời gian”."
        >
          <InputNumber min={1} max={86_400_000} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name="maxAttempts"
          label="Số lần thử tối đa"
          extra="Thất bại sẽ được thử lại tới giới hạn này; hủy thủ công không thử lại."
        >
          <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="description" label="Mô tả">
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
      </Form>
      <Typography.Paragraph type="secondary">
        Lệnh sẽ chạy
        {values?.useShell ? ' (qua shell)' : ''} tại <code>{cwd}</code>:{' '}
        <code>{preview || '(chưa nhập lệnh)'}</code>
      </Typography.Paragraph>
      {formError ? (
        <Alert
          type="error"
          showIcon
          title="Không lưu được action"
          description={formError}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
