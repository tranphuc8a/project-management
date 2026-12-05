import type {
  BrowserPermissionDto,
  EventBodyKeyDto,
  EventDto,
  EventListDto,
  EventParamsDto,
  EventTitleKeyDto,
  EventListQuery,
  FirstErrorLocationDto,
  NotificationDto,
  NotificationErrorCode,
  NotificationListDto,
  NotificationPreferenceDto,
  NotificationPreferenceUpdateRequest,
} from '@dwp/contracts';
import { EVENT_TYPES } from '@dwp/contracts';
import {
  InvalidEventCursorError,
  severityAtLeast,
  type EventFilter,
  type EventRecord,
  type EventSeverity,
  type EventsRepository,
  type NotificationPreferencesRepository,
  type WorkflowRunRecord,
} from '@dwp/storage';
import type { ExecutionEvent } from '../executions/service';
import type { WorkflowEvent } from '../workflows/service';
import type { WorkspaceEvent } from '../workspaces/types';
import { findFirstError, type OutputLine } from './first-error';

export class NotificationServiceError extends Error {
  readonly code: NotificationErrorCode;

  constructor(code: NotificationErrorCode, message: string) {
    super(message);
    this.name = 'NotificationServiceError';
    this.code = code;
  }
}

/** What the server forwards to realtime (topic `notifications`). */
export type NotificationEvent =
  | { type: 'created'; notification: NotificationDto; unread: number }
  | { type: 'changed'; ids: string[]; unread: number };

export interface NotificationsServiceDeps {
  events: EventsRepository;
  preferences: NotificationPreferencesRepository;
  /**
   * Output of an execution (`ExecutionService.readOutput`). It may throw or reject for an
   * execution that does not exist; `firstErrorLocation` answers null then.
   */
  readOutput: (
    executionId: string,
  ) => Promise<{ entries: readonly OutputLine[] }> | { entries: readonly OutputLine[] };
  projectName?: (projectId: string) => string | null;
  workspaceName?: (workspaceId: string) => string | null;
  publish?: (event: NotificationEvent) => void;
  /** Receives failures of the `handle...` methods, which never throw into their caller. */
  onError?: (error: unknown) => void;
  now?: () => number;
  /** Delete events older than this. Default 30 days. */
  retentionMaxAgeMs?: number;
  /** Keep at most this many events. Default 5000. */
  retentionMaxEvents?: number;
  /** Prune automatically after this many new events. Default 100; 0 disables. */
  pruneEvery?: number;
}

export interface NotifyInput {
  severity: EventSeverity;
  type: string;
  title: string;
  body?: string;
  projectId?: string | null;
  executionId?: string | null;
  workspaceId?: string | null;
  /** At most one event per key is ever recorded. */
  dedupeKey?: string | null;
  /** Small structured details. Never put secret values or log output here. */
  data?: Record<string, unknown>;
  /**
   * Stable wording codes (see `EVENT_TITLE_KEYS`). Stored inside `data.i18n`, so no migration is
   * needed, and returned as `titleKey` / `bodyKey` / `params` of the event.
   */
  i18n?: EventI18n;
}

/** The structured wording of an event, kept in `data.i18n`. */
export interface EventI18n {
  titleKey: EventTitleKeyDto;
  bodyKey?: EventBodyKeyDto;
  params?: EventParamsDto;
}

export interface NotifyResult {
  event: EventDto;
  /** Null when the preferences muted it (the event is still in the history). */
  notification: NotificationDto | null;
  /** False when an event with the same dedupe key already existed (nothing new was recorded). */
  created: boolean;
}

export interface ProcessOrphanInput {
  pid: number;
  startTicks?: number | null;
  command: string;
  projectId?: string | null;
  executionId?: string | null;
}

export interface PortConflictInput {
  port: number;
  projectId?: string | null;
  ownerPid?: number | null;
  ownerCommand?: string | null;
}

export interface ReportDeliveryInput {
  permission: BrowserPermissionDto;
  /** With `granted`: whether the client actually showed the notification. Default true. */
  shown?: boolean;
}

const DAY_MS = 86_400_000;
const MAX_BODY = 1000;

