import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Drawer,
  Form,
  Input,
  Popconfirm,
  Select,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { MinusCircleOutlined, PlusOutlined, WarningFilled } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DetectedShellDto, ProjectListItemDto, TerminalProfileDto } from '@dwp/contracts';
import {
  createTerminalProfile,
  deleteTerminalProfile,
  listTerminalProfiles,
  listTerminalShells,
  setDefaultTerminalProfile,
  terminalKeys,
  updateTerminalProfile,
} from '../../api/terminals';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { errorText, useT } from '../../i18n';
import {
  argsFromText,
  argsToText,
  describeTerminalError,
  ENV_NAME_PATTERN,
  envFromRows,
  envToRows,
  shellReasonText,
  type EnvRow,
  type TerminalErrorInfo,
} from './terminal-model';

type FormValues = {
  name: string;
  executable: string;
  argsText?: string | undefined;
  env?: EnvRow[] | undefined;
  cwdDefault?: string | undefined;
  startupCommand?: string | undefined;
  projectId?: string | undefined;
  isDefault?: boolean | undefined;
};

type Mode =
  | { kind: 'list' }
  | { kind: 'form'; profile: TerminalProfileDto | null; preset?: Partial<FormValues> };

type Props = {
  open: boolean;
  onClose: () => void;
  projects: ProjectListItemDto[];
};

function ProfileForm({
  profile,
  preset,
  projects,
  onDone,
  onCancel,
}: {
  profile: TerminalProfileDto | null;
  preset?: Partial<FormValues> | undefined;
  projects: ProjectListItemDto[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<FormValues>();
  const [error, setError] = useState<TerminalErrorInfo | null>(null);

  useEffect(() => {
    form.setFieldsValue(
      profile
        ? {
            name: profile.name,
            executable: profile.executable,
            argsText: argsToText(profile.args),
            env: envToRows(profile.env),
            cwdDefault: profile.cwdDefault ?? '',
            startupCommand: profile.startupCommand ?? '',
            projectId: profile.projectId ?? undefined,
          }
        : { env: [], argsText: '', ...preset },
    );
  }, [form, profile, preset]);

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      const body = {
        name: values.name.trim(),
        executable: values.executable.trim(),
        args: argsFromText(values.argsText ?? ''),
        env: envFromRows(values.env ?? []),
        cwdDefault: values.cwdDefault?.trim() ? values.cwdDefault.trim() : null,
        startupCommand: values.startupCommand?.trim() ? values.startupCommand.trim() : null,
        projectId: values.projectId ?? null,
      };
      return profile
        ? updateTerminalProfile(profile.id, body)
        : createTerminalProfile({ ...body, isDefault: values.isDefault === true });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: terminalKeys.profiles });
      void message.success(
        profile ? t('terminals.profiles.saved') : t('terminals.profiles.created'),
      );
      onDone();
    },
    onError: (failure) => {
      const info = describeTerminalError(failure);
      setError(info);
      if (info.code === 'TERMINAL_PROFILE_NAME_CONFLICT') {
        form.setFields([{ name: 'name', errors: [info.message] }]);
      }
    },
  });

  return (
    <Form<FormValues>
      form={form}
      layout="vertical"
      requiredMark="optional"
      onFinish={(values) => {
        setError(null);
        save.mutate(values);
      }}
      disabled={save.isPending}
    >
      <Typography.Title level={4} className="dwp-term-form-title">
        {profile
          ? t('terminals.form.editTitle', { name: profile.name })
          : t('terminals.form.newTitle')}
      </Typography.Title>
      {error && error.kind !== 'secret' && error.code !== 'TERMINAL_PROFILE_NAME_CONFLICT' ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={t('terminals.form.saveFailed')}
          description={errorText(error)}
          style={{ marginBottom: 'var(--dwp-space-3)' }}
        />
      ) : null}
      <Form.Item
        name="name"
        label={t('terminals.form.name')}
        rules={[
          { required: true, whitespace: true, message: t('terminals.form.nameRequired') },
          { max: 100, message: t('terminals.form.nameMax') },
        ]}
      >
        <Input maxLength={100} />
      </Form.Item>
      <Form.Item
        name="executable"
        label={t('terminals.form.executable')}
        rules={[
          { required: true, whitespace: true, message: t('terminals.form.executableRequired') },
        ]}
        extra={t('terminals.form.executableExtra')}
      >
        <Input placeholder={'/bin/bash'} />
      </Form.Item>
      <Form.Item
        name="argsText"
        label={t('terminals.form.args')}
        extra={t('terminals.form.argsExtra')}
      >
        <Input.TextArea rows={2} placeholder="-l" />
      </Form.Item>
      <Form.Item label={t('terminals.form.env')}>
        <Alert
          type="warning"
          showIcon
          title={t('terminals.form.envWarnTitle')}
          description={t('terminals.form.envWarnBody')}
          style={{ marginBottom: 'var(--dwp-space-2)' }}
        />
        {error?.kind === 'secret' ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title={t('terminals.form.envSecretTitle')}
            description={errorText(error)}
            style={{ marginBottom: 'var(--dwp-space-2)' }}
          />
        ) : null}
        <Form.List name="env">
          {(fields, { add, remove }) => (
            <div className="dwp-term-env-list">
              {fields.map((field) => (
                <div key={field.key} className="dwp-term-env-row">
                  <Form.Item
                    name={[field.name, 'name']}
                    rules={[
                      { required: true, message: t('terminals.form.envNameRequired') },
                      { pattern: ENV_NAME_PATTERN, message: t('terminals.form.envNameInvalid') },
                    ]}
                    noStyle={false}
                  >
                    <Input
                      aria-label={t('terminals.form.envNameAria', { n: field.name + 1 })}
                      placeholder={t('terminals.form.envNamePlaceholder')}
                    />
                  </Form.Item>
                  <Form.Item name={[field.name, 'value']}>
                    <Input
                      aria-label={t('terminals.form.envValueAria', { n: field.name + 1 })}
                      placeholder={t('terminals.form.envValuePlaceholder')}
                    />
                  </Form.Item>
                  <Button
                    type="text"
                    icon={<MinusCircleOutlined aria-hidden="true" />}
                    aria-label={t('terminals.form.envRemoveAria', { n: field.name + 1 })}
                    onClick={() => remove(field.name)}
                  />
                </div>
              ))}
              <Button
                type="dashed"
                size="small"
                icon={<PlusOutlined aria-hidden="true" />}
                onClick={() => add({ name: '', value: '' })}
              >
                {t('terminals.form.envAdd')}
              </Button>
            </div>
          )}
        </Form.List>
      </Form.Item>
      <Form.Item
        name="cwdDefault"
        label={t('terminals.form.cwdDefault')}
        extra={t('terminals.form.cwdDefaultExtra')}
      >
        <Input placeholder={t('terminals.new.cwdPlaceholder')} />
      </Form.Item>
      <Form.Item name="startupCommand" label={t('terminals.form.startup')}>
        <Input placeholder={t('terminals.form.startupPlaceholder')} />
      </Form.Item>
      <Form.Item name="projectId" label={t('terminals.form.project')}>
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={t('terminals.form.projectPlaceholder')}
          options={projects.map((project) => ({ value: project.id, label: project.name }))}
        />
      </Form.Item>
      {profile ? null : (
        <Form.Item name="isDefault" label={t('terminals.form.isDefault')} valuePropName="checked">
          <Switch />
        </Form.Item>
      )}
      <div className="dwp-term-form-actions">
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          {profile ? t('terminals.form.save') : t('terminals.profiles.create')}
        </Button>
        <Button onClick={onCancel}>{t('terminals.form.cancel')}</Button>
      </div>
    </Form>
  );
}

