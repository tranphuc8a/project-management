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
      void message.success(profile ? 'Đã lưu profile.' : 'Đã tạo profile.');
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
        {profile ? `Sửa profile "${profile.name}"` : 'Tạo profile mới'}
      </Typography.Title>
      {error && error.kind !== 'secret' && error.code !== 'TERMINAL_PROFILE_NAME_CONFLICT' ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title="Không lưu được profile"
          description={error.message}
          style={{ marginBottom: 'var(--dwp-space-3)' }}
        />
      ) : null}
      <Form.Item
        name="name"
        label="Tên profile"
        rules={[
          { required: true, whitespace: true, message: 'Nhập tên profile.' },
          { max: 100, message: 'Tối đa 100 ký tự.' },
        ]}
      >
        <Input maxLength={100} />
      </Form.Item>
      <Form.Item
        name="executable"
        label="Shell (đường dẫn hoặc tên lệnh)"
        rules={[{ required: true, whitespace: true, message: 'Nhập shell cần chạy.' }]}
        extra="Ví dụ /bin/bash hoặc pwsh. Nếu shell không chạy được, phiên không mở và cổng thông tin không thay bằng shell khác."
      >
        <Input placeholder="/bin/bash" />
      </Form.Item>
      <Form.Item
        name="argsText"
        label="Đối số (mỗi dòng một đối số)"
        extra="Đây là mảng đối số, không phải dòng lệnh shell."
      >
        <Input.TextArea rows={2} placeholder="-l" />
      </Form.Item>
      <Form.Item label="Biến môi trường">
        <Alert
          type="warning"
          showIcon
          title="Không lưu secret ở đây"
          description="Profile được xuất và sao lưu cùng cấu hình. Biến có tên giống token, password, secret, key bị từ chối; đặt secret trong Environments."
          style={{ marginBottom: 'var(--dwp-space-2)' }}
        />
        {error?.kind === 'secret' ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title="Có biến môi trường trông như secret"
            description={error.message}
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
                      { required: true, message: 'Nhập tên biến.' },
                      { pattern: ENV_NAME_PATTERN, message: 'Tên biến không hợp lệ.' },
                    ]}
                    noStyle={false}
                  >
                    <Input aria-label={`Tên biến ${field.name + 1}`} placeholder="TÊN_BIẾN" />
                  </Form.Item>
                  <Form.Item name={[field.name, 'value']}>
                    <Input aria-label={`Giá trị biến ${field.name + 1}`} placeholder="giá trị" />
                  </Form.Item>
                  <Button
                    type="text"
                    icon={<MinusCircleOutlined aria-hidden="true" />}
                    aria-label={`Xóa biến ${field.name + 1}`}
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
                Thêm biến
              </Button>
            </div>
          )}
        </Form.List>
      </Form.Item>
      <Form.Item
        name="cwdDefault"
        label="Thư mục mặc định (tùy chọn)"
        extra="Phải nằm trong project khi mở phiên; để trống = thư mục project."
      >
        <Input placeholder="ví dụ apps/web" />
      </Form.Item>
      <Form.Item name="startupCommand" label="Lệnh chạy ngay sau khi mở (một dòng, tùy chọn)">
        <Input placeholder="ví dụ source .venv/bin/activate" />
      </Form.Item>
      <Form.Item name="projectId" label="Gắn với project (tùy chọn)">
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="Dùng cho mọi project"
          options={projects.map((project) => ({ value: project.id, label: project.name }))}
        />
      </Form.Item>
      {profile ? null : (
        <Form.Item name="isDefault" label="Đặt làm profile mặc định" valuePropName="checked">
          <Switch />
        </Form.Item>
      )}
      <div className="dwp-term-form-actions">
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          {profile ? 'Lưu thay đổi' : 'Tạo profile'}
        </Button>
        <Button onClick={onCancel}>Hủy</Button>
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
  return (
    <li className="dwp-term-shell-row">
      <div className="dwp-term-shell-main">
        <Typography.Text strong>{shell.name}</Typography.Text>
        <Typography.Text type="secondary" className="dwp-term-code">
          {shell.executable}
        </Typography.Text>
        {shell.available ? (
          <Tag>Dùng được</Tag>
        ) : (
          <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-term-warn-tag">
            Không dùng được: {shellReasonText(shell.reason)}
          </Tag>
        )}
      </div>
      {shell.available ? (
        <Button
          size="small"
          onClick={() => onUse(shell)}
          aria-label={`Tạo profile từ ${shell.name}`}
        >
          Tạo profile
        </Button>
      ) : null}
    </li>
  );
}

