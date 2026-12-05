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
import { describeError, useT } from '../../i18n';
import { describeEnvError } from '../environments/env-model';
import {
  emptyActionForm,
  formFromAction,
  previewCommand,
  shellWarningText,
  shellWarningTitle,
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
  const { t } = useT();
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
      void message.success(t(editing ? 'actions.form.savedEdit' : 'actions.form.savedNew'));
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'PATH_NOT_ALLOWED') {
        showErrors({
          workingDirectory: t('actions.form.cwdInside'),
        });
        setFormError(null);
        return;
      }
      setFormError(
        envChanged && (action ?? createdRef.current)
          ? t('actions.form.envFailed', {
              title: describeEnvError(error).title,
              description: describeEnvError(error).description,
            })
          : describeError(error).description,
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
      title={
        editing ? t('actions.form.editTitle', { name: action.name }) : t('actions.form.addTitle')
      }
      okText={editing ? t('actions.form.saveOk') : t('actions.form.addOk')}
      cancelText={t('actions.form.cancel')}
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
        <Form.Item name="name" label={t('actions.form.name')} required>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item
          name="category"
          label={t('actions.form.category')}
          required
          extra={t('actions.form.categoryExtra')}
        >
          <Input maxLength={50} />
        </Form.Item>
        <Form.Item name="executable" label={t('actions.form.executable')} required>
          <Input maxLength={4096} spellCheck={false} placeholder={'npm'} />
        </Form.Item>
        <Form.Item
          name="argsText"
          label={t('actions.form.args')}
          extra={t('actions.form.argsExtra')}
        >
          <Input.TextArea rows={3} spellCheck={false} placeholder={'run\nbuild'} />
        </Form.Item>
        <Form.Item name="useShell" label={t('actions.form.useShell')} valuePropName="checked">
          <Switch />
        </Form.Item>
        {values?.useShell ? (
          <Alert
            className="dwp-action-warning"
            type="warning"
            showIcon
            title={shellWarningTitle()}
            description={shellWarningText()}
            role="alert"
          />
        ) : null}
        <Form.Item
          name="workingDirectory"
          label={t('actions.form.cwd')}
          extra={t('actions.form.cwdExtra', { dir: projectWorkingDirectory })}
        >
          <Input spellCheck={false} maxLength={4096} />
        </Form.Item>
        <Form.Item name="port" label={t('actions.form.port')} extra={t('actions.form.portExtra')}>
          <InputNumber
            min={1}
            max={65_535}
            precision={0}
            style={{ width: '100%' }}
            placeholder={t('actions.form.portPlaceholder')}
          />
        </Form.Item>
        <Form.Item
          name="timeoutMs"
          label={t('actions.form.timeout')}
          extra={t('actions.form.timeoutExtra')}
        >
          <InputNumber min={1} max={86_400_000} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name="maxAttempts"
          label={t('actions.form.attempts')}
          extra={t('actions.form.attemptsExtra')}
        >
          <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label={t('actions.form.env')}
          htmlFor="action-env-profile"
          extra={profiles.isError ? t('actions.form.envLoadError') : t('actions.form.envExtra')}
        >
          <Select
            id="action-env-profile"
            allowClear
            placeholder={t('actions.form.envPlaceholder')}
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
        <Form.Item name="description" label={t('actions.form.description')}>
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
      </Form>
      <Typography.Paragraph type="secondary">
        {t('actions.form.preview1')}
        {values?.useShell ? t('actions.form.previewShell') : ''}
        {t('actions.form.previewAt')}
        <code>{cwd}</code>: <code>{preview || t('actions.form.previewEmpty')}</code>
      </Typography.Paragraph>
      {formError ? (
        <Alert
          type="error"
          showIcon
          title={t('actions.form.saveFailed')}
          description={formError}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
