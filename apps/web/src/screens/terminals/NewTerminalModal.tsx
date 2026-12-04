import { useEffect, useMemo, useState } from 'react';
import { Alert, AutoComplete, Button, Form, Input, Modal, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProjectListItemDto, TerminalProfileDto } from '@dwp/contracts';
import { fileKeys, listDirectory } from '../../api/files';
import { errorText, useT } from '../../i18n';
import { AppLink } from '../../shell/AppLink';
import { shellReasonText, splitDirectoryInput, type TerminalErrorInfo } from './terminal-model';

export type NewTerminalValues = {
  projectId: string;
  profileId?: string;
  /** Project-relative directory; empty = the profile's or the project's directory. */
  cwd?: string;
  name?: string;
};

type Props = {
  open: boolean;
  projects: ProjectListItemDto[];
  projectsLoading: boolean;
  profiles: TerminalProfileDto[];
  profilesLoading: boolean;
  defaultProjectId: string | null;
  submitting: boolean;
  error: TerminalErrorInfo | null;
  onSubmit: (values: NewTerminalValues) => void;
  onCancel: () => void;
  onOpenProfiles: () => void;
};

type FormValues = {
  projectId?: string | undefined;
  profileId?: string | undefined;
  cwd?: string | undefined;
  name?: string | undefined;
};

/**
 * Opens a terminal: project (the working directory defaults to it), an optional sub-directory
 * inside the project, and a profile. A profile whose shell cannot run is listed with the reason
 * and cannot be chosen: nothing is substituted for it.
 */
export function NewTerminalModal({
  open,
  projects,
  projectsLoading,
  profiles,
  profilesLoading,
  defaultProjectId,
  submitting,
  error,
  onSubmit,
  onCancel,
  onOpenProfiles,
}: Props) {
  const { t } = useT();
  const [form] = Form.useForm<FormValues>();
  const projectId = Form.useWatch('projectId', form);
  const cwd = Form.useWatch('cwd', form) ?? '';
  const [directoryFocused, setDirectoryFocused] = useState(false);

  const defaultProfile = profiles.find((profile) => profile.isDefault) ?? null;
  const defaultUsable = defaultProfile?.available ? defaultProfile : null;

  // Preselect the project and the default profile each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      projectId:
        defaultProjectId && projects.some((project) => project.id === defaultProjectId)
          ? defaultProjectId
          : projects[0]?.id,
      profileId: defaultUsable?.id,
      cwd: '',
      name: '',
    });
    // Reset only when the dialog opens or its data first arrives.
  }, [open, projects.length, profiles.length]);

  const { dir, prefix } = splitDirectoryInput(cwd);
  const directories = useQuery({
    queryKey: fileKeys.listing(projectId ?? '', dir),
    queryFn: () => listDirectory(projectId as string, dir),
    enabled: open && Boolean(projectId) && directoryFocused,
    retry: false,
  });
  const directoryOptions = useMemo(
    () =>
      (directories.data?.entries ?? [])
        .filter(
          (entry) =>
            entry.kind === 'directory' && entry.name.toLowerCase().startsWith(prefix.toLowerCase()),
        )
        .slice(0, 50)
        .map((entry) => ({
          value: dir ? `${dir}/${entry.name}` : entry.name,
          label: dir ? `${dir}/${entry.name}` : entry.name,
        })),
    [directories.data, dir, prefix],
  );

  const selectedProfileId = Form.useWatch('profileId', form);
  const selectedProfile = profiles.find((profile) => profile.id === selectedProfileId) ?? null;
  const blocked = selectedProfile !== null && !selectedProfile.available;
  const noProject = !projectsLoading && projects.length === 0;

  const submit = (values: FormValues) => {
    if (!values.projectId || blocked) return;
    onSubmit({
      projectId: values.projectId,
      ...(values.profileId ? { profileId: values.profileId } : {}),
      ...(values.cwd?.trim() ? { cwd: values.cwd.trim() } : {}),
      ...(values.name?.trim() ? { name: values.name.trim() } : {}),
    });
  };

  return (
    <Modal
      open={open}
      className="dwp-term-dialog"
      title={t('terminals.new.title')}
      onCancel={onCancel}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onCancel}>
          {t('terminals.new.cancel')}
        </Button>,
        <Button
          key="open"
          type="primary"
          loading={submitting}
          disabled={noProject || blocked || projectsLoading}
          onClick={() => form.submit()}
        >
          {t('terminals.new.open')}
        </Button>,
      ]}
    >
      <Form<FormValues> form={form} layout="vertical" onFinish={submit} disabled={submitting}>
        {noProject ? (
          <Alert
            type="warning"
            showIcon
            title={t('terminals.new.noProjectTitle')}
            description={
              <>
                {t('terminals.new.noProjectBody')}{' '}
                <AppLink to="/projects/import">{t('terminals.new.addProject')}</AppLink>{' '}
                {t('terminals.new.noProjectTail')}
              </>
            }
          />
        ) : null}
        <Form.Item
          name="projectId"
          label={t('terminals.new.project')}
          rules={[{ required: true, message: t('terminals.new.projectRequired') }]}
        >
          <Select
            showSearch
            loading={projectsLoading}
            placeholder={t('terminals.new.projectPlaceholder')}
            optionFilterProp="label"
            options={projects.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            onChange={() => form.setFieldValue('cwd', '')}
          />
        </Form.Item>
        <Form.Item name="cwd" label={t('terminals.new.cwd')} extra={t('terminals.new.cwdExtra')}>
          <AutoComplete
            options={directoryOptions}
            allowClear
            placeholder={t('terminals.new.cwdPlaceholder')}
            onFocus={() => setDirectoryFocused(true)}
          />
        </Form.Item>
        <Form.Item
          name="profileId"
          label={t('terminals.new.profile')}
          extra={
            <>
              {t('terminals.new.profileExtra')}{' '}
              <Button type="link" size="small" onClick={onOpenProfiles}>
                {t('terminals.new.manageProfiles')}
              </Button>
            </>
          }
        >
          <Select
            allowClear
            loading={profilesLoading}
            placeholder={
              profiles.length === 0
                ? t('terminals.new.noProfiles')
                : t('terminals.new.profilePlaceholder')
            }
            options={profiles.map((profile) => ({
              value: profile.id,
              disabled: !profile.available,
              label: profile.available
                ? `${profile.name}${profile.isDefault ? t('terminals.new.profileDefault') : ''} · ${profile.executable}`
                : t('terminals.new.profileUnavailable', {
                    name: profile.name,
                    reason: shellReasonText(profile.unavailableReason),
                  }),
            }))}
          />
        </Form.Item>
        {defaultProfile && !defaultProfile.available ? (
          <Alert
            type="warning"
            showIcon
            title={t('terminals.new.defaultBlockedTitle', { name: defaultProfile.name })}
            description={t('terminals.new.defaultBlockedBody', {
              reason: shellReasonText(defaultProfile.unavailableReason),
            })}
            style={{ marginBottom: 'var(--dwp-space-3)' }}
          />
        ) : null}
        <Form.Item
          name="name"
          label={t('terminals.new.name')}
          rules={[{ max: 100, message: t('terminals.new.nameMax') }]}
        >
          <Input placeholder={t('terminals.new.namePlaceholder')} maxLength={100} />
        </Form.Item>
      </Form>
      {error ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={t('terminals.new.failed')}
          description={<Typography.Text>{errorText(error)}</Typography.Text>}
        />
      ) : null}
    </Modal>
  );
}
