import type {
  BrowserPermissionDto,
  EventDto,
  EventSeverityDto,
  NotificationDto,
  NotificationPreferenceDto,
} from '@dwp/contracts';
import {
  describeError,
  errorCodeOf,
  hasMessageKey,
  labelTable,
  translate,
  translateDynamic,
} from '../../i18n';
import type { NotificationListParams } from '../../api/notifications';
import { executionErrorPath } from '../executions/output-focus';

// Pure logic of the notification centre (docs/18): list filters, what a desktop notification
// attempt means (never claim something was sent when it was not), links and error wording.

export const severityLabels: Record<EventSeverityDto, string> = labelTable({
  error: 'notifications.severity.error',
  warning: 'notifications.severity.warning',
  info: 'notifications.severity.info',
});

/**
 * Title of an event or notification: worded from its stable `titleKey` in the language in use;
 * an event recorded without a code (or with one this client does not know) keeps its stored text.
 */
export function eventTitle(event: Pick<EventDto, 'title' | 'titleKey' | 'params'>): string {
  const key = event.titleKey ? `evt.title.${event.titleKey}` : null;
  if (key === null || !hasMessageKey(key)) return event.title;
  return translateDynamic(key, event.params);
}

/** Body of an event: from `bodyKey` (prefixed with the project when the event names one). */
export function eventBody(event: Pick<EventDto, 'body' | 'bodyKey' | 'params'>): string {
  const key = event.bodyKey ? `evt.body.${event.bodyKey}` : null;
  if (key === null || !hasMessageKey(key)) return event.body;
  const text = translateDynamic(key, event.params);
  const project = event.params?.project;
  return project === undefined ? text : `${String(project)}: ${text}`;
}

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
      title: translate('notifications.empty.filteredTitle'),
      description: translate('notifications.empty.filteredDesc'),
    };
  }
  return {
    title: translate('notifications.empty.title'),
    description: translate('notifications.empty.desc'),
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
    eventTitle(notification),
    eventBody(notification),
    projectName(notification.projectId) ?? '',
    notification.type,
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// --- Browser (desktop) delivery -------------------------------------------------------------

export const browserDeniedMessage = () => translate('notifications.browser.denied');
export const browserDefaultMessage = () => translate('notifications.browser.default');
export const browserUnsupportedMessage = () => translate('notifications.browser.unsupported');
export const browserFailedMessage = () => translate('notifications.browser.failed');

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
      return { action: 'skip', permission, message: browserDeniedMessage() };
    case 'unsupported':
      return { action: 'skip', permission, message: browserUnsupportedMessage() };
    default:
      return { action: 'skip', permission: 'default', message: browserDefaultMessage() };
  }
}

