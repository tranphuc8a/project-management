import { z } from 'zod';
import type { ApiErrorCode } from './errors';

export const EventSeveritySchema = z.enum(['info', 'warning', 'error']);
export const BrowserPermissionSchema = z.enum(['granted', 'denied', 'default', 'unsupported']);
export const DeliveredViaSchema = z.enum(['in-app', 'browser']);

/** Event `type` values the portal itself produces (the set is open: custom types are allowed). */
export const EVENT_TYPES = {
  executionFailed: 'execution.failed',
  executionTimedOut: 'execution.timed_out',
  workspaceRunFailed: 'workspace.run_failed',
  workspaceRunPartial: 'workspace.run_partial',
  /** FB-D7b: one node of a workspace run failed for good (after its retries). */
  workspaceNodeFailed: 'workspace.node_failed',
  /** FB-D7b: a workspace start run ended well / was cancelled. */
  workspaceRunCompleted: 'workspace.run_completed',
  workspaceRunCancelled: 'workspace.run_cancelled',
  workflowRunFailed: 'workflow.run_failed',
  workflowRunSucceeded: 'workflow.run_succeeded',
  processOrphan: 'process.orphan',
  portConflict: 'port.conflict',
  thresholdExceeded: 'system.threshold',
} as const;

const optionalFlag = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1')
  .optional();

export const EventListQuerySchema = z.object({
  severity: EventSeveritySchema.optional(),
  minSeverity: EventSeveritySchema.optional(),
  type: z.string().trim().min(1).max(100).optional(),
  projectId: z.string().min(1).optional(),
  executionId: z.string().min(1).optional(),
  workspaceId: z.string().min(1).optional(),
  unreadOnly: optionalFlag,
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(200).optional(),
});

export const MarkEventsReadSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(500).optional(),
    /** Mark every unread notification (optionally of one project) instead of listing ids. */
    all: z.boolean().optional(),
    projectId: z.string().min(1).optional(),
  })
  .refine((value) => (value.ids !== undefined) !== (value.all === true), {
    message: 'Provide either ids or all: true.',
  });

export const NotificationPreferenceUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    minSeverity: EventSeveritySchema.optional(),
    /** Opt in to desktop notifications; the browser still has to grant permission. */
    browser: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one preference must be provided.');

/** What the browser reported after the portal asked it to show a desktop notification. */
export const ReportBrowserDeliverySchema = z.object({
  permission: BrowserPermissionSchema,
  /**
   * Only meaningful with `granted`: false when showing the notification failed. A notification
   * counts as delivered through the browser only after the client confirms it was shown.
   */
  shown: z.boolean().optional(),
});

export const NotificationErrorCodeSchema = z.enum([
  'NOTIFICATION_NOT_FOUND',
  'INVALID_EVENT_CURSOR',
  'EXECUTION_NOT_FOUND',
]);

export type EventSeverityDto = z.infer<typeof EventSeveritySchema>;
export type BrowserPermissionDto = z.infer<typeof BrowserPermissionSchema>;
export type DeliveredViaDto = z.infer<typeof DeliveredViaSchema>;
export type EventListQuery = z.infer<typeof EventListQuerySchema>;
export type MarkEventsReadRequest = z.infer<typeof MarkEventsReadSchema>;
export type NotificationPreferenceUpdateRequest = z.infer<
  typeof NotificationPreferenceUpdateSchema
>;
export type ReportBrowserDeliveryRequest = z.infer<typeof ReportBrowserDeliverySchema>;
export type NotificationErrorCode = z.infer<typeof NotificationErrorCodeSchema>;

export const NOTIFICATION_ERROR_API_CODE: Record<NotificationErrorCode, ApiErrorCode> = {
  NOTIFICATION_NOT_FOUND: 'NOT_FOUND',
  INVALID_EVENT_CURSOR: 'VALIDATION_FAILED',
  EXECUTION_NOT_FOUND: 'NOT_FOUND',
};

/**
 * Stable codes of `EventDto.titleKey` / `bodyKey`: the web app words them in the language in use.
 * `params` carries the values the wording needs (`action`, `name`, `operation`, `workflow`, `pid`,
 * `port`, `command`, `project`, `code`, `signal`, `ms`; workspace node events add `node`, `reason`,
 * `attempts`, `more`). Events recorded before these codes existed
 * have none; their `title` / `body` (English) are shown as they are.
 */
