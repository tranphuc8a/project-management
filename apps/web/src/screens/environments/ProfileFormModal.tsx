import { useMemo, useState } from 'react';
import { Alert, App as AntdApp, Form, Input, Modal, Select } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDto } from '@dwp/contracts';
import { createEnvProfile, envKeys, updateEnvProfile } from '../../api/environments';
import {
  cycleText,
  describeEnvError,
  descendantIds,
  emptyProfileForm,
  formFromProfile,
  profileCreateRequest,
  profilePatch,
  validateProfileForm,
  wouldCreateCycle,
  type ProfileFormValues,
} from './env-model';
import './environments.css';

type Props = {
  profiles: readonly EnvProfileDto[];
  /** Present when editing; omitted when creating. */
  profile?: EnvProfileDto | undefined;
  onClose: () => void;
  onSaved?: (profile: EnvProfileDto) => void;
};

/** Create or edit a profile: name, kind, parent (with a cycle warning), description, .env files. */
export function ProfileFormModal({ profiles, profile, onClose, onSaved }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<ProfileFormValues>();
  const parentId = Form.useWatch('parentId', form) as string | null | undefined;
  const [failure, setFailure] = useState<ReturnType<typeof describeEnvError> | null>(null);
  const editing = profile !== undefined;

  const nameOf = useMemo(() => {
    const names = new Map(profiles.map((item) => [item.id, item.name]));
    return (id: string) => names.get(id) ?? id;
  }, [profiles]);
  const below = useMemo(
    () => (profile ? descendantIds(profiles, profile.id) : new Set<string>()),
    [profiles, profile],
  );
  const cycle = wouldCreateCycle(profiles, profile?.id ?? null, parentId ?? null);

  const showErrors = (errors: ReturnType<typeof validateProfileForm>) =>
    form.setFields(
      (['name', 'kind', 'description', 'envFiles'] as const).map((name) => ({
        name: name === 'envFiles' ? 'envFilesText' : name,
        errors: errors[name] ? [errors[name] as string] : [],
      })),
    );

  const save = useMutation({
    mutationFn: async (values: ProfileFormValues) => {
      if (!profile) return createEnvProfile(profileCreateRequest(values));
      const patch = profilePatch(values, profile);
      return patch ? updateEnvProfile(profile.id, patch) : profile;
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success(editing ? 'Đã lưu profile.' : `Đã tạo profile ${saved.name}.`);
      onSaved?.(saved);
      onClose();
    },
    onError: (error) => {
      const described = describeEnvError(error, nameOf);
      setFailure(described);
      if (described.code === 'ENV_PROFILE_NAME_CONFLICT') {
        form.setFields([{ name: 'name', errors: ['Tên này đã được dùng.'] }]);
      }
    },
  });

  const submit = () => {
    const values = { ...emptyProfileForm, ...form.getFieldsValue(true) } as ProfileFormValues;
    const errors = validateProfileForm(values);
    showErrors(errors);
    setFailure(null);
    if (Object.keys(errors).length === 0 && !cycle) save.mutate(values);
  };

  return (
    <Modal
      open
      title={editing ? `Sửa profile ${profile.name}` : 'Tạo profile'}
      okText={editing ? 'Lưu profile' : 'Tạo profile'}
      cancelText="Hủy"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: cycle !== null }}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      <Form<ProfileFormValues>
        form={form}
        layout="vertical"
        initialValues={profile ? formFromProfile(profile) : emptyProfileForm}
        onFinish={submit}
        autoComplete="off"
      >
        <Form.Item name="name" label="Tên" required>
          <Input maxLength={100} />
        </Form.Item>
        <Form.Item name="kind" label="Loại" extra="Ví dụ dev, staging, ci. Không bắt buộc.">
          <Input maxLength={40} />
        </Form.Item>
        <Form.Item
          name="parentId"
          label="Profile cha"
          extra="Profile con nhận mọi biến của profile cha và có thể ghi đè từng biến."
        >
          <Select
            allowClear
            placeholder="Không kế thừa"
            showSearch={{ optionFilterProp: 'label' }}
            options={profiles
              .filter((item) => item.id !== profile?.id)
              .map((item) => ({
                value: item.id,
                label: below.has(item.id)
                  ? `${item.name} (đang kế thừa từ profile này)`
                  : item.name,
              }))}
            onChange={(value: string | undefined) => form.setFieldValue('parentId', value ?? null)}
          />
        </Form.Item>
        {cycle ? (
          <Alert
            className="dwp-env-form-alert"
            type="warning"
            showIcon
            title="Chọn cha này sẽ tạo chu trình kế thừa"
            description={`${cycleText(cycle, nameOf)}. Chọn profile cha khác hoặc bỏ chọn.`}
            role="alert"
          />
        ) : null}
        <Form.Item name="description" label="Mô tả">
          <Input.TextArea rows={2} maxLength={1000} />
        </Form.Item>
        <Form.Item
          name="envFilesText"
          label="File .env"
          extra="Mỗi dòng một đường dẫn; file được nạp theo thứ tự, file sau ghi đè file trước."
        >
          <Input.TextArea rows={2} spellCheck={false} placeholder=".env.local" />
        </Form.Item>
      </Form>
      {failure ? (
        <Alert
          type="error"
          showIcon
          title={failure.title}
          description={failure.description}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
