import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Radio, Select, Typography } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationDto } from '@dwp/contracts';
import {
  listNotifications,
  markNotificationsRead,
  notificationKeys,
} from '../../api/notifications';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus } from '../../api/useRealtime';
import {
  EmptyState,
  ErrorState,
  InlineError,
  ListPagination,
  ListRegion,
  ListTools,
  ListView,
  LoadingState,
  PageActions,
  PageSummary,
  PageTray,
  useListColumns,
  useListView,
  usePageKind,
  type FilterChip,
} from '../../design-system';
import { useT } from '../../i18n';
import { useFirstErrors } from '../overview/useFirstErrors';
import { useNotificationFields } from './notification-fields';
import { PreferencesPanel } from './PreferencesPanel';
import {
  describeNotificationError,
  emptyListText,
  filtersToParams,
  matchesNotificationQuery,
  severityLabels,
  SEVERITIES,
  type NotificationFilters,
} from './notifications-model';
import { useLastDelivery } from './useNotificationsLive';
import '../executions/executions.css';
import './notifications.css';

/** `/notifications`: list, filters, mark-as-read and the preferences. */
export function NotificationsScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  // Notifications page by cursor, so page and filters are remembered but not written to the URL.
  const list = useListView('notifications', { mode: 'detail' }, { url: false });
  const filters: NotificationFilters = {
    read: list.filter('read') === 'unread' ? 'unread' : 'all',
    severity: (list.filter('severity') || 'all') as NotificationFilters['severity'],
    projectId: list.filter('projectId') || 'all',
  };
  const pageSize = list.state.pageSize;
  const page = list.state.page;
  const search = list.state.search;
  const params = filtersToParams(filters, pageSize);
  const filterKey = JSON.stringify(params);
  // cursors[n] opens page n + 2; page 1 needs none.
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => setCursors([]), [filterKey]);
  const cursor = page >= 2 ? cursors[page - 2] : undefined;
  const lastDelivery = useLastDelivery();

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true }),
    queryFn: () => listProjects({ includeArchived: true }),
    retry: false,
  });
  const projectList = useMemo(
    () => (projects.data?.data ?? []).map((project) => ({ id: project.id, name: project.name })),
    [projects.data],
  );
  const nameOf = useCallback(
    (id: string | null) =>
      id ? (projectList.find((project) => project.id === id)?.name ?? id) : null,
    [projectList],
  );

  const query = useQuery({
    queryKey: notificationKeys.list({ ...params, ...(cursor ? { cursor } : {}) }),
    queryFn: () => listNotifications({ ...params, ...(cursor ? { cursor } : {}) }),
    placeholderData: keepPreviousData,
    refetchInterval: connected ? false : 10_000,
  });
  const loaded = query.data?.items;
  const items = useMemo(
    () => (loaded ?? []).filter((item) => matchesNotificationQuery(item, search, nameOf)),
    [loaded, search, nameOf],
  );
  const nextCursor = query.data?.nextCursor ?? null;
  const unread = query.data?.unread ?? 0;

  // A page past the ones this session has walked (e.g. after filters changed) restarts at page 1.
  useEffect(() => {
    if (page >= 2 && cursors[page - 2] === undefined) list.setPage(1);
  }, [page, cursors, list]);
  const goToPage = (next: number) => {
    if (next > page && nextCursor) {
      setCursors((current) => {
        const copy = [...current];
        copy[page - 1] = nextCursor;
        return copy;
      });
    }
    list.setPage(next);
  };

  const failureIds = [
    ...new Set(
      (loaded ?? [])
        .filter((item) => item.executionId && /^execution\.(failed|timed_out)$/.test(item.type))
        .map((item) => item.executionId as string),
    ),
  ].slice(0, 12);
  const firstErrors = useFirstErrors(failureIds);

  const afterWrite = () => {
    void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
  };
  const markRead = useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead({ ids }),
    onSuccess: afterWrite,
  });
  const markAll = useMutation({
    mutationFn: () =>
      markNotificationsRead({
        all: true,
        ...(filters.projectId !== 'all' ? { projectId: filters.projectId } : {}),
      }),
    onSuccess: afterWrite,
  });
  const { mutate: mutateRead } = markRead;
  const onRead = useCallback((id: string) => mutateRead([id]), [mutateRead]);
  const firstErrorOf = (notification: NotificationDto) =>
    notification.executionId ? firstErrors.get(notification.executionId) : null;

  const fields = useNotificationFields({ projectName: nameOf, firstErrorOf, onRead });
  const columns = useListColumns('notifications', fields, list.state.size);

  const refreshFailed = query.isRefetchError;
  const empty = emptyListText(filters);
  const writeError = markRead.error ?? markAll.error;
  const itemProps = (notification: NotificationDto) => ({
    className: notification.read ? 'dwp-notif-item' : 'dwp-notif-item is-unread',
    'data-read': notification.read ? 'true' : 'false',
    'data-notification-id': notification.id,
  });

  const filterCount =
    (filters.read === 'unread' ? 1 : 0) +
    (filters.severity !== 'all' ? 1 : 0) +
    (filters.projectId !== 'all' ? 1 : 0);
  const activeFilters = filterCount + (search.trim() === '' ? 0 : 1);
  const clearFilters = () => {
    list.setSearch('');
    list.setFilters({ read: null, severity: null, projectId: null });
  };
  const chips: FilterChip[] = [];
  if (filters.read === 'unread') {
    chips.push({
      id: 'read',
      label: t('notifications.chip.unread'),
      onRemove: () => list.setFilter('read', null),
    });
  }
  if (filters.severity !== 'all') {
    chips.push({
      id: 'severity',
      label: t('notifications.chip.severity', { value: severityLabels[filters.severity] }),
      onRemove: () => list.setFilter('severity', null),
    });
  }
  if (filters.projectId !== 'all') {
    chips.push({
      id: 'project',
      label: t('notifications.chip.project', { value: nameOf(filters.projectId) ?? '' }),
      onRemove: () => list.setFilter('projectId', null),
    });
  }
  const field = (label: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{label}</span>
      {control}
    </div>
  );

  const failedHard = query.isError && !query.data;
  const showTools = !query.isPending && !failedHard;
  let body: ReactNode;
  if (query.isPending) {
    body = <LoadingState label={t('notifications.loading')} />;
  } else if (failedHard) {
    body = (
      <ErrorState
        title={t('notifications.error')}
        description={describeNotificationError(query.error).description}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (items.length === 0) {
    body =
      search.trim() !== '' && (loaded?.length ?? 0) > 0 ? (
        <EmptyState
          compact
          title={t('notifications.searchEmpty')}
          description={t('notifications.searchEmptyHint')}
          action={
            <Button onClick={() => list.setSearch('')}>{t('notifications.clearSearch')}</Button>
          }
        />
      ) : (
        <EmptyState compact title={empty.title} description={empty.description} />
      );
  } else {
    body = (
      <>
        <ListView
          items={items}
          getKey={(notification) => notification.id}
          mode={list.mode}
          size={list.state.size}
          label={t('notifications.list')}
          fields={columns}
          virtualize={false}
          itemProps={itemProps}
        />
        {refreshFailed ? (
          <InlineError
            title={t('notifications.refreshFailed')}
            description={t('notifications.refreshFailedHint')}
            onRetry={() => void query.refetch()}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <PageActions>
        <Button
          icon={<CheckOutlined aria-hidden="true" />}
          disabled={unread === 0}
          loading={markAll.isPending}
          onClick={() => markAll.mutate()}
        >
          {filters.projectId === 'all'
            ? t('notifications.markAll')
            : t('notifications.markAllProject')}
        </Button>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={query.isFetching && !query.isPending}
          onClick={afterWrite}
        >
          {t('notifications.refresh')}
        </Button>
      </PageActions>
      {showTools && loaded ? (
        <PageSummary>
          <span role="status">{t('notifications.summary', { n: loaded.length, unread })}</span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray
          label={t('notifications.tray.label')}
          count={activeFilters}
          stateKey="notifications"
        >
          <ListTools
            label={t('notifications.toolsLabel')}
            search={{
              value: search,
              onChange: list.setSearch,
              label: t('notifications.search.label'),
              placeholder: t('notifications.search.placeholder'),
            }}
            onReset={clearFilters}
            activeFilters={activeFilters}
            filterCount={filterCount}
            chips={chips}
            mode={list.state.mode}
            effectiveMode={list.mode}
            onModeChange={list.setMode}
            size={list.state.size}
            onSizeChange={list.setSize}
            columns={columns}
            onResetDisplay={() => {
              list.setSize(list.defaults.size);
              columns.reset();
            }}
            filters={
              <div role="group" aria-label={t('notifications.filters.group')}>
                {field(
                  t('notifications.filter.severity'),
                  <Select<NotificationFilters['severity']>
                    value={filters.severity}
                    aria-label={t('notifications.filter.severityAria')}
                    onChange={(severity) => list.setFilter('severity', severity)}
                    options={[
                      { value: 'all', label: t('notifications.filter.anySeverity') },
                      ...SEVERITIES.map((severity) => ({
                        value: severity,
                        label: severityLabels[severity],
                      })),
                    ]}
                  />,
                )}
                {field(
                  t('notifications.filter.project'),
                  <Select<string>
                    value={filters.projectId}
                    aria-label={t('notifications.filter.projectAria')}
                    showSearch={{ optionFilterProp: 'label' }}
                    onChange={(projectId) => list.setFilter('projectId', projectId)}
                    options={[
                      { value: 'all', label: t('notifications.filter.anyProject') },
                      ...projectList.map((project) => ({ value: project.id, label: project.name })),
                    ]}
                  />,
                )}
                {field(
                  t('notifications.filter.read'),
                  <Radio.Group
                    optionType="button"
                    buttonStyle="solid"
                    value={filters.read}
                    aria-label={t('notifications.filter.readAria')}
                    onChange={(event) => list.setFilter('read', event.target.value as string)}
                    options={[
                      { value: 'all', label: t('notifications.filter.all') },
                      {
                        value: 'unread',
                        label:
                          unread > 0
                            ? t('notifications.filter.unreadCount', { n: unread })
                            : t('notifications.filter.unread'),
                      },
                    ]}
                  />,
                )}
              </div>
            }
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools ? (
            <ListPagination
              label={t('notifications.pager')}
              page={page}
              pageSize={pageSize}
              hasMore={nextCursor !== null}
              onPageChange={goToPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad dwp-notif-stack">
          {writeError ? <InlineError {...describeNotificationError(writeError)} /> : null}
          <section className="dwp-notif-section" aria-labelledby="notifications-heading">
            <Typography.Title level={2} id="notifications-heading" className="dwp-exec-heading">
              {t('notifications.title')}
            </Typography.Title>
            {body}
          </section>
          <section className="dwp-notif-section" aria-labelledby="notif-prefs-heading">
            <Typography.Title level={2} id="notif-prefs-heading" className="dwp-exec-heading">
              {t('notifications.prefs.title')}
            </Typography.Title>
            <PreferencesPanel projects={projectList} lastDelivery={lastDelivery} />
          </section>
        </div>
      </ListRegion>
    </>
  );
}