/** Message for the permission the browser currently reports (shown next to the opt-in switch). */
export function describePermission(permission: BrowserPermissionDto): {
  tone: 'success' | 'warning' | 'info';
  text: string;
} {
  switch (permission) {
    case 'granted':
      return { tone: 'success', text: translate('notifications.permission.granted') };
    case 'denied':
      return {
        tone: 'warning',
        text: translate('notifications.permission.denied', { message: browserDeniedMessage() }),
      };
    case 'unsupported':
      return { tone: 'warning', text: browserUnsupportedMessage() };
    default:
      return {
        tone: 'info',
        text: translate('notifications.permission.default'),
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
    return { delivered: true, label: translate('notifications.delivery.browser'), note: null };
  }
  const label = translate('notifications.delivery.inApp');
  const delivery = notification.browserDelivery;
  if (!delivery.requested) return { delivered: false, label, note: null };
  switch (delivery.permission) {
    case 'denied':
      return { delivered: false, label, note: browserDeniedMessage() };
    case 'unsupported':
      return { delivered: false, label, note: browserUnsupportedMessage() };
    case 'default':
      return { delivered: false, label, note: browserDefaultMessage() };
    case 'granted':
      return { delivered: false, label, note: browserFailedMessage() };
    default:
      return {
        delivered: false,
        label,
        note: translate('notifications.delivery.noConfirm'),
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

/** Workspace run notifications (FB-D7b): the node one, and the ones of a finished run. */
export const WORKSPACE_NODE_TYPE = 'workspace.node_failed';
export const WORKSPACE_RUN_TYPES: readonly string[] = [
  'workspace.run_failed',
  'workspace.run_partial',
  'workspace.run_completed',
  'workspace.run_cancelled',
];

/**
 * The canvas of the workspace, on the run (and the node) a notification is about:
 * `/workspaces/:id?tab=canvas&run=<runId>&node=<memberId>`. Null when it names no run.
 */
export function workspaceRunTarget(
  notification: Pick<NotificationDto, 'type' | 'workspaceId'> & { data?: Record<string, unknown> },
): NotificationTarget | null {
  const { type, workspaceId, data } = notification;
  if (!workspaceId) return null;
  const isNode = type === WORKSPACE_NODE_TYPE;
  if (!isNode && !WORKSPACE_RUN_TYPES.includes(type)) return null;
  const runId = typeof data?.runId === 'string' ? data.runId : null;
  if (runId === null) return null;
  const nodeValue = isNode ? data?.memberId : data?.firstFailedMemberId;
  const nodeId = typeof nodeValue === 'string' ? nodeValue : null;
  const query = new URLSearchParams({ tab: 'canvas', run: runId });
  if (nodeId !== null) query.set('node', nodeId);
  return {
    to: `/workspaces/${encodeURIComponent(workspaceId)}?${query.toString()}`,
    label: translate(
      nodeId === null ? 'notifications.target.workspaceRun' : 'notifications.target.workspaceNode',
    ),
    firstErrorFor: null,
  };
}

export function notificationTarget(
  notification: Pick<NotificationDto, 'type' | 'executionId' | 'workspaceId' | 'projectId'> & {
    data?: Record<string, unknown>;
  },
  firstError?: { seq: number } | null,
): NotificationTarget | null {
  const workspaceRun = workspaceRunTarget(notification);
  if (workspaceRun !== null) return workspaceRun;
  if (notification.executionId) {
    const failure = EXECUTION_FAILURE_TYPES.includes(notification.type);
    return {
      to: executionErrorPath(notification.executionId, failure ? firstError : null),
      label: failure
        ? firstError
          ? translate('notifications.target.firstError', { seq: firstError.seq })
          : translate('notifications.target.failedExecution')
        : translate('notifications.target.execution'),
      firstErrorFor: failure ? notification.executionId : null,
    };
  }
  if (notification.workspaceId) {
    return {
      to: `/workspaces/${encodeURIComponent(notification.workspaceId)}`,
      label: translate('notifications.target.workspace'),
      firstErrorFor: null,
    };
  }
  if (notification.type === 'process.orphan') {
    return {
      to: '/processes',
      label: translate('notifications.target.processes'),
      firstErrorFor: null,
    };
  }
  if (notification.type === 'port.conflict') {
    return { to: '/ports', label: translate('notifications.target.ports'), firstErrorFor: null };
  }
  if (notification.projectId) {
    return {
      to: `/projects/${encodeURIComponent(notification.projectId)}`,
      label: translate('notifications.target.project'),
      firstErrorFor: null,
    };
  }
  return null;
}

// --- Preferences ----------------------------------------------------------------------------

export function describePreferenceSource(preference: NotificationPreferenceDto): string {
  switch (preference.source) {
    case 'project':
      return translate('notifications.prefs.source.project');
    case 'global':
      return translate('notifications.prefs.source.global');
    default:
      return translate('notifications.prefs.source.default');
  }
}

// --- Errors ---------------------------------------------------------------------------------

export const errorDomainCode = errorCodeOf;

export function describeNotificationError(error: unknown): { title: string; description: string } {
  const { title, description } = describeError(error, {
    scope: 'notifications',
    fallbackTitle: 'err.notifications.generic.title',
  });
  return { title, description };
}