function clip(text: string, max = MAX_BODY): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function readI18n(data: Record<string, unknown>): EventI18n | null {
  const raw = data.i18n;
  if (typeof raw !== 'object' || raw === null) return null;
  const { titleKey, bodyKey, params } = raw as Record<string, unknown>;
  if (typeof titleKey !== 'string') return null;
  const result: EventI18n = { titleKey: titleKey as EventI18n['titleKey'] };
  if (typeof bodyKey === 'string') result.bodyKey = bodyKey as EventBodyKeyDto;
  if (typeof params === 'object' && params !== null) result.params = params as EventParamsDto;
  return result;
}

function toEventDto(event: EventRecord): EventDto {
  const data = { ...event.data };
  delete data.i18n;
  const wording = readI18n(event.data);
  return {
    id: event.id,
    severity: event.severity,
    type: event.type,
    title: event.title,
    body: event.body,
    ...(wording
      ? {
          titleKey: wording.titleKey,
          ...(wording.bodyKey ? { bodyKey: wording.bodyKey } : {}),
          ...(wording.params ? { params: wording.params } : {}),
        }
      : {}),
    projectId: event.projectId,
    executionId: event.executionId,
    workspaceId: event.workspaceId,
    data,
    notified: event.notified,
    createdAt: event.createdAt,
    readAt: event.readAt,
    read: event.readAt !== null,
  };
}

function toNotificationDto(event: EventRecord): NotificationDto {
  return {
    ...toEventDto(event),
    deliveredVia: event.deliveredVia,
    browserDelivery: {
      requested: event.browserRequested,
      permission: event.browserPermission,
      delivered: event.deliveredVia === 'browser',
    },
  };
}

/**
 * Turns portal events into an event history and in-app notifications. Every event is recorded;
 * preferences (per project, falling back to the global one) decide which become notifications.
 *
 * Desktop notifications are opt-in and owned by the browser: this service only says whether one
 * was requested (`browserDelivery.requested`) and records what the client reports. A notification
 * is `deliveredVia: 'browser'` only after the client confirmed the browser showed it; denied,
 * default or unsupported permission leaves it in-app and never claims a desktop delivery.
 */
export class NotificationsService {
  private readonly deps: NotificationsServiceDeps;
  private sinceLastPrune = 0;

  constructor(deps: NotificationsServiceDeps) {
    this.deps = deps;
  }

  // ---- Rules: portal events in, events/notifications out ----------------------------------

  /** Failed and timed-out executions are errors; one event per execution, however often seen. */
  handleExecutionEvent(event: ExecutionEvent): void {
    if (event.type !== 'state') return;
    const execution = event.execution;
    if (execution.state !== 'failed' && execution.state !== 'timed_out') return;
    this.safely(() => {
      const timedOut = execution.state === 'timed_out';
      const project = this.deps.projectName?.(execution.projectId) ?? null;
      const outcomeKey: EventBodyKeyDto = timedOut
        ? execution.timeoutMs !== null
          ? 'execution_timeout_ms'
          : 'execution_timeout'
        : execution.exitCode !== null
          ? 'execution_exit_code'
          : execution.signal !== null
            ? 'execution_signal'
            : 'execution_failed_to_run';
      const outcome = timedOut
        ? execution.timeoutMs !== null
          ? `Timed out after ${execution.timeoutMs} ms.`
          : 'Timed out.'
        : execution.exitCode !== null
          ? `Exited with code ${execution.exitCode}.`
          : execution.signal !== null
            ? `Terminated by signal ${execution.signal}.`
            : 'Failed to run.';
      this.notify({
        severity: 'error',
        type: timedOut ? EVENT_TYPES.executionTimedOut : EVENT_TYPES.executionFailed,
        title: `${execution.actionName} ${timedOut ? 'timed out' : 'failed'}`,
        body: project === null ? outcome : `${project}: ${outcome}`,
        projectId: execution.projectId,
        executionId: execution.id,
        i18n: {
          titleKey: timedOut ? 'execution_timed_out' : 'execution_failed',
          bodyKey: outcomeKey,
          params: {
            action: execution.actionName,
            ...(project === null ? {} : { project }),
            ...(execution.exitCode !== null ? { code: execution.exitCode } : {}),
            ...(execution.signal !== null ? { signal: String(execution.signal) } : {}),
            ...(execution.timeoutMs !== null ? { ms: execution.timeoutMs } : {}),
          },
        },
        dedupeKey: `execution:${execution.id}`,
        data: {
          actionId: execution.actionId,
          actionName: execution.actionName,
          state: execution.state,
          exitCode: execution.exitCode,
          signal: execution.signal,
          attempt: execution.attempt,
          durationMs: execution.durationMs,
        },
      });
    });
  }

