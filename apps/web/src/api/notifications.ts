import type {
  ApiDataResponse,
  BrowserPermissionDto,
  EventListDto,
  EventSeverityDto,
  MarkEventsReadRequest,
  NotificationDto,
  NotificationListDto,
  NotificationPreferenceDto,
  NotificationPreferenceUpdateRequest,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/18-monitoring-files-backup-contract.md (Events & Notifications).

export type NotificationListParams = {
  severity?: EventSeverityDto;
  minSeverity?: EventSeverityDto;
  type?: string;
  projectId?: string;
  executionId?: string;
  workspaceId?: string;
  unreadOnly?: boolean;
  limit?: number;
  cursor?: string;
};

export type NotificationPreferences = {
  global: NotificationPreferenceDto;
  overrides: NotificationPreferenceDto[];
};

export const notificationKeys = {
  all: ['notifications'] as const,
  lists: ['notifications', 'list'] as const,
  list: (params: NotificationListParams) => ['notifications', 'list', params] as const,
  events: (params: NotificationListParams) => ['notifications', 'events', params] as const,
  unread: (projectId?: string) => ['notifications', 'unread', projectId ?? null] as const,
  browserConfig: (projectId?: string) =>
    ['notifications', 'browser-config', projectId ?? null] as const,
  preferences: ['notifications', 'preferences'] as const,
  projectPreference: (projectId: string) =>
    ['notifications', 'preferences', 'project', projectId] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const seg = encodeURIComponent;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

/** Query string of the list endpoints; booleans travel as `true`/`false`. */
export function listQuery(params: NotificationListParams): string {
  return toQueryString({
    severity: params.severity,
    minSeverity: params.minSeverity,
    type: params.type,
    projectId: params.projectId,
    executionId: params.executionId,
    workspaceId: params.workspaceId,
    unreadOnly: params.unreadOnly === undefined ? undefined : String(params.unreadOnly),
    limit: params.limit,
    cursor: params.cursor,
  });
}

export const listNotifications = (params: NotificationListParams = {}) =>
  unwrap(apiRequest<ApiDataResponse<NotificationListDto>>(`/notifications${listQuery(params)}`));

/** Every event, including those whose notification was switched off (`notified:false`). */
export const listEvents = (params: NotificationListParams = {}) =>
  unwrap(apiRequest<ApiDataResponse<EventListDto>>(`/events${listQuery(params)}`));

export const getUnreadCount = (projectId?: string) =>
  unwrap(
    apiRequest<ApiDataResponse<{ unread: number }>>(
      `/notifications/unread-count${toQueryString({ projectId })}`,
    ),
  );

export const markNotificationsRead = (request: MarkEventsReadRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<{ changed: number; unread: number }>>(
      '/notifications/read',
      json('POST', request),
    ),
  );

export const getBrowserConfig = (projectId?: string) =>
  unwrap(
    apiRequest<ApiDataResponse<{ requested: boolean; preference: NotificationPreferenceDto }>>(
      `/notifications/browser-config${toQueryString({ projectId })}`,
    ),
  );

/** Reports what the browser did; `deliveredVia:'browser'` only follows `granted` + `shown`. */
export const reportBrowserDelivery = (
  id: string,
  report: { permission: BrowserPermissionDto; shown?: boolean },
) =>
  unwrap(
    apiRequest<ApiDataResponse<NotificationDto>>(
      `/notifications/${seg(id)}/browser-delivery`,
      json('POST', report),
    ),
  );

export const getNotificationPreferences = () =>
  unwrap(apiRequest<ApiDataResponse<NotificationPreferences>>('/notification-preferences'));

export const updateGlobalPreference = (request: NotificationPreferenceUpdateRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<NotificationPreferenceDto>>(
      '/notification-preferences',
      json('PUT', request),
    ),
  );

export const getProjectPreference = (projectId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<NotificationPreferenceDto>>(
      `/notification-preferences/${seg(projectId)}`,
    ),
  );

export const updateProjectPreference = (
  projectId: string,
  request: NotificationPreferenceUpdateRequest,
) =>
  unwrap(
    apiRequest<ApiDataResponse<NotificationPreferenceDto>>(
      `/notification-preferences/${seg(projectId)}`,
      json('PUT', request),
    ),
  );

/** Removes the project's own override; the effective preference falls back to the global one. */
export const deleteProjectPreference = (projectId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<NotificationPreferenceDto>>(
      `/notification-preferences/${seg(projectId)}`,
      json('DELETE'),
    ),
  );
