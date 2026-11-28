import { useEffect, useMemo, useState } from 'react';
import { Alert, AutoComplete, Button, Form, Input, Modal, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProjectListItemDto, TerminalProfileDto } from '@dwp/contracts';
import { fileKeys, listDirectory } from '../../api/files';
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
      title="Mở terminal mới"
      onCancel={onCancel}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onCancel}>
          Hủy
        </Button>,
        <Button
          key="open"
          type="primary"
          loading={submitting}
          disabled={noProject || blocked || projectsLoading}
          onClick={() => form.submit()}
        >
          Mở terminal
        </Button>,
      ]}
    >
      <Form<FormValues>
        form={form}
        layout="vertical"
        requiredMark="optional"
        onFinish={submit}
        disabled={submitting}
      >
        {noProject ? (
          <Alert
            type="warning"
            showIcon
            title="Chưa có project nào"
            description={
              <>
                Terminal luôn chạy trong thư mục của một project.{' '}
                <AppLink to="/projects/import">Thêm project</AppLink> rồi quay lại.
              </>
            }
          />
        ) : null}
        <Form.Item
          name="projectId"
          label="Project (thư mục làm việc mặc định)"
          rules={[{ required: true, message: 'Chọn một project.' }]}
        >
          <Select
            showSearch
            loading={projectsLoading}
            placeholder="Chọn project"
            optionFilterProp="label"
            options={projects.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            onChange={() => form.setFieldValue('cwd', '')}
          />
        </Form.Item>
        <Form.Item
          name="cwd"
          label="Thư mục con trong project (tùy chọn)"
          extra="Để trống để dùng thư mục mặc định của profile hoặc của project. Chỉ chọn được thư mục nằm trong project."
        >
          <AutoComplete
            options={directoryOptions}
            allowClear
            placeholder="ví dụ apps/web"
            onFocus={() => setDirectoryFocused(true)}
          />
        </Form.Item>
        <Form.Item
          name="profileId"
          label="Profile / shell"
          extra={
            <>
              Profile không chạy được hiển thị kèm lý do và không thể chọn; cổng thông tin không tự
              thay bằng shell khác.{' '}
              <Button type="link" size="small" onClick={onOpenProfiles}>
                Quản lý profile
              </Button>
            </>
          }
        >
          <Select
            allowClear
            loading={profilesLoading}
            placeholder={
              profiles.length === 0
                ? 'Chưa có profile: dùng shell khả dụng đầu tiên'
                : 'Chọn profile (để trống = mặc định)'
            }
            options={profiles.map((profile) => ({
              value: profile.id,
              disabled: !profile.available,
              label: profile.available
                ? `${profile.name}${profile.isDefault ? ' (mặc định)' : ''} · ${profile.executable}`
                : `${profile.name} · không dùng được: ${shellReasonText(profile.unavailableReason)}`,
            }))}
          />
        </Form.Item>
        {defaultProfile && !defaultProfile.available ? (
          <Alert
            type="warning"
            showIcon
            title={`Profile mặc định "${defaultProfile.name}" không dùng được`}
            description={`Lý do: ${shellReasonText(defaultProfile.unavailableReason)}. Chọn profile khác ở trên hoặc sửa đường dẫn shell trong phần quản lý profile.`}
            style={{ marginBottom: 'var(--dwp-space-3)' }}
          />
        ) : null}
        <Form.Item
          name="name"
          label="Tên phiên (tùy chọn)"
          rules={[{ max: 100, message: 'Tối đa 100 ký tự.' }]}
        >
          <Input placeholder="Mặc định: tên profile" maxLength={100} />
        </Form.Item>
      </Form>
      {error ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title="Không mở được terminal"
          description={<Typography.Text>{error.message}</Typography.Text>}
        />
      ) : null}
    </Modal>
  );
}
