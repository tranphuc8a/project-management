import { useState } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, Popconfirm, Select, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppProfileDto, ProfileActivationDto } from '@dwp/contracts';
import {
  activateProfile,
  createProfile,
  deleteProfile,
  listEditorConfigs,
  listProfiles,
  profileKeys,
  updateProfile,
} from '../../api/profiles';
import {
  EmptyState,
  ErrorState,
  InlineError,
  LoadingState,
  useDwpTheme,
} from '../../design-system';
import { LANGUAGE_NATIVE_NAMES, setLanguagePreference, useT } from '../../i18n';
import { formatTimestamp } from '../environments/env-model';
import {
  describeActivation,
  describeProfileError,
  emptyProfileForm,
  formFromProfile,
  settingsFromForm,
  summarizeProfile,
  validateProfileForm,
  type ProfileFormValues,
} from './settings-model';
import './settings.css';

function ProfileFormModal({
  profile,
  onClose,
  onSaved,
}: {
  /** `null` creates a profile; otherwise this one is edited. */
  profile: AppProfileDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [values, setValues] = useState<ProfileFormValues>(
    profile ? formFromProfile(profile) : emptyProfileForm,
  );
  const [touched, setTouched] = useState(false);
  const editors = useQuery({
    queryKey: profileKeys.editors,
    queryFn: listEditorConfigs,
    retry: false,
  });
  const errors = validateProfileForm(values);
  const save = useMutation({
    mutationFn: () =>
      profile
        ? updateProfile(profile.id, {
            name: values.name.trim(),
            settings: settingsFromForm(values, profile.settings),
          })
        : createProfile({ name: values.name.trim(), settings: settingsFromForm(values) }),
    onSuccess: onSaved,
  });
  const failure = save.error ? describeProfileError(save.error) : null;
  const editorOptions = (editors.data?.editors ?? []).map((editor) => ({
    value: editor.id,
    label: editor.name,
  }));
  if (values.defaultEditorId && !editorOptions.some((o) => o.value === values.defaultEditorId)) {
    editorOptions.push({
      value: values.defaultEditorId,
      label: `${values.defaultEditorId} (không còn)`,
    });
  }
  const set = <K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <Modal
      open
      title={profile ? `Sửa profile ${profile.name}` : 'Tạo profile ứng dụng'}
      onCancel={onClose}
      mask={{ closable: false }}
      okText={profile ? 'Lưu' : 'Tạo profile'}
      cancelText="Hủy"
      confirmLoading={save.isPending}
      onOk={() => {
        setTouched(true);
        if (errors.name) return;
        save.mutate();
      }}
    >
      <div className="dwp-set-form">
        <label htmlFor="profile-name" className="dwp-set-label">
          Tên profile
        </label>
        <Input
          id="profile-name"
          value={values.name}
          maxLength={100}
          status={touched && errors.name ? 'error' : ''}
          aria-invalid={touched && errors.name ? true : undefined}
          aria-describedby={touched && errors.name ? 'profile-name-error' : undefined}
          onChange={(event) => set('name', event.target.value)}
        />
        {touched && errors.name ? (
          <Typography.Text type="danger" id="profile-name-error" role="alert">
            {errors.name}
          </Typography.Text>
        ) : null}

        <label htmlFor="profile-theme" className="dwp-set-label">
          Chủ đề
        </label>
        <Select
          id="profile-theme"
          value={values.theme}
          onChange={(value) => set('theme', value)}
          options={[
            { value: '', label: 'Không đặt (giữ nguyên)' },
            { value: 'system', label: 'Theo hệ thống' },
            { value: 'light', label: 'Sáng' },
            { value: 'dark', label: 'Tối' },
          ]}
        />
        <label htmlFor="profile-density" className="dwp-set-label">
          Mật độ
        </label>
        <Select
          id="profile-density"
          value={values.density}
          onChange={(value) => set('density', value)}
          options={[
            { value: '', label: 'Không đặt (giữ nguyên)' },
            { value: 'compact', label: 'Gọn' },
            { value: 'comfortable', label: 'Thoáng' },
          ]}
        />
        <label htmlFor="profile-language" className="dwp-set-label">
          {t('language.label')}
        </label>
        <Select
          id="profile-language"
          value={values.language}
          onChange={(value) => set('language', value)}
          options={[
            { value: '', label: t('settings.profile.unset') },
            { value: 'vi', label: LANGUAGE_NATIVE_NAMES.vi },
            { value: 'en', label: LANGUAGE_NATIVE_NAMES.en },
            { value: 'system', label: t('language.system') },
          ]}
        />
        <label htmlFor="profile-editor" className="dwp-set-label">
          Editor mặc định
        </label>
        <Select
          id="profile-editor"
          value={values.defaultEditorId}
          loading={editors.isPending}
          onChange={(value) => set('defaultEditorId', value)}
          options={[{ value: '', label: 'Không đặt' }, ...editorOptions]}
        />
        <label htmlFor="profile-shell" className="dwp-set-label">
          Shell của terminal
        </label>
        <Input
          id="profile-shell"
          value={values.shell}
          placeholder="/bin/bash"
          onChange={(event) => set('shell', event.target.value)}
        />
        <Typography.Text type="secondary" className="dwp-set-hint">
          Editor hoặc shell không chạy được vẫn được ghi nhận; khi kích hoạt, portal báo công cụ nào
          không khả dụng và không tự thay bằng công cụ khác.
        </Typography.Text>
      </div>
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          role="alert"
          title={failure.title}
          description={failure.description}
        />
      ) : null}
    </Modal>
  );
}

