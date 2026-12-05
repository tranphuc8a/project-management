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
      label: t('settings.profiles.optionMissing', { id: values.defaultEditorId }),
    });
  }
  const set = <K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <Modal
      open
      title={
        profile
          ? t('settings.profiles.editTitle', { name: profile.name })
          : t('settings.profiles.createTitle')
      }
      onCancel={onClose}
      mask={{ closable: false }}
      okText={profile ? t('settings.profiles.save') : t('settings.profiles.create')}
      cancelText={t('settings.profiles.cancel')}
      confirmLoading={save.isPending}
      onOk={() => {
        setTouched(true);
        if (errors.name) return;
        save.mutate();
      }}
    >
      <div className="dwp-set-form">
        <label htmlFor="profile-name" className="dwp-set-label">
          {t('settings.profiles.name')}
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
          {t('settings.profiles.theme')}
        </label>
        <Select
          id="profile-theme"
          value={values.theme}
          onChange={(value) => set('theme', value)}
          options={[
            { value: '', label: t('settings.profile.unset') },
            { value: 'system', label: t('settings.profiles.themeSystem') },
            { value: 'light', label: t('settings.profiles.themeLight') },
            { value: 'dark', label: t('settings.profiles.themeDark') },
          ]}
        />
        <label htmlFor="profile-density" className="dwp-set-label">
          {t('settings.profiles.density')}
        </label>
        <Select
          id="profile-density"
          value={values.density}
          onChange={(value) => set('density', value)}
          options={[
            { value: '', label: t('settings.profile.unset') },
            { value: 'compact', label: t('settings.profiles.densityCompact') },
            { value: 'comfortable', label: t('settings.profiles.densityComfortable') },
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
          {t('settings.profiles.editor')}
        </label>
        <Select
          id="profile-editor"
          value={values.defaultEditorId}
          loading={editors.isPending}
          onChange={(value) => set('defaultEditorId', value)}
          options={[{ value: '', label: t('settings.profiles.editorNone') }, ...editorOptions]}
        />
        <label htmlFor="profile-shell" className="dwp-set-label">
          {t('settings.profiles.shell')}
        </label>
        <Input
          id="profile-shell"
          value={values.shell}
          placeholder={'/bin/bash'}
          onChange={(event) => set('shell', event.target.value)}
        />
        <Typography.Text type="secondary" className="dwp-set-hint">
          {t('settings.profiles.toolHint')}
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
  const { t } = useT();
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
          {t('settings.profiles.heading')}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setEditing('new')}
        >
          {t('settings.profiles.create')}
        </Button>
      </div>

      {view && activation ? (
        <Alert
          type={view.needsAttention ? 'warning' : 'success'}
          showIcon
          role="status"
          title={t('settings.profiles.activated', { name: activation.profile.name })}
          description={
            <div>
              <p className="dwp-set-line">
                {t('settings.profiles.applied', {
                  list:
                    view.applied.length > 0
                      ? view.applied.join(', ')
                      : t('settings.profiles.appliedNone'),
                })}
              </p>
              {view.unavailable.length > 0 ? (
                <>
                  <p className="dwp-set-line">{t('settings.profiles.unavailableIntro')}</p>
                  <ul className="dwp-set-list" aria-label={t('settings.profiles.unavailableAria')}>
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
        <LoadingState label={t('settings.profiles.loading')} />
      ) : profiles.isError ? (
        <ErrorState
          title={t('settings.profiles.loadFailed')}
          description={profiles.error.message}
          onRetry={() => void profiles.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title={t('settings.profiles.empty')}
          description={t('settings.profiles.emptyHint')}
          action={
            <Button type="primary" onClick={() => setEditing('new')}>
              {t('settings.profiles.createFirst')}
            </Button>
          }
        />
      ) : (
        <ul className="dwp-exec-list" aria-label={t('settings.profiles.listAria')}>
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
                    {profile.isActive ? (
                      <Tag className="dwp-set-active-tag">{t('settings.profiles.active')}</Tag>
                    ) : null}
                  </div>
                  <span className="dwp-exec-row-meta">
                    {t('settings.profiles.edited', {
                      summary:
                        summary.length > 0
                          ? summary.join(' · ')
                          : t('settings.profiles.nothingSet'),
                      time: formatTimestamp(profile.updatedAt),
                    })}
                  </span>
                </div>
                <div className="dwp-set-actions">
                  <Button
                    size="small"
                    type={profile.isActive ? 'default' : 'primary'}
                    loading={activate.isPending && activate.variables === profile.id}
                    onClick={() => activate.mutate(profile.id)}
                    aria-label={t(
                      profile.isActive
                        ? 'settings.profiles.reapplyAria'
                        : 'settings.profiles.activateAria',
                      { name: profile.name },
                    )}
                  >
                    {profile.isActive
                      ? t('settings.profiles.reapply')
                      : t('settings.profiles.activate')}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => setEditing(profile)}
                    aria-label={t('settings.profiles.editAria', { name: profile.name })}
                  >
                    {t('settings.profiles.edit')}
                  </Button>
                  <Popconfirm
                    title={t('settings.profiles.deleteTitle', { name: profile.name })}
                    description={
                      <span className="dwp-ws-confirm">
                        {t('settings.profiles.deleteBody')}
                        {profile.isActive ? t('settings.profiles.deleteActive') : ''}{' '}
                        {t('settings.profiles.deleteRecover')}
                      </span>
                    }
                    okText={t('settings.profiles.deleteOk')}
                    okButtonProps={{ danger: true }}
                    cancelText={t('settings.profiles.cancel')}
                    onConfirm={() => remove.mutate(profile.id)}
                  >
                    <Button
                      size="small"
                      danger
                      aria-label={t('settings.profiles.deleteAria', { name: profile.name })}
                      loading={remove.isPending && remove.variables === profile.id}
                    >
                      {t('settings.profiles.delete')}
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
