import { useEffect, useMemo, useState } from 'react';
import { CheckOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Radio, Select, Typography, type TableColumnsType } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FirstErrorLocationDto, NotificationDto } from '@dwp/contracts';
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
  ListToolbar,
  ListView,
  LoadingState,
  useListView,
} from '../../design-system';
import { AppLink } from '../../shell/AppLink';
import { formatTimestamp } from '../environments/env-model';
import { useFirstErrorClick, useFirstErrors } from '../overview/useFirstErrors';
import { PreferencesPanel } from './PreferencesPanel';
import { SeverityTag } from './SeverityTag';
import {
  describeDelivery,
  describeNotificationError,
  emptyListText,
  filtersToParams,
  notificationTarget,
  severityLabels,
  SEVERITIES,
  type NotificationFilters,
} from './notifications-model';
import { useLastDelivery } from './useNotificationsLive';
import '../executions/executions.css';
import '../projects/projects.css';
import './notifications.css';

type ItemProps = {
  notification: NotificationDto;
  projectName: string | null;
  firstError: FirstErrorLocationDto | null | undefined;
  onRead: (id: string) => void;
};

function NotificationActions({ notification, firstError, onRead }: ItemProps) {
  const clickFor = useFirstErrorClick();
  const target = notificationTarget(notification, firstError);
  return (
    <div className="dwp-notif-actions">
      {target ? (
        <AppLink
          className="dwp-ov-link"
          to={target.to}
          {...(target.firstErrorFor ? { onClick: clickFor(target.firstErrorFor, firstError) } : {})}
          aria-label={`${target.label}: ${notification.title}`}
        >
          {target.label}
        </AppLink>
      ) : null}
      {notification.read ? null : (
        <Button
          size="small"
          icon={<CheckOutlined aria-hidden="true" />}
          onClick={() => onRead(notification.id)}
          aria-label={`Đánh dấu đã đọc: ${notification.title}`}
        >
          Đã đọc
        </Button>
      )}
    </div>
  );
}

function NotificationBody({
  notification,
  projectName,
}: {
  notification: NotificationDto;
  projectName: string | null;
}) {
  const delivery = describeDelivery(notification);
  return (
    <div className="dwp-exec-row-main">
      <div className="dwp-exec-row-meta">
        <SeverityTag severity={notification.severity} />
        {notification.read ? null : <span className="dwp-notif-unread-tag">Chưa đọc</span>}
        <strong className="dwp-notif-title">{notification.title}</strong>
      </div>
      {notification.body ? (
        <Typography.Text type="secondary" className="dwp-notif-body">
          {notification.body}
        </Typography.Text>
      ) : null}
      <span className="dwp-exec-row-meta">
        {projectName ? `${projectName} · ` : ''}
        {formatTimestamp(notification.createdAt)} · {delivery.label}
      </span>
      {delivery.note ? (
        <span className="dwp-notif-delivery-note" data-delivered="false">
          {delivery.note}
        </span>
      ) : null}
    </div>
  );
}