  /** A failed workspace run is an error, a partial one a warning; once per run. */
  handleWorkspaceEvent(event: WorkspaceEvent): void {
    const run = event.run;
    if (run.status !== 'failed' && run.status !== 'partial') return;
    this.safely(() => {
      const name = this.deps.workspaceName?.(run.workspaceId) ?? null;
      const failed = run.members.filter(
        (member) => (member.state === 'failed' && !member.tolerated) || member.state === 'blocked',
      );
      const detail = failed
        .map((member) => `${member.projectName}: ${member.reason ?? member.state}`)
        .join('; ');
      this.notify({
        severity: run.status === 'failed' ? 'error' : 'warning',
        type:
          run.status === 'failed'
            ? EVENT_TYPES.workspaceRunFailed
            : EVENT_TYPES.workspaceRunPartial,
        title: `Workspace ${name === null ? '' : `${name} `}${run.operation} ${run.status === 'failed' ? 'failed' : 'finished with problems'}`,
        body: clip(detail),
        workspaceId: run.workspaceId,
        i18n: {
          titleKey: `workspace_run_${run.status === 'failed' ? 'failed' : 'partial'}${name === null ? '_unnamed' : ''}`,
          params: { operation: run.operation, ...(name === null ? {} : { name }) },
        },
        dedupeKey: `workspace-run:${run.id}`,
        data: {
          runId: run.id,
          operation: run.operation,
          status: run.status,
          failedMembers: failed.map((member) => member.memberId),
        },
      });
    });
  }

  /** A workflow run that failed is an error; one that succeeded is informational. */
  handleWorkflowEvent(event: WorkflowEvent): void {
    if (event.type !== 'run') return;
    const run: WorkflowRunRecord = event.run;
    if (run.state !== 'failed' && run.state !== 'succeeded') return;
    this.safely(() => {
      const failed = run.state === 'failed';
      this.notify({
        severity: failed ? 'error' : 'info',
        type: failed ? EVENT_TYPES.workflowRunFailed : EVENT_TYPES.workflowRunSucceeded,
        title: `Workflow ${run.workflowName} ${failed ? 'failed' : 'finished'}`,
        body: clip(run.error ?? ''),
        projectId: run.projectId,
        i18n: {
          titleKey: failed ? 'workflow_run_failed' : 'workflow_run_succeeded',
          params: { workflow: run.workflowName },
        },
        dedupeKey: `workflow-run:${run.id}`,
        data: { runId: run.id, workflowId: run.workflowId, trigger: run.trigger, state: run.state },
      });
    });
  }

  /** A process the portal started is still alive but no execution owns it. */
  handleProcessOrphan(input: ProcessOrphanInput): void {
    this.safely(() => {
      this.notify({
        severity: 'warning',
        type: EVENT_TYPES.processOrphan,
        title: `Orphan process ${input.pid}`,
        body: clip(`${input.command} is still running but no execution of this portal owns it.`),
        projectId: input.projectId ?? null,
        executionId: input.executionId ?? null,
        i18n: {
          titleKey: 'process_orphan',
          bodyKey: 'process_orphan',
          params: { pid: input.pid, command: clip(input.command, 300) },
        },
        dedupeKey: `process-orphan:${input.pid}:${input.startTicks ?? 'unknown'}`,
        data: { pid: input.pid, startTicks: input.startTicks ?? null },
      });
    });
  }

  /** A port that a project expects is held by another process. */
  handlePortConflict(input: PortConflictInput): void {
    this.safely(() => {
      this.notify({
        severity: 'warning',
        type: EVENT_TYPES.portConflict,
        title: `Port ${input.port} is in use`,
        body: clip(
          input.ownerCommand
            ? `${input.ownerCommand} (pid ${input.ownerPid ?? 'unknown'}) holds the port.`
            : 'Another process holds the port.',
        ),
        projectId: input.projectId ?? null,
        i18n: {
          titleKey: 'port_conflict',
          bodyKey: input.ownerCommand
            ? input.ownerPid != null
              ? 'port_owner'
              : 'port_owner_unknown_pid'
            : 'port_other_process',
          params: {
            port: input.port,
            ...(input.ownerCommand ? { command: clip(input.ownerCommand, 300) } : {}),
            ...(input.ownerPid != null ? { pid: input.ownerPid } : {}),
          },
        },
        dedupeKey: `port-conflict:${input.port}:${input.ownerPid ?? 'unknown'}`,
        data: { port: input.port, ownerPid: input.ownerPid ?? null },
      });
    });
  }