/** Application profiles: create, edit, activate, delete. */
export function ProfilesTab() {
  const queryClient = useQueryClient();
  const { setPreference, setDensity } = useDwpTheme();
  const [editing, setEditing] = useState<AppProfileDto | 'new' | null>(null);
  const [activation, setActivation] = useState<ProfileActivationDto | null>(null);

  const profiles = useQuery({ queryKey: profileKeys.list, queryFn: listProfiles });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: profileKeys.all });

  const activate = useMutation({
    mutationFn: activateProfile,
    onSuccess: (result) => {
      setActivation(result);
      // What the server says it applied is mirrored locally; nothing else is touched.
      if (result.applied.includes('theme') && result.profile.settings.theme) {
        setPreference(result.profile.settings.theme);
      }
      if (result.applied.includes('density') && result.profile.settings.density) {
        setDensity(result.profile.settings.density);
      }
      if (result.applied.includes('language') && result.profile.settings.language) {
        setLanguagePreference(result.profile.settings.language);
      }
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: deleteProfile,
    onSuccess: () => {
      setActivation(null);
      refresh();
    },
    onError: refresh,
  });

  const items = profiles.data?.profiles ?? [];
  const view = activation ? describeActivation(activation) : null;
  const failure = activate.error ?? remove.error;

  return (
    <section className="dwp-exec-panel" aria-labelledby="profiles-heading">
      <div className="dwp-projects-toolbar">
        <Typography.Title level={2} id="profiles-heading" className="dwp-exec-heading">
          Profile ứng dụng
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setEditing('new')}
        >
          Tạo profile
        </Button>
      </div>

      {view && activation ? (
        <Alert
          type={view.needsAttention ? 'warning' : 'success'}
          showIcon
          role="status"
          title={`Đã kích hoạt profile “${activation.profile.name}”`}
          description={
            <div>
              <p className="dwp-set-line">
                Đã áp dụng:{' '}
                {view.applied.length > 0
                  ? view.applied.join(', ')
                  : 'không thiết lập nào cần áp dụng'}
                .
              </p>
              {view.unavailable.length > 0 ? (
                <>
                  <p className="dwp-set-line">
                    Công cụ không khả dụng (không được áp dụng và không bị thay thế):
                  </p>
                  <ul className="dwp-set-list" aria-label="Công cụ không khả dụng">
                    {view.unavailable.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          }
        />
      ) : null}
      {failure ? <InlineError {...describeProfileError(failure)} /> : null}

      {profiles.isPending ? (
        <LoadingState label="Đang tải profile" />
      ) : profiles.isError ? (
        <ErrorState
          title="Không tải được profile"
          description={profiles.error.message}
          onRetry={() => void profiles.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có profile nào"
          description="Profile gom chủ đề, mật độ, editor và shell mặc định thành một bộ để chuyển nhanh."
          action={
            <Button type="primary" onClick={() => setEditing('new')}>
              Tạo profile đầu tiên
            </Button>
          }
        />
      ) : (
        <ul className="dwp-exec-list" aria-label="Danh sách profile ứng dụng">
          {items.map((profile) => {
            const summary = summarizeProfile(profile.settings);
            return (
              <li
                key={profile.id}
                className="dwp-exec-row"
                data-profile-active={profile.isActive ? 'true' : 'false'}
              >
                <div className="dwp-exec-row-main">
                  <div className="dwp-exec-row-meta">
                    <strong>{profile.name}</strong>
                    {profile.isActive ? <Tag className="dwp-set-active-tag">Đang dùng</Tag> : null}
                  </div>
                  <span className="dwp-exec-row-meta">
                    {summary.length > 0 ? summary.join(' · ') : 'Chưa đặt thiết lập nào'} · sửa{' '}
                    {formatTimestamp(profile.updatedAt)}
                  </span>
                </div>
                <div className="dwp-set-actions">
                  <Button
                    size="small"
                    type={profile.isActive ? 'default' : 'primary'}
                    loading={activate.isPending && activate.variables === profile.id}
                    onClick={() => activate.mutate(profile.id)}
                    aria-label={`${profile.isActive ? 'Áp dụng lại' : 'Kích hoạt'} profile ${profile.name}`}
                  >
                    {profile.isActive ? 'Áp dụng lại' : 'Kích hoạt'}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => setEditing(profile)}
                    aria-label={`Sửa profile ${profile.name}`}
                  >
                    Sửa
                  </Button>
                  <Popconfirm
                    title={`Xóa profile “${profile.name}”?`}
                    description={
                      <span className="dwp-ws-confirm">
                        Chỉ xóa bộ thiết lập này; project, action và editor không bị ảnh hưởng.
                        {profile.isActive
                          ? ' Đây là profile đang dùng: ứng dụng quay về thiết lập mặc định.'
                          : ''}{' '}
                        Chỉ lấy lại được nếu bạn đã có bản sao lưu cấu hình chứa nó.
                      </span>
                    }
                    okText="Xóa profile"
                    okButtonProps={{ danger: true }}
                    cancelText="Hủy"
                    onConfirm={() => remove.mutate(profile.id)}
                  >
                    <Button
                      size="small"
                      danger
                      aria-label={`Xóa profile ${profile.name}`}
                      loading={remove.isPending && remove.variables === profile.id}
                    >
                      Xóa
                    </Button>
                  </Popconfirm>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <ProfileFormModal
          profile={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}
    </section>
  );
}