/** `/notifications`: list, filters, mark-as-read and the preferences. */
export function NotificationsScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  // Notifications page by cursor, so page and filters are remembered but not written to the URL.
  const list = useListView('notifications', { mode: 'list' }, { url: false });
  const filters: NotificationFilters = {
    read: list.filter('read') === 'unread' ? 'unread' : 'all',
    severity: (list.filter('severity') || 'all') as NotificationFilters['severity'],
    projectId: list.filter('projectId') || 'all',
  };
  const pageSize = list.state.pageSize;
  const page = list.state.page;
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
  const projectList = (projects.data?.data ?? []).map((project) => ({
    id: project.id,
    name: project.name,
  }));
  const nameOf = (id: string | null) =>
    id ? (projectList.find((project) => project.id === id)?.name ?? id) : null;

  const query = useQuery({
    queryKey: notificationKeys.list({ ...params, ...(cursor ? { cursor } : {}) }),
    queryFn: () => listNotifications({ ...params, ...(cursor ? { cursor } : {}) }),
    placeholderData: keepPreviousData,
    refetchInterval: connected ? false : 10_000,
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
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
      items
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

  const refreshFailed = query.isRefetchError;
  const retryList = () => void query.refetch();
  const empty = emptyListText(filters);
  const writeError = markRead.error ?? markAll.error;
  const itemProps = (notification: NotificationDto) => ({
    className: notification.read ? 'dwp-notif-item' : 'dwp-notif-item is-unread',
    'data-read': notification.read ? 'true' : 'false',
    'data-notification-id': notification.id,
  });
  const propsFor = (notification: NotificationDto): ItemProps => ({
    notification,
    projectName: nameOf(notification.projectId),
    firstError: notification.executionId ? firstErrors.get(notification.executionId) : null,
    onRead: (id) => markRead.mutate([id]),
  });
  const columns: TableColumnsType<NotificationDto> = [
    {
      title: 'Thông báo',
      key: 'body',
      render: (_value, notification) => (
        <NotificationBody
          notification={notification}
          projectName={nameOf(notification.projectId)}
        />
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 220,
      render: (_value, notification) => <NotificationActions {...propsFor(notification)} />,
    },
  ];

  return (
    <div className="dwp-projects-screen">
      <ListToolbar
        label="thông báo"
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
        onReset={list.reset}
        activeFilters={list.activeFilters}
        filters={
          <div role="group" aria-label="Bộ lọc thông báo" className="dwp-lv-filters">
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              value={filters.read}
              aria-label="Lọc theo trạng thái đọc"
              onChange={(event) => list.setFilter('read', event.target.value as string)}
              options={[
                { value: 'all', label: 'Tất cả' },
                { value: 'unread', label: `Chưa đọc${unread > 0 ? ` (${unread})` : ''}` },
              ]}
            />
            <Select<NotificationFilters['severity']>
              className="dwp-projects-select"
              value={filters.severity}
              aria-label="Lọc theo mức"
              onChange={(severity) => list.setFilter('severity', severity)}
              options={[
                { value: 'all', label: 'Mọi mức' },
                ...SEVERITIES.map((severity) => ({
                  value: severity,
                  label: severityLabels[severity],
                })),
              ]}
            />
            <Select<string>
              className="dwp-projects-select"
              value={filters.projectId}
              aria-label="Lọc theo project"
              showSearch={{ optionFilterProp: 'label' }}
              onChange={(projectId) => list.setFilter('projectId', projectId)}
              options={[
                { value: 'all', label: 'Mọi project' },
                ...projectList.map((project) => ({ value: project.id, label: project.name })),
              ]}
            />
          </div>
        }
        actions={
          <>
            <Button
              icon={<CheckOutlined aria-hidden="true" />}
              disabled={unread === 0}
              loading={markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              {filters.projectId === 'all'
                ? 'Đánh dấu tất cả đã đọc'
                : 'Đánh dấu đã đọc cho project này'}
            </Button>
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              loading={query.isFetching && !query.isPending}
              onClick={afterWrite}
            >
              Làm mới
            </Button>
          </>
        }
      />

      {writeError ? <InlineError {...describeNotificationError(writeError)} /> : null}

      <section className="dwp-exec-panel" aria-labelledby="notifications-heading">
        <Typography.Title level={2} id="notifications-heading" className="dwp-exec-heading">
          Thông báo
        </Typography.Title>
        {query.isPending ? (
          <LoadingState label="Đang tải thông báo" />
        ) : query.isError && !query.data ? (
          <ErrorState
            title="Không tải được thông báo"
            description={describeNotificationError(query.error).description}
            onRetry={() => void query.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState compact title={empty.title} description={empty.description} />
        ) : (
          <>
            <ListView
              items={items}
              getKey={(notification) => notification.id}
              mode={list.mode}
              size={list.state.size}
              label="Danh sách thông báo"
              rowClassName="dwp-exec-row"
              itemProps={itemProps}
              columns={columns}
              renderRow={(notification) => (
                <>
                  <NotificationBody
                    notification={notification}
                    projectName={nameOf(notification.projectId)}
                  />
                  <NotificationActions {...propsFor(notification)} />
                </>
              )}
            />
            {refreshFailed ? (
              <InlineError
                title="Không làm mới được danh sách"
                description="Đang hiện dữ liệu lần tải trước."
                onRetry={retryList}
              />
            ) : null}
          </>
        )}
        {!query.isPending && !(query.isError && !query.data) ? (
          <ListPagination
            label="thông báo"
            page={page}
            pageSize={pageSize}
            hasMore={nextCursor !== null}
            onPageChange={goToPage}
            onPageSizeChange={list.setPageSize}
          />
        ) : null}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="notif-prefs-heading">
        <Typography.Title level={2} id="notif-prefs-heading" className="dwp-exec-heading">
          Tùy chọn thông báo
        </Typography.Title>
        <PreferencesPanel projects={projectList} lastDelivery={lastDelivery} />
      </section>
    </div>
  );
}