  // ---- Recording --------------------------------------------------------------------------

  /** Records an event and, when the preferences allow, a notification. Throws on storage errors. */
  notify(input: NotifyInput): NotifyResult {
    const projectId = input.projectId ?? null;
    const { preference } = this.deps.preferences.resolve(projectId);
    const notified = preference.enabled && severityAtLeast(input.severity, preference.minSeverity);
    const { event, created } = this.deps.events.insert({
      severity: input.severity,
      type: input.type,
      title: input.title,
      body: input.body ?? '',
      projectId,
      executionId: input.executionId ?? null,
      workspaceId: input.workspaceId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      data: input.i18n ? { ...input.data, i18n: input.i18n } : (input.data ?? {}),
      notified,
      browserRequested: preference.browser,
      createdAt: this.now(),
    });
    if (!created) {
      return {
        event: toEventDto(event),
        notification: event.notified ? toNotificationDto(event) : null,
        created: false,
      };
    }
    const notification = event.notified ? toNotificationDto(event) : null;
    if (notification !== null) {
      this.publish({ type: 'created', notification, unread: this.unreadCount() });
    }
    this.autoPrune();
    return { event: toEventDto(event), notification, created: true };
  }

  // ---- First error (SC-004) ---------------------------------------------------------------

  /**
   * Where the user should land from a failure alert: the first stderr/error line of the
   * execution's output, or null when it has no output or none looks like an error.
   */
  async firstErrorLocation(executionId: string): Promise<FirstErrorLocationDto | null> {
    let entries: readonly OutputLine[];
    try {
      entries = (await this.deps.readOutput(executionId)).entries;
    } catch (error) {
      if (error instanceof Error && error.name === 'ExecutionNotFoundError') return null;
      throw error;
    }
    return findFirstError(executionId, entries);
  }

  // ---- Queries ----------------------------------------------------------------------------

  listEvents(query: Partial<EventListQuery> = {}): EventListDto {
    const page = this.page(query, {});
    return { items: page.items.map(toEventDto), nextCursor: page.nextCursor };
  }

  listNotifications(query: Partial<EventListQuery> = {}): NotificationListDto {
    const page = this.page(query, { notifiedOnly: true });
    return {
      items: page.items.map(toNotificationDto),
      nextCursor: page.nextCursor,
      unread: this.unreadCount(),
    };
  }

  get(id: string): NotificationDto | null {
    const event = this.deps.events.get(id);
    return event?.notified ? toNotificationDto(event) : null;
  }

  unreadCount(projectId?: string): number {
    return this.deps.events.countUnread(projectId === undefined ? {} : { projectId });
  }

  markRead(ids: readonly string[]): { changed: number; unread: number } {
    const changed = this.deps.events.markRead(ids, this.now());
    const unread = this.unreadCount();
    if (changed > 0) this.publish({ type: 'changed', ids: [...ids], unread });
    return { changed, unread };
  }

  markAllRead(projectId?: string): { changed: number; unread: number } {
    const filter: Omit<EventFilter, 'unreadOnly'> = {
      notifiedOnly: true,
      ...(projectId === undefined ? {} : { projectId }),
    };
    const ids = this.deps.events
      .list({ ...filter, unreadOnly: true, limit: 500 })
      .items.map((event) => event.id);
    const changed = this.deps.events.markAllRead(filter, this.now());
    const unread = this.unreadCount();
    if (changed > 0) this.publish({ type: 'changed', ids, unread });
    return { changed, unread };
  }

  // ---- Browser delivery -------------------------------------------------------------------

  /** Whether the client should try a desktop notification for events of this project. */
  browserDelivery(projectId: string | null = null): { requested: boolean } {
    const { preference } = this.deps.preferences.resolve(projectId);
    return { requested: preference.enabled && preference.browser };
  }

