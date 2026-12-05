import { useState } from 'react';
import { Alert, Button, Select, Switch, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BrowserPermissionDto,
  EventSeverityDto,
  NotificationPreferenceDto,
  NotificationPreferenceUpdateRequest,
} from '@dwp/contracts';
import {
  deleteProjectPreference,
  getNotificationPreferences,
  getProjectPreference,
  notificationKeys,
  updateGlobalPreference,
  updateProjectPreference,
} from '../../api/notifications';
import { InlineError, LoadingState, ErrorState } from '../../design-system';
import { useT } from '../../i18n';
import { currentBrowserPermission, requestBrowserPermission } from './browser-notify';
import {
  describeNotificationError,
  describePermission,
  describePreferenceSource,
  severityLabels,
  SEVERITIES,
} from './notifications-model';
import type { LastDelivery } from './useNotificationsLive';

type ControlsProps = {
  /** Used in accessible names so global and project controls stay distinguishable. */
  scope: string;
  preference: NotificationPreferenceDto;
  saving: boolean;
  permission: BrowserPermissionDto;
  onChange: (update: NotificationPreferenceUpdateRequest) => void;
  onBrowserToggle: (next: boolean) => void;
};

function PreferenceControls({
  scope,
  preference,
  saving,
  permission,
  onChange,
  onBrowserToggle,
}: ControlsProps) {
  const { t } = useT();
  const state = describePermission(permission);
  return (
    <div className="dwp-notif-prefs">
      <div className="dwp-notif-pref-row">
        <Switch
          checked={preference.enabled}
          disabled={saving}
          aria-label={t('notifPrefs.enableAria', { scope })}
          onChange={(enabled) => onChange({ enabled })}
        />
        <span>{t('notifPrefs.enable')}</span>
      </div>
      <div className="dwp-notif-pref-row">
        <label className="dwp-notif-pref-label" htmlFor={`min-severity-${scope}`}>
          {t('notifPrefs.minSeverity')}
        </label>
        <Select<EventSeverityDto>
          id={`min-severity-${scope}`}
          className="dwp-notif-select"
          value={preference.minSeverity}
          disabled={saving || !preference.enabled}
          aria-label={t('notifPrefs.minSeverityAria', { scope })}
          options={[...SEVERITIES].reverse().map((severity) => ({
            value: severity,
            label: t('notifPrefs.minOption', { severity: severityLabels[severity].toLowerCase() }),
          }))}
          onChange={(minSeverity) => onChange({ minSeverity })}
        />
      </div>
      <div className="dwp-notif-pref-row">
        <Switch
          checked={preference.browser}
          disabled={saving || !preference.enabled}
          aria-label={t('notifPrefs.browserAria', { scope })}
          onChange={onBrowserToggle}
        />
        <span>{t('notifPrefs.browser')}</span>
      </div>
      {preference.browser ? (
        <Alert
          className="dwp-notif-permission"
          type={
            state.tone === 'success' ? 'success' : state.tone === 'warning' ? 'warning' : 'info'
          }
          showIcon
          role="status"
          title={state.text}
          data-permission={permission}
        />
      ) : (
        <Typography.Text type="secondary" className="dwp-notif-hint">
          {t('notifPrefs.browserHint')}
        </Typography.Text>
      )}
      <Typography.Text type="secondary" className="dwp-notif-hint">
        {describePreferenceSource(preference)}
      </Typography.Text>
    </div>
  );
}

