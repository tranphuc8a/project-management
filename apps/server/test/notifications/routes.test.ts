import type {
  EventListDto,
  NotificationCreatedEventData,
  NotificationDto,
  NotificationListDto,
  NotificationPreferenceDto,
  NotificationsChangedEventData,
  RealtimeEnvelope,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAllowedTopic } from '../../src/realtime/routes';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('notification API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  /** Runs an action that fails; each call yields one execution (and one notification). */
  async function failOnce(name: string): Promise<string> {
    const actionId = await fixture.createAction(
      name,
      "console.error('Error: boom'); process.exit(1);",
    );
    const started = await api('POST', `/api/v1/actions/${actionId}/run`);
    const id = started.json().data.id as string;
    await fixture.waitForTerminal(id);
    await waitUntil(async () => {
      const list = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
      return list.items.some((item) => item.executionId === id);
    });
    return id;
  }

  function collect(topic: string): RealtimeEnvelope[] {
    const events: RealtimeEnvelope[] = [];
    fixture.server.realtimeHub.subscribe(topic, (event) => events.push(event));
    return events;
  }

  it('lists unread notifications newest first and counts them', async () => {
    const first = await failOnce('first');
    const second = await failOnce('second');

    const list = (await api('GET', '/api/v1/notifications?unreadOnly=true')).json()
      .data as NotificationListDto;
    expect(list.items.map((item) => item.executionId)).toEqual([second, first]);
    expect(list.unread).toBe(2);
    expect(list.items.every((item) => !item.read && item.readAt === null)).toBe(true);
    expect((await api('GET', '/api/v1/notifications/unread-count')).json().data).toEqual({
      unread: 2,
    });
    expect(
      (await api('GET', `/api/v1/notifications/unread-count?projectId=${fixture.projectId}`)).json()
        .data,
    ).toEqual({ unread: 2 });
  });

  it('pages with an opaque cursor', async () => {
    for (const name of ['a', 'b', 'c']) await failOnce(name);
    const page1 = (await api('GET', '/api/v1/notifications?limit=2')).json()
      .data as NotificationListDto;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = (
      await api(
        'GET',
        `/api/v1/notifications?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
      )
    ).json().data as NotificationListDto;
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    const ids = [...page1.items, ...page2.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(3);
    expectApiError(
      await api('GET', '/api/v1/notifications?cursor=not-a-cursor'),
      400,
      'VALIDATION_FAILED',
      'INVALID_EVENT_CURSOR',
    );
  });

  it('marks by ids or all, and publishes the change on the notifications topic', async () => {
    const first = await failOnce('first');
    await failOnce('second');
    const events = collect('notifications');
    const list = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
    const firstNotification = list.items.find(
      (item) => item.executionId === first,
    ) as NotificationDto;

    const some = await api('POST', '/api/v1/notifications/read', { ids: [firstNotification.id] });
    expect(some.json().data).toEqual({ changed: 1, unread: 1 });
    const afterOne = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
    expect(afterOne.items.find((item) => item.id === firstNotification.id)).toMatchObject({
      read: true,
    });

    const rest = await api('POST', '/api/v1/notifications/read', { all: true });
    expect(rest.json().data).toEqual({ changed: 1, unread: 0 });
    expect((await api('GET', '/api/v1/notifications/unread-count')).json().data).toEqual({
      unread: 0,
    });

    const changed = events.filter((event) => event.type === 'notifications.changed');
    expect(changed.map((event) => (event.data as NotificationsChangedEventData).unread)).toEqual([
      1, 0,
    ]);
    expect((changed[0]?.data as NotificationsChangedEventData).ids).toEqual([firstNotification.id]);

    // Marking again changes nothing and publishes nothing.
    expect((await api('POST', '/api/v1/notifications/read', { all: true })).json().data).toEqual({
      changed: 0,
      unread: 0,
    });
    expect(events.filter((event) => event.type === 'notifications.changed')).toHaveLength(2);
  });

  it('requires exactly one of ids or all', async () => {
    expectApiError(await api('POST', '/api/v1/notifications/read', {}), 400, 'VALIDATION_FAILED');
    expectApiError(
      await api('POST', '/api/v1/notifications/read', { ids: ['x'], all: true }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('publishes a created notification on the notifications topic with the unread count', async () => {
    expect(isAllowedTopic('notifications')).toBe(true);
    const events = collect('notifications');
    const executionId = await failOnce('boom');
    const created = events.filter((event) => event.type === 'notification.created');
    expect(created).toHaveLength(1);
    const data = created[0]?.data as NotificationCreatedEventData;
    expect(data.notification).toMatchObject({
      executionId,
      type: 'execution.failed',
      deliveredVia: 'in-app',
      titleKey: 'execution_failed',
    });
    expect(data.unread).toBe(1);
    expect(created[0]?.topic).toBe('notifications');
  });

  it('records a muted failure in the history without notifying or publishing anything', async () => {
    const muted = await api('PUT', `/api/v1/notification-preferences/${fixture.projectId}`, {
      enabled: false,
    });
    expect(muted.statusCode, muted.body).toBe(200);
    const events = collect('notifications');
    const actionId = await fixture.createAction(
      'quiet',
      "console.error('Error: x'); process.exit(1);",
    );
    const started = await api('POST', `/api/v1/actions/${actionId}/run`);
    await fixture.waitForTerminal(started.json().data.id as string);
    await waitUntil(async () => {
      const history = (await api('GET', '/api/v1/events')).json().data as EventListDto;
      return history.items.length > 0;
    });
    expect(events).toEqual([]);
    expect((await api('GET', '/api/v1/notifications/unread-count')).json().data).toEqual({
      unread: 0,
    });
  });

  describe('preferences', () => {
    it('reads defaults, updates global and project preferences, and clears an override', async () => {
      const initial = (await api('GET', '/api/v1/notification-preferences')).json().data as {
        global: NotificationPreferenceDto;
        overrides: NotificationPreferenceDto[];
      };
      expect(initial.global).toMatchObject({ projectId: null, enabled: true, browser: false });
      expect(initial.overrides).toEqual([]);

      const global = await api('PUT', '/api/v1/notification-preferences', {
        minSeverity: 'error',
        browser: true,
      });
      expect(global.json().data).toMatchObject({
        projectId: null,
        minSeverity: 'error',
        browser: true,
      });

      const project = await api('PUT', `/api/v1/notification-preferences/${fixture.projectId}`, {
        minSeverity: 'warning',
      });
      expect(project.json().data).toMatchObject({
        projectId: fixture.projectId,
        minSeverity: 'warning',
        source: 'project',
      });
      const listed = (await api('GET', '/api/v1/notification-preferences')).json().data as {
        overrides: NotificationPreferenceDto[];
      };
      expect(listed.overrides.map((entry) => entry.projectId)).toEqual([fixture.projectId]);

      const cleared = await api('DELETE', `/api/v1/notification-preferences/${fixture.projectId}`);
      expect(cleared.json().data).toMatchObject({ source: 'global', minSeverity: 'error' });
      const effective = await api('GET', `/api/v1/notification-preferences/${fixture.projectId}`);
      expect(effective.json().data).toMatchObject({ source: 'global' });
    });

    it('validates bodies and project ids', async () => {
      expectApiError(
        await api('PUT', '/api/v1/notification-preferences', {}),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PUT', '/api/v1/notification-preferences', { minSeverity: 'loud' }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PUT', '/api/v1/notification-preferences/nope', { enabled: true }),
        404,
        'NOT_FOUND',
        'PROJECT_NOT_FOUND',
      );
      expectApiError(
        await api('GET', '/api/v1/notification-preferences/nope'),
        404,
        'NOT_FOUND',
        'PROJECT_NOT_FOUND',
      );
    });
  });

  describe('browser delivery', () => {
    it('reports whether the browser is requested for a project', async () => {
      expect((await api('GET', '/api/v1/notifications/browser-config')).json().data).toMatchObject({
        requested: false,
      });
      await api('PUT', '/api/v1/notification-preferences', { browser: true });
      const config = (
        await api('GET', `/api/v1/notifications/browser-config?projectId=${fixture.projectId}`)
      ).json().data;
      expect(config).toMatchObject({ requested: true, preference: { browser: true } });
    });

    it('counts a notification as delivered through the browser only after it was shown', async () => {
      await api('PUT', '/api/v1/notification-preferences', { browser: true });
      const executionId = await failOnce('desktop');
      const events = collect('notifications');
      const list = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
      const notification = list.items.find((item) => item.executionId === executionId);
      expect(notification?.browserDelivery).toEqual({
        requested: true,
        permission: null,
        delivered: false,
      });
      expect(notification?.deliveredVia).toBe('in-app');

      const shown = await api(
        'POST',
        `/api/v1/notifications/${notification?.id}/browser-delivery`,
        {
          permission: 'granted',
          shown: true,
        },
      );
      expect(shown.statusCode, shown.body).toBe(200);
      expect(shown.json().data).toMatchObject({
        deliveredVia: 'browser',
        browserDelivery: { requested: true, permission: 'granted', delivered: true },
      });
      expect(events.some((event) => event.type === 'notifications.changed')).toBe(true);
    });

    it('stays in-app when the browser denies, fails to show, or is unsupported', async () => {
      await api('PUT', '/api/v1/notification-preferences', { browser: true });
      const executionId = await failOnce('denied');
      const list = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
      const id = (list.items.find((item) => item.executionId === executionId) as NotificationDto)
        .id;

      for (const body of [
        { permission: 'denied' },
        { permission: 'default' },
        { permission: 'unsupported' },
        { permission: 'granted', shown: false },
      ]) {
        const response = await api('POST', `/api/v1/notifications/${id}/browser-delivery`, body);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json().data.deliveredVia, JSON.stringify(body)).toBe('in-app');
        expect(response.json().data.browserDelivery.delivered).toBe(false);
      }
      // The notification is still there, in-app and unread.
      const after = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
      expect(after.items.find((item) => item.id === id)).toMatchObject({
        deliveredVia: 'in-app',
        read: false,
      });
    });

    it('404s an unknown notification and validates the report', async () => {
      expectApiError(
        await api('POST', '/api/v1/notifications/nope/browser-delivery', { permission: 'granted' }),
        404,
        'NOT_FOUND',
        'NOTIFICATION_NOT_FOUND',
      );
      expectApiError(
        await api('POST', '/api/v1/notifications/nope/browser-delivery', { permission: 'maybe' }),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('event history', () => {
    it('filters events by type, severity and project and includes muted ones', async () => {
      await api('PUT', '/api/v1/notification-preferences/' + fixture.projectId, { enabled: false });
      const actionId = await fixture.createAction(
        'quiet',
        "console.error('Error: x'); process.exit(1);",
      );
      const started = await api('POST', `/api/v1/actions/${actionId}/run`);
      await fixture.waitForTerminal(started.json().data.id as string);
      const history = await waitUntil(async () => {
        const body = (await api('GET', '/api/v1/events?type=execution.failed')).json()
          .data as EventListDto;
        return body.items.length > 0 ? body : undefined;
      });
      expect(history.items[0]).toMatchObject({
        type: 'execution.failed',
        severity: 'error',
        notified: false,
        projectId: fixture.projectId,
      });
      const notifications = (await api('GET', '/api/v1/notifications')).json()
        .data as NotificationListDto;
      expect(notifications.items).toEqual([]);

      const byProject = (await api('GET', `/api/v1/events?projectId=${fixture.projectId}`)).json()
        .data as EventListDto;
      expect(byProject.items.length).toBeGreaterThan(0);
      const none = (await api('GET', '/api/v1/events?severity=info&type=execution.failed')).json()
        .data as EventListDto;
      expect(none.items).toEqual([]);
      expectApiError(await api('GET', '/api/v1/events?limit=0'), 400, 'VALIDATION_FAILED');
    });
  });
});
