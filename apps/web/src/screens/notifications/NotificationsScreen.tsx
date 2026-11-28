import { useState } from 'react';
import { CheckOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Radio, Select, Typography } from 'antd';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FirstErrorLocationDto, NotificationDto, NotificationListDto } from '@dwp/contracts';
import {
  listNotifications,
  markNotificationsRead,
  notificationKeys,
} from '../../api/notifications';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { AppLink } from '../../shell/AppLink';
import { formatTimestamp } from '../environments/env-model';
import { useFirstErrorClick, useFirstErrors } from '../overview/useFirstErrors';
import { PreferencesPanel } from './PreferencesPanel';
import { SeverityTag } from './SeverityTag';
import {
  defaultFilters,
  describeDelivery,
  describeNotificationError,
  emptyListText,
  filtersToParams,
  isFiltered,
  notificationTarget,
  severityLabels,
  SEVERITIES,
  type NotificationFilters,
} from './notifications-model';
import { useLastDelivery } from './useNotificationsLive';
import '../executions/executions.css';
import '../projects/projects.css';
import './notifications.css';

function NotificationItem({
  notification,
  projectName,
  firstError,
  onRead,
}: {
  notification: NotificationDto;
  projectName: string | null;
  firstError: FirstErrorLocationDto | null | undefined;
  onRead: (id: string) => void;
}) {
  const clickFor = useFirstErrorClick();
  const delivery = describeDelivery(notification);
  const target = notificationTarget(notification, firstError);
  return (
    <li
      className={`dwp-exec-row dwp-notif-item${notification.read ? '' : ' is-unread'}`}
      data-read={notification.read ? 'true' : 'false'}
      data-notification-id={notification.id}
    >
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
      <div className="dwp-notif-actions">
        {target ? (
          <AppLink
            className="dwp-ov-link"
            to={target.to}
            {...(target.firstErrorFor
              ? { onClick: clickFor(target.firstErrorFor, firstError) }
              : {})}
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
    </li>
  );
}

/** `/notifications`: list, filters, mark-as-read and the preferences. */
export function NotificationsScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const [filters, setFilters] = useState<NotificationFilters>(defaultFilters);
  const params = filtersToParams(filters);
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

  const list = useInfiniteQuery({
    queryKey: notificationKeys.list(params),
    queryFn: ({ pageParam }): Promise<NotificationListDto> =>
      listNotifications({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: connected ? false : 10_000,
  });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const unread = list.data?.pages[0]?.unread ?? 0;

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

  const refreshFailed = list.isRefetchError;
  const retryList = () => void list.refetch();
  const empty = emptyListText(filters);
  const writeError = markRead.error ?? markAll.error;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar" role="group" aria-label="Bộ lọc thông báo">
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          value={filters.read}
          aria-label="Lọc theo trạng thái đọc"
          onChange={(event) =>
            setFilters({ ...filters, read: event.target.value as NotificationFilters['read'] })
          }
          options={[
            { value: 'all', label: 'Tất cả' },
            { value: 'unread', label: `Chưa đọc${unread > 0 ? ` (${unread})` : ''}` },
          ]}
        />
        <Select<NotificationFilters['severity']>
          className="dwp-projects-select"
          value={filters.severity}
          aria-label="Lọc theo mức"
          onChange={(severity) => setFilters({ ...filters, severity })}
          options={[
            { value: 'all', label: 'Mọi mức' },
            ...SEVERITIES.map((severity) => ({ value: severity, label: severityLabels[severity] })),
          ]}
        />
        <Select<string>
          className="dwp-projects-select"
          value={filters.projectId}
          aria-label="Lọc theo project"
          showSearch={{ optionFilterProp: 'label' }}
          onChange={(projectId) => setFilters({ ...filters, projectId })}
          options={[
            { value: 'all', label: 'Mọi project' },
            ...projectList.map((project) => ({ value: project.id, label: project.name })),
          ]}
        />
        {isFiltered(filters) ? (
          <Button onClick={() => setFilters(defaultFilters)}>Bỏ lọc</Button>
        ) : null}
        <span className="dwp-projects-toolbar-spacer" />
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
          loading={list.isFetching && !list.isPending}
          onClick={afterWrite}
        >
          Làm mới
        </Button>
      </div>

      {writeError ? <InlineError {...describeNotificationError(writeError)} /> : null}

      <section className="dwp-exec-panel" aria-labelledby="notifications-heading">
        <Typography.Title level={2} id="notifications-heading" className="dwp-exec-heading">
          Thông báo
        </Typography.Title>
        {list.isPending ? (
          <LoadingState label="Đang tải thông báo" />
        ) : list.isError ? (
          <ErrorState
            title="Không tải được thông báo"
            description={describeNotificationError(list.error).description}
            onRetry={() => void list.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState compact title={empty.title} description={empty.description} />
        ) : (
          <>
            <ul className="dwp-exec-list" aria-label="Danh sách thông báo">
              {items.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  projectName={nameOf(notification.projectId)}
                  firstError={
                    notification.executionId ? firstErrors.get(notification.executionId) : null
                  }
                  onRead={(id) => markRead.mutate([id])}
                />
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Tải thêm thông báo
              </Button>
            ) : null}
            {refreshFailed ? (
              <InlineError
                title="Không làm mới được danh sách"
                description="Đang hiện dữ liệu lần tải trước."
                onRetry={retryList}
              />
            ) : null}
          </>
        )}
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
