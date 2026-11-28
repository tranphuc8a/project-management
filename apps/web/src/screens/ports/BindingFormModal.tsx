import { useState } from 'react';
import { Alert, App as AntdApp, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PortBindingDto, ProjectListItemDto } from '@dwp/contracts';
import { createPortBinding, portKeys, updatePortBinding } from '../../api/ports';
import {
  emptyBindingForm,
  formFromBinding,
  toCreateBinding,
  toUpdateBinding,
  validateBindingForm,
  BINDING_LABEL_MAX,
  type BindingFormErrors,
  type BindingFormValues,
} from './binding-form';
import { describeBindingError } from './port-model';

type Props = {
  projects: readonly ProjectListItemDto[];
  /** Present when editing: only the port and the label can change. */
  binding?: PortBindingDto | undefined;
  onClose: () => void;
};

const fields: Array<keyof BindingFormValues> = ['projectId', 'actionId', 'port', 'label'];

/** Create or edit one port binding (port ↔ project/action). Mount it only while open. */
export function BindingFormModal({ projects, binding, onClose }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<BindingFormValues>();
  const projectId = Form.useWatch('projectId', form) as string | null | undefined;
  const [failure, setFailure] = useState<{ conflict: boolean; message: string } | null>(null);
  const editing = binding !== undefined;

  const showErrors = (errors: BindingFormErrors) =>
    form.setFields(
      fields.map((name) => ({ name, errors: errors[name] ? [errors[name] as string] : [] })),
    );

  const save = useMutation({
    mutationFn: async (values: BindingFormValues) => {
      if (!binding) return createPortBinding(toCreateBinding(values));
      const patch = toUpdateBinding(values, binding);
      return patch ? updatePortBinding(binding.id, patch) : binding;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: portKeys.all });
      void message.success(editing ? 'Đã lưu binding.' : 'Đã thêm binding.');
      onClose();
    },
    onError: (error) => {
      const described = describeBindingError(error);
      setFailure(described);
      if (described.conflict) showErrors({ port: 'Cổng này đã được gán cho mục khác.' });
    },
  });

  const submit = () => {
    const values = { ...emptyBindingForm, ...form.getFieldsValue(true) } as BindingFormValues;
    const errors = validateBindingForm(values, editing);
    showErrors(errors);
    setFailure(null);
    if (Object.keys(errors).length === 0) save.mutate(values);
  };

  const actions = projects.find((project) => project.id === projectId)?.actions ?? [];

  return (
    <Modal
      open
      title={editing ? `Sửa binding cổng ${binding.port}` : 'Thêm binding cổng'}
      okText={editing ? 'Lưu binding' : 'Thêm binding'}
      cancelText="Hủy"
      confirmLoading={save.isPending}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <Form<BindingFormValues>
        form={form}
        layout="vertical"
        initialValues={binding ? formFromBinding(binding) : emptyBindingForm}
        onFinish={submit}
        autoComplete="off"
      >
        <Form.Item name="projectId" label="Project" required>
          <Select
            className="dwp-pp-select"
            disabled={editing}
            placeholder="Chọn project"
            showSearch={{ optionFilterProp: 'label' }}
            options={projects.map((project) => ({ value: project.id, label: project.name }))}
            onChange={() => form.setFieldValue('actionId', null)}
          />
        </Form.Item>
        <Form.Item name="actionId" label="Action" extra="Để trống để gán cổng cho cả project.">
          <Select
            className="dwp-pp-select"
            allowClear
            disabled={editing || !projectId}
            placeholder="Toàn project"
            options={actions.map((action) => ({ value: action.id, label: action.name }))}
          />
        </Form.Item>
        <Form.Item name="port" label="Cổng" required>
          <InputNumber min={1} max={65_535} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="label" label="Nhãn" extra="Ví dụ “dev server”. Không bắt buộc.">
          <Input maxLength={BINDING_LABEL_MAX} />
        </Form.Item>
      </Form>
      {failure ? (
        <Alert
          type={failure.conflict ? 'warning' : 'error'}
          showIcon
          title={
            failure.conflict ? 'Cổng đã được gán (BINDING_CONFLICT)' : 'Không lưu được binding'
          }
          description={failure.message}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