/** Terminal profiles: list, create / edit / delete, default, and the shells found on the machine. */
export function ProfilesDrawer({ open, onClose, projects }: Props) {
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
      void message.success(`Đã đặt "${profile.name}" làm profile mặc định.`);
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });
  const remove = useMutation({
    mutationFn: deleteTerminalProfile,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: terminalKeys.profiles });
      void message.success('Đã xóa profile.');
    },
    onError: (error) => void message.error(describeTerminalError(error).message),
  });

  const projectName = (id: string | null) =>
    id ? (projects.find((project) => project.id === id)?.name ?? id) : null;

  const list = (
    <div className="dwp-term-profiles">
      <div className="dwp-term-profiles-head">
        <Button type="primary" onClick={() => setMode({ kind: 'form', profile: null })}>
          Tạo profile
        </Button>
      </div>
      {profiles.isPending ? (
        <LoadingState label="Đang tải profile" />
      ) : profiles.isError ? (
        <ErrorState
          title="Không đọc được profile"
          description={describeTerminalError(profiles.error).message}
          onRetry={() => void profiles.refetch()}
        />
      ) : profiles.data.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có profile nào"
          description="Khi mở terminal lần đầu, máy chủ tự tạo profile mặc định từ shell khả dụng đầu tiên. Bạn cũng có thể tạo từ danh sách shell bên dưới."
        />
      ) : (
        <ul className="dwp-term-profile-list" aria-label="Danh sách profile terminal">
          {profiles.data.map((profile) => (
            <li key={profile.id} className="dwp-term-profile">
              <div className="dwp-term-profile-main">
                <div className="dwp-term-profile-title">
                  <Typography.Text strong>{profile.name}</Typography.Text>
                  {profile.isDefault ? <Tag color="blue">Mặc định</Tag> : null}
                  {profile.available ? null : (
                    <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-term-warn-tag">
                      Không dùng được: {shellReasonText(profile.unavailableReason)}
                    </Tag>
                  )}
                </div>
                <Typography.Text type="secondary" className="dwp-term-code">
                  {[profile.executable, ...profile.args].join(' ')}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {[
                    profile.cwdDefault ? `Thư mục: ${profile.cwdDefault}` : null,
                    projectName(profile.projectId)
                      ? `Project: ${projectName(profile.projectId)}`
                      : null,
                    Object.keys(profile.env).length > 0
                      ? `${Object.keys(profile.env).length} biến môi trường`
                      : null,
                    profile.startupCommand ? 'Có lệnh khởi động' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Cấu hình mặc định'}
                </Typography.Text>
              </div>
              <div className="dwp-term-profile-actions">
                {profile.isDefault ? null : (
                  <Button
                    size="small"
                    loading={makeDefault.isPending && makeDefault.variables === profile.id}
                    onClick={() => makeDefault.mutate(profile.id)}
                    aria-label={`Đặt mặc định cho ${profile.name}`}
                  >
                    Đặt mặc định
                  </Button>
                )}
                <Button
                  size="small"
                  onClick={() => setMode({ kind: 'form', profile })}
                  aria-label={`Sửa ${profile.name}`}
                >
                  Sửa
                </Button>
                <Popconfirm
                  title={`Xóa profile "${profile.name}"?`}
                  description="Các phiên đang mở từ profile này vẫn chạy bình thường."
                  okText="Xóa profile"
                  cancelText="Giữ lại"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => remove.mutate(profile.id)}
                >
                  <Button size="small" danger aria-label={`Xóa ${profile.name}`}>
                    Xóa
                  </Button>
                </Popconfirm>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Typography.Title level={5} className="dwp-term-form-title">
        Shell tìm thấy trên máy chủ
      </Typography.Title>
      {shells.isPending ? (
        <LoadingState label="Đang dò shell" />
      ) : shells.isError ? (
        <ErrorState
          title="Không dò được shell"
          description={describeTerminalError(shells.error).message}
          onRetry={() => void shells.refetch()}
        />
      ) : shells.data.shells.length === 0 ? (
        <EmptyState compact title="Không tìm thấy shell nào" />
      ) : (
        <ul className="dwp-term-shell-list" aria-label="Shell phát hiện được">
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
      title="Profile terminal"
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