function ShellRow({
  shell,
  onUse,
}: {
  shell: DetectedShellDto;
  onUse: (shell: DetectedShellDto) => void;
}) {
  const { t } = useT();
  return (
    <li className="dwp-term-shell-row">
      <div className="dwp-term-shell-main">
        <Typography.Text strong>{shell.name}</Typography.Text>
        <Typography.Text type="secondary" className="dwp-term-code">
          {shell.executable}
        </Typography.Text>
        {shell.available ? (
          <Tag>{t('terminals.profiles.shellUsable')}</Tag>
        ) : (
          <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-term-warn-tag">
            {t('terminals.profiles.unavailable', { reason: shellReasonText(shell.reason) })}
          </Tag>
        )}
      </div>
      {shell.available ? (
        <Button
          size="small"
          onClick={() => onUse(shell)}
          aria-label={t('terminals.profiles.createFrom', { name: shell.name })}
        >
          {t('terminals.profiles.create')}
        </Button>
      ) : null}
    </li>
  );
}

/** Terminal profiles: list, create / edit / delete, default, and the shells found on the machine. */
export function ProfilesDrawer({ open, onClose, projects }: Props) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const profiles = useQuery({
    queryKey: terminalKeys.profiles,
    queryFn: listTerminalProfiles,
    enabled: open,
  });
  const shells = useQuery({
    queryKey: terminalKeys.shells,
    queryFn: listTerminalShells,
    enabled: open,
  });

  useEffect(() => {
    if (!open) setMode({ kind: 'list' });
  }, [open]);

  const makeDefault = useMutation({
    mutationFn: setDefaultTerminalProfile,
    onSuccess: (profile) => {
      void queryClient.invalidateQueries({ queryKey: terminalKeys.profiles });
      void message.success(t('terminals.profiles.madeDefault', { name: profile.name }));
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });
  const remove = useMutation({
    mutationFn: deleteTerminalProfile,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: terminalKeys.profiles });
      void message.success(t('terminals.profiles.deleted'));
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });

  const projectName = (id: string | null) =>
    id ? (projects.find((project) => project.id === id)?.name ?? id) : null;

  const list = (
    <div className="dwp-term-profiles">
      <div className="dwp-term-profiles-head">
        <Button type="primary" onClick={() => setMode({ kind: 'form', profile: null })}>
          {t('terminals.profiles.create')}
        </Button>
      </div>
      {profiles.isPending ? (
        <LoadingState label={t('terminals.profiles.loading')} />
      ) : profiles.isError ? (
        <ErrorState
          title={t('terminals.profiles.errorTitle')}
          description={describeTerminalError(profiles.error).message}
          onRetry={() => void profiles.refetch()}
        />
      ) : profiles.data.length === 0 ? (
        <EmptyState
          compact
          title={t('terminals.profiles.emptyTitle')}
          description={t('terminals.profiles.emptyDescription')}
        />
      ) : (
        <ul className="dwp-term-profile-list" aria-label={t('terminals.profiles.listAria')}>
          {profiles.data.map((profile) => (
            <li key={profile.id} className="dwp-term-profile">
              <div className="dwp-term-profile-main">
                <div className="dwp-term-profile-title">
                  <Typography.Text strong>{profile.name}</Typography.Text>
                  {profile.isDefault ? (
                    <Tag color="blue">{t('terminals.profiles.default')}</Tag>
                  ) : null}
                  {profile.available ? null : (
                    <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-term-warn-tag">
                      {t('terminals.profiles.unavailable', {
                        reason: shellReasonText(profile.unavailableReason),
                      })}
                    </Tag>
                  )}
                </div>
                <Typography.Text type="secondary" className="dwp-term-code">
                  {[profile.executable, ...profile.args].join(' ')}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {[
                    profile.cwdDefault
                      ? t('terminals.profiles.cwd', { cwd: profile.cwdDefault })
                      : null,
                    projectName(profile.projectId)
                      ? t('terminals.profiles.project', {
                          name: projectName(profile.projectId) as string,
                        })
                      : null,
                    Object.keys(profile.env).length > 0
                      ? t('terminals.profiles.envCount', { count: Object.keys(profile.env).length })
                      : null,
                    profile.startupCommand ? t('terminals.profiles.startup') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || t('terminals.profiles.plain')}
                </Typography.Text>
              </div>
              <div className="dwp-term-profile-actions">
                {profile.isDefault ? null : (
                  <Button
                    size="small"
                    loading={makeDefault.isPending && makeDefault.variables === profile.id}
                    onClick={() => makeDefault.mutate(profile.id)}
                    aria-label={t('terminals.profiles.setDefaultFor', { name: profile.name })}
                  >
                    {t('terminals.profiles.setDefault')}
                  </Button>
                )}
                <Button
                  size="small"
                  onClick={() => setMode({ kind: 'form', profile })}
                  aria-label={t('terminals.profiles.editFor', { name: profile.name })}
                >
                  {t('terminals.profiles.edit')}
                </Button>
                <Popconfirm
                  title={t('terminals.profiles.deleteTitle', { name: profile.name })}
                  description={t('terminals.profiles.deleteDescription')}
                  okText={t('terminals.profiles.deleteOk')}
                  cancelText={t('terminals.close.keep')}
                  okButtonProps={{ danger: true }}
                  onConfirm={() => remove.mutate(profile.id)}
                >
                  <Button
                    size="small"
                    danger
                    aria-label={t('terminals.profiles.deleteFor', { name: profile.name })}
                  >
                    {t('terminals.profiles.delete')}
                  </Button>
                </Popconfirm>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Typography.Title level={5} className="dwp-term-form-title">
        {t('terminals.profiles.shellsTitle')}
      </Typography.Title>
      {shells.isPending ? (
        <LoadingState label={t('terminals.profiles.shellsLoading')} />
      ) : shells.isError ? (
        <ErrorState
          title={t('terminals.profiles.shellsError')}
          description={describeTerminalError(shells.error).message}
          onRetry={() => void shells.refetch()}
        />
      ) : shells.data.shells.length === 0 ? (
        <EmptyState compact title={t('terminals.profiles.shellsEmpty')} />
      ) : (
        <ul className="dwp-term-shell-list" aria-label={t('terminals.profiles.shellsAria')}>
          {shells.data.shells.map((shell) => (
            <ShellRow
              key={`${shell.name}:${shell.executable}`}
              shell={shell}
              onUse={(chosen) =>
                setMode({
                  kind: 'form',
                  profile: null,
                  preset: {
                    name: chosen.name,
                    executable: chosen.executable,
                    argsText: argsToText(chosen.args),
                  },
                })
              }
            />
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <Drawer
      open={open}
      className="dwp-term-dialog"
      onClose={onClose}
      title={t('terminals.profiles.title')}
      placement="right"
      size={560}
      styles={{ wrapper: { maxWidth: '100vw' } }}
      destroyOnHidden
    >
      {mode.kind === 'list' ? (
        list
      ) : (
        <ProfileForm
          profile={mode.profile}
          preset={mode.preset}
          projects={projects}
          onDone={() => setMode({ kind: 'list' })}
          onCancel={() => setMode({ kind: 'list' })}
        />
      )}
    </Drawer>
  );
}