  /**
   * The client reports what the browser did. Only `granted` and shown, for a notification that
   * asked for it, counts as a browser delivery; anything else stays (or becomes) in-app. A
   * notification already delivered through the browser is never downgraded.
   */
  reportBrowserDelivery(id: string, report: ReportDeliveryInput): NotificationDto {
    const event = this.deps.events.get(id);
    if (!event?.notified) {
      throw new NotificationServiceError('NOTIFICATION_NOT_FOUND', `Notification not found: ${id}`);
    }
    const shown = report.permission === 'granted' && report.shown !== false;
    const deliveredVia =
      event.deliveredVia === 'browser' || (event.browserRequested && shown) ? 'browser' : 'in-app';
    const updated = this.deps.events.setDelivery(id, {
      permission: report.permission,
      deliveredVia,
    });
    if (!updated) {
      throw new NotificationServiceError('NOTIFICATION_NOT_FOUND', `Notification not found: ${id}`);
    }
    this.publish({ type: 'changed', ids: [id], unread: this.unreadCount() });
    return toNotificationDto(updated);
  }

  // ---- Preferences ------------------------------------------------------------------------

  /** The effective preference of a scope (`null` = global); `source` says where it comes from. */
  getPreference(projectId: string | null = null): NotificationPreferenceDto {
    const { preference, source } = this.deps.preferences.resolve(projectId);
    return { ...preference, projectId, source };
  }

  listPreferences(): NotificationPreferenceDto[] {
    return this.deps.preferences.list().map((preference) => ({
      ...preference,
      source: preference.projectId === null ? 'global' : 'project',
    }));
  }

  setPreference(
    projectId: string | null,
    update: NotificationPreferenceUpdateRequest,
  ): NotificationPreferenceDto {
    this.deps.preferences.set(projectId, {
      ...(update.enabled === undefined ? {} : { enabled: update.enabled }),
      ...(update.minSeverity === undefined ? {} : { minSeverity: update.minSeverity }),
      ...(update.browser === undefined ? {} : { browser: update.browser }),
    });
    return this.getPreference(projectId);
  }

  /** Drops a project's override so it follows the global preference again. */
  clearPreference(projectId: string): NotificationPreferenceDto {
    this.deps.preferences.delete(projectId);
    return this.getPreference(projectId);
  }

  // ---- Retention --------------------------------------------------------------------------

  /** Deletes events past the retention limits (age and count); returns how many were removed. */
  prune(): number {
    return this.deps.events.prune({
      before: this.now() - (this.deps.retentionMaxAgeMs ?? 30 * DAY_MS),
      keepLatest: this.deps.retentionMaxEvents ?? 5000,
    });
  }

  // ---- Internals --------------------------------------------------------------------------

  private page(query: Partial<EventListQuery>, base: EventFilter) {
    try {
      return this.deps.events.list({
        ...base,
        ...(query.severity === undefined ? {} : { severity: query.severity }),
        ...(query.minSeverity === undefined ? {} : { minSeverity: query.minSeverity }),
        ...(query.type === undefined ? {} : { type: query.type }),
        ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
        ...(query.executionId === undefined ? {} : { executionId: query.executionId }),
        ...(query.workspaceId === undefined ? {} : { workspaceId: query.workspaceId }),
        ...(query.unreadOnly === undefined ? {} : { unreadOnly: query.unreadOnly }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      });
    } catch (error) {
      if (error instanceof InvalidEventCursorError) {
        throw new NotificationServiceError('INVALID_EVENT_CURSOR', error.message);
      }
      throw error;
    }
  }

  private autoPrune(): void {
    const every = this.deps.pruneEvery ?? 100;
    if (every <= 0) return;
    this.sinceLastPrune += 1;
    if (this.sinceLastPrune < every) return;
    this.sinceLastPrune = 0;
    try {
      this.prune();
    } catch (error) {
      this.deps.onError?.(error);
    }
  }

  /** Handlers run inside other services' publish paths: they must never break them. */
  private safely(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.deps.onError?.(error);
    }
  }

  private publish(event: NotificationEvent): void {
    try {
      this.deps.publish?.(event);
    } catch (error) {
      this.deps.onError?.(error);
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