/** Global and per-project notification preferences, with the opt-in browser delivery. */
export function PreferencesPanel({
  projects,
  lastDelivery,
}: {
  projects: ReadonlyArray<{ id: string; name: string }>;
  lastDelivery: LastDelivery | null;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [permission, setPermission] = useState<BrowserPermissionDto>(() =>
    currentBrowserPermission(),
  );
  const [projectId, setProjectId] = useState<string | null>(null);

  const preferences = useQuery({
    queryKey: notificationKeys.preferences,
    queryFn: getNotificationPreferences,
  });
  const projectPreference = useQuery({
    queryKey: notificationKeys.projectPreference(projectId ?? ''),
    queryFn: () => getProjectPreference(projectId as string),
    enabled: projectId !== null,
  });

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: notificationKeys.preferences });

  const saveGlobal = useMutation({
    mutationFn: updateGlobalPreference,
    onSuccess: refresh,
  });
  const saveProject = useMutation({
    mutationFn: (update: NotificationPreferenceUpdateRequest) =>
      updateProjectPreference(projectId as string, update),
    onSuccess: refresh,
  });
  const clearProject = useMutation({
    mutationFn: () => deleteProjectPreference(projectId as string),
    onSuccess: refresh,
  });

  /** Called from the switch's click: the permission prompt needs that user gesture. */
  const toggleBrowser =
    (save: (update: NotificationPreferenceUpdateRequest) => void) => (next: boolean) => {
      if (!next) {
        save({ browser: false });
        return;
      }
      void requestBrowserPermission().then((result) => {
        setPermission(result);
        save({ browser: true });
      });
    };

  if (preferences.isPending) return <LoadingState label={t('notifPrefs.loading')} />;
  if (preferences.isError) {
    return (
      <ErrorState
        title={t('notifPrefs.loadFailed')}
        description={describeNotificationError(preferences.error).description}
        onRetry={() => void preferences.refetch()}
      />
    );
  }
  const { global, overrides } = preferences.data;
  const nameOf = (id: string) => projects.find((project) => project.id === id)?.name ?? id;
  const failure = saveGlobal.error ?? saveProject.error ?? clearProject.error;

  return (
    <div className="dwp-notif-prefs-wrap">
      {failure ? <InlineError {...describeNotificationError(failure)} /> : null}
      {lastDelivery && !lastDelivery.shown && lastDelivery.decision.message ? (
        <Alert
          type="warning"
          showIcon
          role="status"
          title={t('notifPrefs.lastNotSent')}
          description={lastDelivery.decision.message}
        />
      ) : null}

      <section aria-labelledby="pref-global-heading" className="dwp-notif-pref-block">
        <Typography.Title level={3} id="pref-global-heading" className="dwp-exec-heading">
          {t('notifPrefs.globalHeading')}
        </Typography.Title>
        <PreferenceControls
          scope={t('notifPrefs.scopeGlobal')}
          preference={global}
          saving={saveGlobal.isPending}
          permission={permission}
          onChange={(update) => saveGlobal.mutate(update)}
          onBrowserToggle={toggleBrowser((update) => saveGlobal.mutate(update))}
        />
      </section>

      <section aria-labelledby="pref-project-heading" className="dwp-notif-pref-block">
        <Typography.Title level={3} id="pref-project-heading" className="dwp-exec-heading">
          {t('notifPrefs.projectHeading')}
        </Typography.Title>
        {overrides.length > 0 ? (
          <ul className="dwp-exec-list" aria-label={t('notifPrefs.overridesAria')}>
            {overrides.map((override) => (
              <li key={override.projectId ?? 'global'} className="dwp-exec-row">
                <div className="dwp-exec-row-main">
                  <strong>{nameOf(override.projectId ?? '')}</strong>
                  <span className="dwp-exec-row-meta">
                    {t('notifPrefs.overrideSummary', {
                      enabled: override.enabled ? t('notifPrefs.on') : t('notifPrefs.off'),
                      severity: severityLabels[override.minSeverity].toLowerCase(),
                      browser: override.browser
                        ? t('notifPrefs.browserOn')
                        : t('notifPrefs.browserOff'),
                    })}
                  </span>
                </div>
                <Button
                  size="small"
                  onClick={() => override.projectId && setProjectId(override.projectId)}
                  aria-label={t('notifPrefs.editAria', { name: nameOf(override.projectId ?? '') })}
                >
                  {t('notifPrefs.edit')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Typography.Text type="secondary">{t('notifPrefs.noOverrides')}</Typography.Text>
        )}
        <div className="dwp-notif-pref-row">
          <label className="dwp-notif-pref-label" htmlFor="pref-project-select">
            {t('notifPrefs.projectLabel')}
          </label>
          <Select
            id="pref-project-select"
            className="dwp-notif-select"
            showSearch={{ optionFilterProp: 'label' }}
            allowClear
            placeholder={t('notifPrefs.projectPlaceholder')}
            value={projectId}
            options={projects.map((project) => ({ value: project.id, label: project.name }))}
            onChange={(value) => setProjectId(value ?? null)}
            aria-label={t('notifPrefs.projectSelectAria')}
          />
        </div>
        {projectId !== null ? (
          projectPreference.isPending ? (
            <LoadingState label={t('notifPrefs.projectLoading')} />
          ) : projectPreference.isError ? (
            <InlineError
              {...describeNotificationError(projectPreference.error)}
              onRetry={() => void projectPreference.refetch()}
            />
          ) : (
            <>
              <PreferenceControls
                scope={nameOf(projectId)}
                preference={projectPreference.data}
                saving={saveProject.isPending}
                permission={permission}
                onChange={(update) => saveProject.mutate(update)}
                onBrowserToggle={toggleBrowser((update) => saveProject.mutate(update))}
              />
              {projectPreference.data.source === 'project' ? (
                <Button
                  loading={clearProject.isPending}
                  onClick={() => clearProject.mutate()}
                  aria-describedby="clear-override-note"
                >
                  {t('notifPrefs.clear')}
                </Button>
              ) : null}
              <Typography.Text type="secondary" id="clear-override-note" className="dwp-notif-hint">
                {t('notifPrefs.clearNote')}
              </Typography.Text>
            </>
          )
        ) : null}
      </section>
    </div>
  );
}
