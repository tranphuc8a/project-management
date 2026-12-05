import { useMemo, useState } from 'react';
import { Alert, App as AntdApp, Form, Input, Modal, Select } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDto } from '@dwp/contracts';
import { createEnvProfile, envKeys, updateEnvProfile } from '../../api/environments';
import { translate, useT } from '../../i18n';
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
  const { t } = useT();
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
      void message.success(
        editing ? translate('env.form.saved') : translate('env.form.created', { name: saved.name }),
      );
      onSaved?.(saved);
      onClose();
    },
    onError: (error) => {
      const described = describeEnvError(error, nameOf);
      setFailure(described);
      if (described.code === 'ENV_PROFILE_NAME_CONFLICT') {
        form.setFields([{ name: 'name', errors: [translate('env.form.nameTaken')] }]);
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
      title={editing ? t('env.form.editTitle', { name: profile.name }) : t('env.form.createTitle')}
      okText={editing ? t('env.form.saveOk') : t('env.form.createOk')}
      cancelText={t('env.form.cancel')}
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
        <Form.Item name="name" label={t('env.form.name')} required>
          <Input maxLength={100} />
        </Form.Item>
        <Form.Item name="kind" label={t('env.form.kind')} extra={t('env.form.kindHint')}>
          <Input maxLength={40} />
        </Form.Item>
        <Form.Item name="parentId" label={t('env.form.parent')} extra={t('env.form.parentHint')}>
          <Select
            allowClear
            placeholder={t('env.form.noParent')}
            showSearch={{ optionFilterProp: 'label' }}
            options={profiles
              .filter((item) => item.id !== profile?.id)
              .map((item) => ({
                value: item.id,
                label: below.has(item.id)
                  ? t('env.form.inheritingFromThis', { name: item.name })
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
            title={t('env.form.cycleTitle')}
            description={t('env.form.cycleDesc', { cycle: cycleText(cycle, nameOf) })}
            role="alert"
          />
        ) : null}
        <Form.Item name="description" label={t('env.form.description')}>
          <Input.TextArea rows={2} maxLength={1000} />
        </Form.Item>
        <Form.Item
          name="envFilesText"
          label={t('env.form.envFiles')}
          extra={t('env.form.envFilesHint')}
        >
          <Input.TextArea rows={2} spellCheck={false} placeholder={'.env.local'} />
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