export const EVENT_TITLE_KEYS = [
  'execution_failed',
  'execution_timed_out',
  'workspace_run_failed',
  'workspace_run_failed_unnamed',
  'workspace_run_partial',
  'workspace_run_partial_unnamed',
  'workspace_run_completed',
  'workspace_run_completed_unnamed',
  'workspace_run_cancelled',
  'workspace_run_cancelled_unnamed',
  'workspace_node_failed',
  'workspace_node_failed_unnamed',
  'workspace_node_timed_out',
  'workspace_node_timed_out_unnamed',
  'workflow_run_failed',
  'workflow_run_succeeded',
  'process_orphan',
  'port_conflict',
] as const;
export type EventTitleKeyDto = (typeof EVENT_TITLE_KEYS)[number];

export const EVENT_BODY_KEYS = [
  'execution_exit_code',
  'execution_signal',
  'execution_failed_to_run',
  'execution_timeout_ms',
  'execution_timeout',
  'workspace_node_exit_code',
  'workspace_node_timeout',
  'workspace_node_retries_exhausted',
  'workspace_run_first_node',
  'workspace_run_first_node_more',
  'process_orphan',
  'port_owner',
  'port_owner_unknown_pid',
  'port_other_process',
] as const;
export type EventBodyKeyDto = (typeof EVENT_BODY_KEYS)[number];

export type EventParamsDto = Record<string, string | number>;

/** One entry of the event history (every event, including ones that were not notifications). */
export interface EventDto {
  id: string;
  severity: EventSeverityDto;
  type: string;
  /** English text recorded with the event; the fallback when `titleKey` is absent. */
  title: string;
  body: string;
  /** Stable code of the title (absent on events recorded before codes existed). */
  titleKey?: EventTitleKeyDto;
  bodyKey?: EventBodyKeyDto;
  /** Values for the wording of `titleKey` and `bodyKey`. */
  params?: EventParamsDto;
  projectId: string | null;
  executionId: string | null;
  workspaceId: string | null;
  /** Small structured details; never contains secret values or log output. */
  data: Record<string, unknown>;
  /** True when the event passed the notification preferences and is a notification. */
  notified: boolean;
  createdAt: number;
  readAt: number | null;
  read: boolean;
}

/**
 * Desktop notifications are opt-in and decided by the browser:
 *  - `requested`: the user opted in; the client may ask the browser to show one;
 *  - `permission`: what the client last reported (null: nothing reported yet);
 *  - `delivered`: true only after the client confirmed the browser showed it.
 */
export interface BrowserDeliveryDto {
  requested: boolean;
  permission: BrowserPermissionDto | null;
  delivered: boolean;
}

export interface NotificationDto extends EventDto {
  /** Where it was actually shown; `browser` only when the client reported it was shown. */
  deliveredVia: DeliveredViaDto;
  browserDelivery: BrowserDeliveryDto;
}

export interface EventListDto {
  items: EventDto[];
  nextCursor: string | null;
}

export interface NotificationListDto {
  items: NotificationDto[];
  nextCursor: string | null;
  unread: number;
}

export interface NotificationPreferenceDto {
  /** Null is the global default. */
  projectId: string | null;
  enabled: boolean;
  minSeverity: EventSeverityDto;
  browser: boolean;
  /** Null when never saved (defaults apply). */
  updatedAt: number | null;
  /** Where the effective value comes from. */
  source: 'project' | 'global' | 'default';
}

/** The first error line of a failed execution (SC-004); `seq` is the output line to jump to. */
export interface FirstErrorLocationDto {
  executionId: string;
  seq: number;
  stream: 'stdout' | 'stderr';
  text: string;
}

/** Realtime: topic `notifications`, type `notification.created`. */
export const NOTIFICATIONS_TOPIC = 'notifications';
export const NOTIFICATION_CREATED_EVENT = 'notification.created';
export const NOTIFICATIONS_CHANGED_EVENT = 'notifications.changed';

export interface NotificationCreatedEventData {
  notification: NotificationDto;
  unread: number;
}

/** Realtime: topic `notifications`, type `notifications.changed` (read state / delivery changed). */
export interface NotificationsChangedEventData {
  unread: number;
  ids: string[];
}
