import type {
  BrowserPermissionDto,
  EventSeverityDto,
  NotificationDto,
  NotificationPreferenceDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import type { NotificationListParams } from '../../api/notifications';
import { executionErrorPath } from '../executions/output-focus';

// Pure logic of the notification centre (docs/18): list filters, what a desktop notification
// attempt means (never claim something was sent when it was not), links and error wording.

export const severityLabels: Record<EventSeverityDto, string> = {
  error: 'Lỗi',
  warning: 'Cảnh báo',
  info: 'Thông tin',
};

export const SEVERITIES: readonly EventSeverityDto[] = ['error', 'warning', 'info'];

const severityRank: Record<EventSeverityDto, number> = { info: 0, warning: 1, error: 2 };

/** True when `severity` is at least as serious as `minimum`. */
export function meetsMinSeverity(severity: EventSeverityDto, minimum: EventSeverityDto): boolean {
  return severityRank[severity] >= severityRank[minimum];
}

// --- Filters --------------------------------------------------------------------------------

export type NotificationFilters = {
  severity: EventSeverityDto | 'all';
  read: 'all' | 'unread';
  projectId: string | 'all';
};

export const defaultFilters: NotificationFilters = {
  severity: 'all',
  read: 'all',
  projectId: 'all',
};

export function isFiltered(filters: NotificationFilters): boolean {
  return filters.severity !== 'all' || filters.read !== 'all' || filters.projectId !== 'all';
}

export function filtersToParams(filters: NotificationFilters, limit = 30): NotificationListParams {
  return {
    limit,
    ...(filters.severity !== 'all' ? { severity: filters.severity } : {}),
    ...(filters.read === 'unread' ? { unreadOnly: true } : {}),
    ...(filters.projectId !== 'all' ? { projectId: filters.projectId } : {}),
  };
}

/** Text for the empty list: tells "nothing yet" apart from "the filters hide everything". */
export function emptyListText(filters: NotificationFilters): {
  title: string;
  description: string;
} {
  if (isFiltered(filters)) {
    return {
      title: 'Không có thông báo khớp bộ lọc',
      description: 'Thử bỏ bớt bộ lọc để xem thêm thông báo.',
    };
  }
  return {
    title: 'Chưa có thông báo nào',
    description:
      'Thông báo xuất hiện khi execution lỗi, process mất theo dõi, cổng xung đột hoặc workspace chạy không trọn vẹn.',
  };
}

/** Search inside the loaded page: title, body, project name and type; every word must match. */
export function matchesNotificationQuery(
  notification: NotificationDto,
  query: string,
  projectName: (id: string | null) => string | null,
): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    notification.title,
    notification.body,
    projectName(notification.projectId) ?? '',
    notification.type,
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// --- Browser (desktop) delivery -------------------------------------------------------------

export const BROWSER_DENIED_MESSAGE =
  'Chưa gửi thông báo trình duyệt vì quyền bị từ chối. Thông báo vẫn hiện trong ứng dụng.';
export const BROWSER_DEFAULT_MESSAGE =
  'Chưa gửi thông báo trình duyệt vì trình duyệt chưa được cấp quyền. Thông báo vẫn hiện trong ứng dụng.';
export const BROWSER_UNSUPPORTED_MESSAGE =
  'Chưa gửi thông báo trình duyệt vì trình duyệt này không hỗ trợ thông báo. Thông báo vẫn hiện trong ứng dụng.';
export const BROWSER_FAILED_MESSAGE =
  'Chưa gửi thông báo trình duyệt vì trình duyệt không hiển thị được. Thông báo vẫn hiện trong ứng dụng.';

export type BrowserDecision =
  /** The user did not opt in: nothing to attempt and nothing to report. */
  | { action: 'none'; permission: BrowserPermissionDto; message: null }
  /** Permission is granted: show it, then report whether it was really shown. */
  | { action: 'show'; permission: 'granted'; message: null }
  /** Opted in but the browser will not show it: report the permission, claim nothing sent. */
  | { action: 'skip'; permission: Exclude<BrowserPermissionDto, 'granted'>; message: string };

/** Decides what to do with a notification of an opted-in user, from the browser's permission. */
export function decideBrowserDelivery(
  requested: boolean,
  permission: BrowserPermissionDto,
): BrowserDecision {
  if (!requested) return { action: 'none', permission, message: null };
  switch (permission) {
    case 'granted':
      return { action: 'show', permission, message: null };
    case 'denied':
      return { action: 'skip', permission, message: BROWSER_DENIED_MESSAGE };
    case 'unsupported':
      return { action: 'skip', permission, message: BROWSER_UNSUPPORTED_MESSAGE };
    default:
      return { action: 'skip', permission: 'default', message: BROWSER_DEFAULT_MESSAGE };
  }
}

/** Message for the permission the browser currently reports (shown next to the opt-in switch). */
export function describePermission(permission: BrowserPermissionDto): {
  tone: 'success' | 'warning' | 'info';
  text: string;
} {
  switch (permission) {
    case 'granted':
      return { tone: 'success', text: 'Trình duyệt đã cấp quyền hiện thông báo cho trang này.' };
    case 'denied':
      return {
        tone: 'warning',
        text: `${BROWSER_DENIED_MESSAGE} Cấp lại quyền trong cài đặt trang của trình duyệt nếu muốn dùng.`,
      };
    case 'unsupported':
      return { tone: 'warning', text: BROWSER_UNSUPPORTED_MESSAGE };
    default:
      return {
        tone: 'info',
        text: 'Trình duyệt chưa được hỏi quyền. Bật thông báo trình duyệt để trình duyệt hỏi bạn.',
      };
  }
}

export type DeliveryView = { delivered: boolean; label: string; note: string | null };

/**
 * Where a notification was actually shown. `delivered` is true only when the server recorded that
 * the client confirmed the browser showed it; an opt-in that did not result in one explains why.
 */
export function describeDelivery(notification: NotificationDto): DeliveryView {
  if (notification.deliveredVia === 'browser' && notification.browserDelivery.delivered) {
    return { delivered: true, label: 'Đã hiện qua trình duyệt', note: null };
  }
  const label = 'Chỉ trong ứng dụng';
  const delivery = notification.browserDelivery;
  if (!delivery.requested) return { delivered: false, label, note: null };
  switch (delivery.permission) {
    case 'denied':
      return { delivered: false, label, note: BROWSER_DENIED_MESSAGE };
    case 'unsupported':
      return { delivered: false, label, note: BROWSER_UNSUPPORTED_MESSAGE };
    case 'default':
      return { delivered: false, label, note: BROWSER_DEFAULT_MESSAGE };
    case 'granted':
      return { delivered: false, label, note: BROWSER_FAILED_MESSAGE };
    default:
      return {
        delivered: false,
        label,
        note: 'Chưa có xác nhận từ trình duyệt rằng thông báo đã được hiện.',
      };
  }
}

// --- Links ----------------------------------------------------------------------------------

export const EXECUTION_FAILURE_TYPES: readonly string[] = [
  'execution.failed',
  'execution.timed_out',
];

export type NotificationTarget = {
  to: string;
  label: string;
  /** Failed execution: the first error line is looked up to open `?seq=`. */
  firstErrorFor: string | null;
};

export function notificationTarget(
  notification: Pick<NotificationDto, 'type' | 'executionId' | 'workspaceId' | 'projectId'>,
  firstError?: { seq: number } | null,
): NotificationTarget | null {
  if (notification.executionId) {
    const failure = EXECUTION_FAILURE_TYPES.includes(notification.type);
    return {
      to: executionErrorPath(notification.executionId, failure ? firstError : null),
      label: failure
        ? firstError
          ? `Mở dòng lỗi đầu tiên (dòng #${firstError.seq})`
          : 'Mở execution lỗi'
        : 'Mở execution',
      firstErrorFor: failure ? notification.executionId : null,
    };
  }
  if (notification.workspaceId) {
    return {
      to: `/workspaces/${encodeURIComponent(notification.workspaceId)}`,
      label: 'Mở workspace',
      firstErrorFor: null,
    };
  }
  if (notification.type === 'process.orphan') {
    return { to: '/processes', label: 'Mở Processes', firstErrorFor: null };
  }
  if (notification.type === 'port.conflict') {
    return { to: '/ports', label: 'Mở Ports', firstErrorFor: null };
  }
  if (notification.projectId) {
    return {
      to: `/projects/${encodeURIComponent(notification.projectId)}`,
      label: 'Mở project',
      firstErrorFor: null,
    };
  }
  return null;
}

// --- Preferences ----------------------------------------------------------------------------

export function describePreferenceSource(preference: NotificationPreferenceDto): string {
  switch (preference.source) {
    case 'project':
      return 'Cấu hình riêng của project này.';
    case 'global':
      return 'Đang dùng cấu hình chung (chưa có cấu hình riêng).';
    default:
      return 'Đang dùng mặc định (chưa lưu cấu hình nào).';
  }
}

// --- Errors ---------------------------------------------------------------------------------

export function errorDomainCode(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError)) return undefined;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : undefined;
}

export function describeNotificationError(error: unknown): { title: string; description: string } {
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  switch (errorDomainCode(error)) {
    case 'NOTIFICATION_NOT_FOUND':
      return {
        title: 'Thông báo không còn tồn tại',
        description: 'Thông báo đã bị dọn hoặc chưa từng được gửi. Làm mới danh sách.',
      };
    case 'INVALID_EVENT_CURSOR':
      return {
        title: 'Danh sách đã thay đổi',
        description: 'Trang kế tiếp không còn hợp lệ. Làm mới để tải lại từ đầu.',
      };
    case 'PROJECT_NOT_FOUND':
      return {
        title: 'Project không tồn tại',
        description: 'Project này đã bị xóa khỏi portal. Chọn project khác.',
      };
    default:
      return { title: 'Thao tác thông báo thất bại', description: message };
  }
}
