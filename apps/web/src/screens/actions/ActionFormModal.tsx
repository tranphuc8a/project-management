import { useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Switch,
  Typography,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiClientError } from '../../api/client';
import { createAction, executionKeys, updateAction, type ActionDto } from '../../api/executions';
import {
  envKeys,
  getActionEnvProfile,
  listEnvProfiles,
  selectActionEnvProfile,
} from '../../api/environments';
import { projectKeys } from '../../api/projects';
import { describeEnvError } from '../environments/env-model';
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
  'port',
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
  // A created action whose env profile could not be applied: a retry updates it, never re-creates.
  const createdRef = useRef<ActionDto | null>(null);
  const [envChoice, setEnvChoice] = useState<string | null | undefined>(undefined);
  const profiles = useQuery({ queryKey: envKeys.profiles, queryFn: listEnvProfiles });
  const currentEnv = useQuery({
    queryKey: envKeys.actionProfile(action?.id ?? ''),
    queryFn: () => getActionEnvProfile((action as ActionDto).id),
    enabled: editing,
  });
  const storedEnv = currentEnv.data?.profileId ?? null;
  const selectedEnv = envChoice !== undefined ? envChoice : storedEnv;
  const envChanged = envChoice !== undefined && envChoice !== storedEnv;

  const showErrors = (errors: ActionFormErrors) =>
    form.setFields(
      fieldNames.map((name) => ({
        name,
        errors: errors[name] ? [errors[name] as string] : [],
      })),
    );

  const save = useMutation({
    mutationFn: async (input: ActionFormValues) => {
      const base = action ?? createdRef.current;
      let saved: ActionDto;
      if (!base) {
        saved = await createAction(projectId, toCreateRequest(input));
        createdRef.current = saved;
      } else {
        const patch = toUpdateRequest(input, base);
        saved = patch ? await updateAction(base.id, patch) : base;
      }
      if (envChanged) await selectActionEnvProfile(saved.id, selectedEnv);
      return saved;
    },
    onSuccess: async (saved) => {
      if (envChanged) {
        await queryClient.invalidateQueries({ queryKey: envKeys.actionProfile(saved.id) });
        await queryClient.invalidateQueries({ queryKey: envKeys.preview(saved.id, null) });
      }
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
      setFormError(
        envChanged && (action ?? createdRef.current)
          ? `${describeEnvError(error).title}: ${describeEnvError(error).description} Action đã được lưu; chưa áp dụng được env profile.`
          : error.message,
      );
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
      mask={{ closable: false }}
      width={640}
      // Long forms scroll inside the modal so Lưu/Hủy stay visible.
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      <Form<ActionFormValues>
        form={form}
        layout="vertical"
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
          name="port"
          label="Cổng (TCP)"
          extra="Để trống nếu action không mở cổng. Khi có cổng, portal kiểm tra cổng còn trống trước khi chạy và gợi ý cổng thay thế nếu bị chiếm."
        >
          <InputNumber
            min={1}
            max={65_535}
            precision={0}
            style={{ width: '100%' }}
            placeholder="Ví dụ 3000"
          />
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
        <Form.Item
          label="Env profile"
          htmlFor="action-env-profile"
          extra={
            profiles.isError
              ? 'Không tải được danh sách profile.'
              : 'Biến của profile được trộn vào môi trường khi chạy action. Dùng nút “Xem biến môi trường” trên action để xem kết quả giải biến.'
          }
        >
          <Select
            id="action-env-profile"
            allowClear
            placeholder="Không dùng profile"
            loading={profiles.isPending || (editing && currentEnv.isPending)}
            disabled={editing && currentEnv.isPending}
            value={selectedEnv ?? undefined}
            options={(profiles.data ?? []).map((profile) => ({
              value: profile.id,
              label: profile.name,
            }))}
            onChange={(value: string | undefined) => setEnvChoice(value ?? null)}
          />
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
